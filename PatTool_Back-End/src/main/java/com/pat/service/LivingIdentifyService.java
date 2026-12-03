package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;
import org.springframework.http.client.SimpleClientHttpRequestFactory;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.time.Duration;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Photo → species suggestions, then the public iNaturalist taxon card and the Wikipedia article.
 * Computer vision uses an iNaturalist JWT when one is configured or pasted. Otherwise the
 * configured assistant reads the photo and the name is matched on the public iNaturalist API.
 */
@Service
public class LivingIdentifyService {

    private static final Logger log = LoggerFactory.getLogger(LivingIdentifyService.class);
    private static final String USER_AGENT = "PatTool/1.0 (living identifier; https://www.patrickdeschamps.com)";
    private static final String INAT = "https://api.inaturalist.org";
    private static final int MAX_BYTES = 20_000_000;
    private static final int VISION_EDGE = 1280;
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern WIKI_URL = Pattern.compile("https?://([a-z]{2,3})\\.wikipedia\\.org/wiki/([^\\s#]+)");
    private static final Pattern TAG = Pattern.compile("<[^>]+>");
    private static final Set<String> ANIMALS = Set.of(
            "Animalia", "Aves", "Mammalia", "Amphibia", "Reptilia", "Actinopterygii",
            "Insecta", "Arachnida", "Mollusca", "Elasmobranchii", "Chondrichthyes");
    private static final Map<String, Integer> GROUP_IDS = Map.ofEntries(
            Map.entry("Plantae", 47126),
            Map.entry("Animalia", 1),
            Map.entry("Fungi", 47170),
            Map.entry("Aves", 3),
            Map.entry("Mammalia", 40151),
            Map.entry("Reptilia", 26036),
            Map.entry("Amphibia", 20978),
            Map.entry("Actinopterygii", 47178),
            Map.entry("Insecta", 47158),
            Map.entry("Arachnida", 47119),
            Map.entry("Mollusca", 47115),
            Map.entry("Chromista", 48222),
            Map.entry("Protozoa", 47686));

    private final RestTemplate http;
    private final RestTemplate openAiRestTemplate;
    private final ObjectMapper objectMapper;
    private final WikiProxyService wikiProxyService;
    private final String configuredToken;
    private final String openAiUrl;
    private final String openAiKey;
    private final String openAiModel;
    private final ConcurrentHashMap<String, CachedJwt> jwtCache = new ConcurrentHashMap<>();

    public LivingIdentifyService(
            @Qualifier("openAiRestTemplate") RestTemplate openAiRestTemplate,
            ObjectMapper objectMapper,
            WikiProxyService wikiProxyService,
            @Value("${app.inaturalist.access-token:}") String configuredToken,
            @Value("${openai.api:https://api.openai.com/v1/chat/completions}") String openAiUrl,
            @Value("${openai.key:}") String openAiKey,
            @Value("${openai.assistant.model:}") String openAiModel) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofSeconds(25));
        this.http = new RestTemplate(factory);
        this.openAiRestTemplate = openAiRestTemplate;
        this.objectMapper = objectMapper;
        this.wikiProxyService = wikiProxyService;
        this.configuredToken = configuredToken == null ? "" : configuredToken.trim();
        this.openAiUrl = openAiUrl;
        this.openAiKey = openAiKey == null ? "" : openAiKey.trim();
        this.openAiModel = openAiModel == null ? "" : openAiModel.trim();
    }

    public record IdentifyOptions(
            boolean useGps,
            Double lat,
            Double lng,
            boolean useDate,
            String observedOn,
            String lang,
            String group,
            int limit,
            boolean wikipedia,
            boolean nearby,
            int radiusKm,
            String inatToken) {
    }

    public JsonNode identify(byte[] raw, String contentType, IdentifyOptions options) {
        if (raw == null || raw.length == 0) {
            return error("no_image");
        }
        if (raw.length > MAX_BYTES) {
            return error("too_big");
        }
        PreparedImage image = prepare(raw, contentType);
        if (image == null) {
            return error("bad_type");
        }
        IdentifyOptions opts = sanitize(options);
        boolean userToken = StringUtils.hasText(opts.inatToken());
        String jwt = resolveJwt(userToken ? opts.inatToken() : configuredToken);
        if (userToken && !StringUtils.hasText(jwt)) {
            return error("bad_token");
        }

        List<Suggestion> suggestions = new ArrayList<>();
        String source = "";
        String note = "";
        if (StringUtils.hasText(jwt)) {
            List<Suggestion> vision = scoreWithInaturalist(image, opts, jwt);
            if (vision == null) {
                if (userToken) {
                    return error("provider");
                }
            } else if (!vision.isEmpty()) {
                suggestions = vision;
                source = "inaturalist";
            } else if (userToken) {
                return error("no_match");
            }
        }
        if (suggestions.isEmpty()) {
            ModelGuess guess = guessWithModel(image, opts);
            if (guess.error() != null) {
                return error(guess.error());
            }
            note = guess.note();
            suggestions = lookupNames(guess.candidates(), opts);
            source = "model";
        }
        suggestions = filterGroup(suggestions, opts.group());
        if (suggestions.isEmpty()) {
            return error("no_match");
        }
        int cap = Math.min(suggestions.size(), opts.limit());
        suggestions = new ArrayList<>(suggestions.subList(0, cap));

        ObjectNode out = objectMapper.createObjectNode();
        out.put("source", source);
        out.put("gpsUsed", opts.useGps() && isCoord(opts.lat(), opts.lng()));
        out.put("dateUsed", opts.useDate() && StringUtils.hasText(opts.observedOn()));
        if (StringUtils.hasText(note)) {
            out.put("note", note);
        }
        ArrayNode list = out.putArray("suggestions");
        for (Suggestion suggestion : suggestions) {
            list.add(suggestionNode(suggestion));
        }
        fillSelection(out, suggestions.get(0).taxonId(), suggestions.get(0), opts);
        return out;
    }

    public JsonNode taxon(int taxonId, IdentifyOptions options) {
        if (taxonId <= 0) {
            return error("no_match");
        }
        IdentifyOptions opts = sanitize(options);
        ObjectNode out = objectMapper.createObjectNode();
        out.put("source", "inaturalist");
        out.put("gpsUsed", opts.useGps() && isCoord(opts.lat(), opts.lng()));
        out.put("dateUsed", false);
        out.putArray("suggestions");
        fillSelection(out, taxonId, null, opts);
        if (out.path("detail").isMissingNode() || out.path("detail").isNull()) {
            return error("no_match");
        }
        return out;
    }

    private void fillSelection(ObjectNode out, int taxonId, Suggestion fallback, IdentifyOptions opts) {
        JsonNode full = taxonId > 0 ? fetchTaxon(taxonId, opts.lang()) : null;
        if (full == null && fallback == null) {
            out.putNull("detail");
            out.putNull("wikipedia");
            out.putArray("nearby");
            return;
        }
        ObjectNode detail = full != null ? detailFromTaxon(full) : detailFromSuggestion(fallback);
        out.set("detail", detail);
        if (opts.wikipedia()) {
            out.set("wikipedia", wikipediaFor(full, detail, opts.lang()));
        } else {
            out.putNull("wikipedia");
        }
        if (opts.nearby() && opts.useGps() && isCoord(opts.lat(), opts.lng()) && detail.path("id").asInt(0) > 0) {
            out.set("nearby", nearbyObservations(detail.path("id").asInt(), opts));
        } else {
            out.putArray("nearby");
        }
    }

    private List<Suggestion> scoreWithInaturalist(PreparedImage image, IdentifyOptions opts, String jwt) {
        try {
            MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
            body.add("image", fileResource(image.bytes(), image.filename()));
            if (opts.useGps() && isCoord(opts.lat(), opts.lng())) {
                body.add("lat", trimCoord(opts.lat()));
                body.add("lng", trimCoord(opts.lng()));
            }
            if (opts.useDate() && StringUtils.hasText(opts.observedOn())) {
                body.add("observed_on", opts.observedOn());
            }
            body.add("locale", inatLocale(opts.lang()));
            body.add("fields", "(combined_score:!t,vision_score:!t,taxon:(id:!t,name:!t,preferred_common_name:!t,rank:!t,iconic_taxon_name:!t,default_photo:(medium_url:!t,url:!t,attribution:!t)))");

            HttpHeaders headers = jsonHeaders();
            headers.setContentType(MediaType.MULTIPART_FORM_DATA);
            headers.set("Authorization", jwt);
            ResponseEntity<String> response = http.exchange(
                    INAT + "/v2/computervision/score_image",
                    HttpMethod.POST,
                    new HttpEntity<>(body, headers),
                    String.class);
            JsonNode root = objectMapper.readTree(response.getBody() == null ? "{}" : response.getBody());
            List<Suggestion> found = new ArrayList<>();
            for (JsonNode row : resultsOf(root)) {
                JsonNode taxon = row.path("taxon");
                if (!taxon.path("id").canConvertToInt() && !taxon.path("id").isNumber()) {
                    continue;
                }
                int id = taxon.path("id").asInt();
                if (id <= 0) {
                    continue;
                }
                Double score = firstNumber(row, "combined_score", "vision_score", "score");
                found.add(new Suggestion(
                        id,
                        text(taxon, "name"),
                        text(taxon, "preferred_common_name"),
                        text(taxon, "rank"),
                        text(taxon, "iconic_taxon_name"),
                        photoUrl(taxon.path("default_photo")),
                        score));
            }
            JsonNode ancestor = root.path("common_ancestor").path("taxon");
            int ancestorId = ancestor.path("id").asInt(0);
            if (ancestorId > 0 && found.stream().noneMatch(s -> s.taxonId() == ancestorId)) {
                found.add(new Suggestion(
                        ancestorId,
                        text(ancestor, "name"),
                        text(ancestor, "preferred_common_name"),
                        text(ancestor, "rank"),
                        text(ancestor, "iconic_taxon_name"),
                        photoUrl(ancestor.path("default_photo")),
                        null));
            }
            return found;
        } catch (HttpStatusCodeException e) {
            log.warn("iNaturalist vision failed: {}", e.getStatusCode().value());
            return null;
        } catch (RestClientException e) {
            log.warn("iNaturalist vision unreachable");
            return null;
        } catch (Exception e) {
            log.warn("iNaturalist vision parse failed");
            return null;
        }
    }

    private ModelGuess guessWithModel(PreparedImage image, IdentifyOptions opts) {
        if (!StringUtils.hasText(openAiKey) || !StringUtils.hasText(openAiModel)) {
            return ModelGuess.fail("provider");
        }
        StringBuilder prompt = new StringBuilder();
        prompt.append("Identify the living organism in this photo (plant, animal, fungus or other). ");
        prompt.append("Reply with one JSON object only, no markdown: ");
        prompt.append("{\"candidates\":[{\"scientificName\":\"\",\"commonName\":\"\",\"rank\":\"species\",\"confidence\":\"high\"}],\"note\":\"\"}. ");
        prompt.append("Give up to ").append(Math.min(opts.limit(), 5)).append(" candidates, best first. ");
        prompt.append("scientificName must be a real Latin name at the finest rank you trust. ");
        prompt.append("If the species is uncertain, stop at genus or family. ");
        prompt.append("rank is species, genus, family, order, class, phylum or kingdom. ");
        prompt.append("confidence is high, medium or low. commonName is in language ").append(opts.lang()).append(". ");
        prompt.append("note is one short sentence of uncertainty, or empty.");
        if (!"all".equals(opts.group())) {
            prompt.append(" Prefer a taxon inside ").append(opts.group()).append(".");
        }
        if (opts.useGps() && isCoord(opts.lat(), opts.lng())) {
            prompt.append(" Observed near latitude ").append(trimCoord(opts.lat()))
                    .append(" longitude ").append(trimCoord(opts.lng())).append(".");
        }
        if (opts.useDate() && StringUtils.hasText(opts.observedOn())) {
            prompt.append(" Date ").append(opts.observedOn()).append(".");
        }

        try {
            List<Map<String, Object>> parts = new ArrayList<>();
            parts.add(Map.of("type", "text", "text", prompt.toString()));
            parts.add(Map.of(
                    "type", "image_url",
                    "image_url", Map.of("url", "data:" + image.mime() + ";base64," + Base64.getEncoder().encodeToString(image.bytes()))));
            Map<String, Object> user = new LinkedHashMap<>();
            user.put("role", "user");
            user.put("content", parts);
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("model", openAiModel);
            body.put("messages", List.of(
                    Map.of("role", "system", "content", "You are a careful naturalist. You never invent a species name."),
                    user));
            body.put("max_completion_tokens", 1200);

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.setBearerAuth(openAiKey);
            ResponseEntity<String> response = openAiRestTemplate.exchange(
                    openAiUrl, HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
            JsonNode root = objectMapper.readTree(response.getBody() == null ? "{}" : response.getBody());
            if (root.hasNonNull("error")) {
                log.warn("Vision model error: {}", root.path("error").path("message").asText(""));
                return ModelGuess.fail("provider");
            }
            String text = assistantText(root.path("choices").path(0).path("message"));
            JsonNode parsed = parseJsonObject(text);
            if (parsed == null) {
                return ModelGuess.fail("no_match");
            }
            List<Candidate> candidates = new ArrayList<>();
            JsonNode rows = parsed.path("candidates");
            if (rows.isArray()) {
                for (JsonNode row : rows) {
                    String scientific = cleanName(text(row, "scientificName"));
                    if (!StringUtils.hasText(scientific)) {
                        continue;
                    }
                    candidates.add(new Candidate(
                            scientific,
                            text(row, "commonName"),
                            text(row, "rank"),
                            text(row, "confidence")));
                }
            }
            if (candidates.isEmpty()) {
                String scientific = cleanName(text(parsed, "scientificName"));
                if (StringUtils.hasText(scientific)) {
                    candidates.add(new Candidate(scientific, text(parsed, "commonName"), text(parsed, "rank"), text(parsed, "confidence")));
                }
            }
            if (candidates.isEmpty()) {
                return ModelGuess.fail("no_match");
            }
            return new ModelGuess(candidates, clip(text(parsed, "note"), 280), null);
        } catch (HttpStatusCodeException e) {
            log.warn("Vision model HTTP {}", e.getStatusCode().value());
            return ModelGuess.fail("provider");
        } catch (Exception e) {
            log.warn("Vision model failed: {}", e.getClass().getSimpleName());
            return ModelGuess.fail("provider");
        }
    }

    private List<Suggestion> lookupNames(List<Candidate> candidates, IdentifyOptions opts) {
        List<Suggestion> found = new ArrayList<>();
        int index = 0;
        for (Candidate candidate : candidates) {
            JsonNode taxon = searchTaxon(candidate.scientificName(), opts);
            if (taxon == null && StringUtils.hasText(candidate.commonName())) {
                taxon = searchTaxon(candidate.commonName(), opts);
            }
            if (taxon == null) {
                index++;
                continue;
            }
            int id = taxon.path("id").asInt(0);
            if (id <= 0 || found.stream().anyMatch(s -> s.taxonId() == id)) {
                index++;
                continue;
            }
            found.add(new Suggestion(
                    id,
                    text(taxon, "name"),
                    firstText(text(taxon, "preferred_common_name"), candidate.commonName()),
                    firstText(text(taxon, "rank"), candidate.rank()),
                    text(taxon, "iconic_taxon_name"),
                    photoUrl(taxon.path("default_photo")),
                    confidenceScore(candidate.confidence(), index)));
            index++;
        }
        return found;
    }

    private JsonNode searchTaxon(String query, IdentifyOptions opts) {
        String q = cleanName(query);
        if (!StringUtils.hasText(q)) {
            return null;
        }
        StringBuilder url = new StringBuilder(INAT).append("/v1/taxa?per_page=8&is_active=true&locale=")
                .append(enc(inatLocale(opts.lang())))
                .append("&q=").append(enc(q));
        Integer groupId = GROUP_IDS.get(opts.group());
        if (groupId != null) {
            url.append("&taxon_id=").append(groupId);
        }
        JsonNode root = getJson(url.toString());
        if (root == null || !root.path("results").isArray() || root.path("results").isEmpty()) {
            return null;
        }
        String want = q.toLowerCase(Locale.ROOT);
        String genus = want.split(" ")[0];
        JsonNode exact = null;
        int exactRank = Integer.MAX_VALUE;
        JsonNode prefix = null;
        for (JsonNode taxon : root.path("results")) {
            String name = text(taxon, "name").toLowerCase(Locale.ROOT);
            String common = text(taxon, "preferred_common_name").toLowerCase(Locale.ROOT);
            if (name.equals(want) || common.equals(want)) {
                int rank = rankPreference(text(taxon, "rank"));
                if (exact == null || rank < exactRank) {
                    exact = taxon;
                    exactRank = rank;
                }
                continue;
            }
            if (prefix == null && (name.startsWith(want) || want.startsWith(name) || name.startsWith(genus))) {
                prefix = taxon;
            }
        }
        return exact != null ? exact : prefix;
    }

    /** Species beats a same-named complex, hybrid or higher rank. */
    private static int rankPreference(String rank) {
        return switch (rank) {
            case "species" -> 0;
            case "subspecies", "variety", "form" -> 1;
            case "genus", "subgenus" -> 2;
            case "family", "subfamily" -> 3;
            case "complex" -> 6;
            case "hybrid" -> 7;
            default -> 4;
        };
    }

    private JsonNode fetchTaxon(int id, String lang) {
        JsonNode root = getJson(INAT + "/v1/taxa/" + id + "?locale=" + enc(inatLocale(lang)));
        if (root == null || !root.path("results").isArray() || root.path("results").isEmpty()) {
            return null;
        }
        return root.path("results").get(0);
    }

    private ObjectNode detailFromTaxon(JsonNode taxon) {
        ObjectNode detail = objectMapper.createObjectNode();
        int id = taxon.path("id").asInt();
        detail.put("id", id);
        detail.put("scientificName", text(taxon, "name"));
        detail.put("commonName", text(taxon, "preferred_common_name"));
        detail.put("englishName", text(taxon, "english_common_name"));
        detail.put("rank", text(taxon, "rank"));
        detail.put("iconicTaxon", text(taxon, "iconic_taxon_name"));
        detail.put("observationsCount", taxon.path("observations_count").asInt(0));
        detail.put("extinct", taxon.path("extinct").asBoolean(false));
        detail.put("wikipediaSummary", plain(text(taxon, "wikipedia_summary")));
        detail.put("photoUrl", photoUrl(taxon.path("default_photo")));
        detail.put("photoAttribution", text(taxon.path("default_photo"), "attribution"));
        detail.put("inatUrl", "https://www.inaturalist.org/taxa/" + id);

        ArrayNode ancestors = detail.putArray("ancestors");
        if (taxon.path("ancestors").isArray()) {
            for (JsonNode ancestor : taxon.path("ancestors")) {
                String rank = text(ancestor, "rank");
                if (!StringUtils.hasText(rank) || "stateofmatter".equals(rank)) {
                    continue;
                }
                ObjectNode row = ancestors.addObject();
                row.put("id", ancestor.path("id").asInt());
                row.put("name", text(ancestor, "name"));
                row.put("commonName", text(ancestor, "preferred_common_name"));
                row.put("rank", rank);
            }
        }

        ArrayNode conservation = detail.putArray("conservation");
        JsonNode statuses = taxon.path("conservation_statuses");
        if (statuses.isArray()) {
            int kept = 0;
            for (JsonNode status : statuses) {
                if (kept >= 8) {
                    break;
                }
                String code = text(status, "status");
                if (!StringUtils.hasText(code)) {
                    continue;
                }
                ObjectNode row = conservation.addObject();
                row.put("status", code);
                row.put("authority", text(status, "authority"));
                row.put("place", firstText(
                        text(status.path("place"), "display_name"),
                        text(status.path("place"), "name")));
                String url = text(status, "url");
                if (StringUtils.hasText(url)) {
                    row.put("url", url);
                }
                kept++;
            }
        }

        ArrayNode photos = detail.putArray("photos");
        addPhoto(photos, taxon.path("default_photo"));
        if (taxon.path("taxon_photos").isArray()) {
            for (JsonNode wrapper : taxon.path("taxon_photos")) {
                if (photos.size() >= 8) {
                    break;
                }
                addPhoto(photos, wrapper.path("photo"));
            }
        }
        return detail;
    }

    private ObjectNode detailFromSuggestion(Suggestion suggestion) {
        ObjectNode detail = objectMapper.createObjectNode();
        detail.put("id", suggestion.taxonId());
        detail.put("scientificName", suggestion.scientificName());
        detail.put("commonName", suggestion.commonName());
        detail.put("englishName", "");
        detail.put("rank", suggestion.rank());
        detail.put("iconicTaxon", suggestion.iconicTaxon());
        detail.put("observationsCount", 0);
        detail.put("extinct", false);
        detail.put("wikipediaSummary", "");
        detail.put("photoUrl", suggestion.photoUrl());
        detail.put("photoAttribution", "");
        if (suggestion.taxonId() > 0) {
            detail.put("inatUrl", "https://www.inaturalist.org/taxa/" + suggestion.taxonId());
        }
        detail.putArray("ancestors");
        detail.putArray("conservation");
        ArrayNode photos = detail.putArray("photos");
        if (StringUtils.hasText(suggestion.photoUrl())) {
            ObjectNode photo = photos.addObject();
            photo.put("url", suggestion.photoUrl());
            photo.put("attribution", "");
        }
        return detail;
    }

    private ObjectNode suggestionNode(Suggestion suggestion) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("taxonId", suggestion.taxonId());
        node.put("scientificName", suggestion.scientificName());
        node.put("commonName", suggestion.commonName());
        node.put("rank", suggestion.rank());
        node.put("iconicTaxon", suggestion.iconicTaxon());
        node.put("photoUrl", suggestion.photoUrl());
        if (suggestion.score() == null) {
            node.putNull("score");
        } else {
            node.put("score", suggestion.score());
        }
        return node;
    }

    private ObjectNode wikipediaFor(JsonNode taxon, ObjectNode detail, String lang) {
        String title = detail.path("scientificName").asText("");
        String wikiLang = "";
        if (taxon != null) {
            Matcher matcher = WIKI_URL.matcher(text(taxon, "wikipedia_url"));
            if (matcher.find()) {
                wikiLang = matcher.group(1);
                title = matcher.group(2).replace('_', ' ');
            }
        }
        JsonNode summary = safeSummary(detail.path("scientificName").asText(""), lang);
        if (!usableSummary(summary) && StringUtils.hasText(title)) {
            summary = safeSummary(title, StringUtils.hasText(wikiLang) ? wikiLang : lang);
        }
        if (!usableSummary(summary)) {
            return null;
        }
        ObjectNode wiki = objectMapper.createObjectNode();
        wiki.put("title", text(summary, "title"));
        wiki.put("description", text(summary, "description"));
        String lead = text(summary, "extract");
        wiki.put("extract", lead);
        wiki.put("lang", firstText(text(summary, "lang"), lang));
        String page = text(summary.path("content_urls").path("desktop"), "page");
        wiki.put("url", page);
        String thumb = text(summary.path("thumbnail"), "source");
        if (!StringUtils.hasText(thumb)) {
            thumb = text(summary.path("originalimage"), "source");
        }
        wiki.put("thumbnail", thumb);
        String articleLang = firstText(text(summary, "lang"), lang);
        String more = longerExtract(text(summary, "title"), articleLang);
        if (StringUtils.hasText(more) && more.length() > lead.length() + 40) {
            wiki.put("extract", more);
            wiki.put("truncated", more.endsWith("...") || more.length() >= 1100);
        } else {
            wiki.put("truncated", lead.endsWith("...") || lead.length() >= 1100);
        }
        return wiki;
    }

    private JsonNode safeSummary(String title, String lang) {
        if (!StringUtils.hasText(title)) {
            return null;
        }
        try {
            return wikiProxyService.fetchSummary(title, lang);
        } catch (RuntimeException e) {
            log.debug("Wikipedia summary skipped");
            return null;
        }
    }

    private String longerExtract(String title, String lang) {
        if (!StringUtils.hasText(title)) {
            return "";
        }
        String code = inatLocale(lang);
        String url = "https://" + code + ".wikipedia.org/w/api.php?action=query&prop=extracts"
                + "&explaintext=1&exsectionformat=plain&exchars=1200&redirects=1&format=json&titles="
                + enc(title);
        JsonNode root = getJson(url);
        if (root == null) {
            return "";
        }
        JsonNode pages = root.path("query").path("pages");
        if (!pages.isObject()) {
            return "";
        }
        var fields = pages.fields();
        if (!fields.hasNext()) {
            return "";
        }
        return clip(fields.next().getValue().path("extract").asText(""), 1200);
    }

    private ArrayNode nearbyObservations(int taxonId, IdentifyOptions opts) {
        ArrayNode list = objectMapper.createArrayNode();
        String url = INAT + "/v1/observations?taxon_id=" + taxonId
                + "&lat=" + trimCoord(opts.lat())
                + "&lng=" + trimCoord(opts.lng())
                + "&radius=" + opts.radiusKm()
                + "&per_page=6&order=desc&order_by=observed_on&photos=true&geo=true";
        JsonNode root = getJson(url);
        if (root == null || !root.path("results").isArray()) {
            return list;
        }
        for (JsonNode row : root.path("results")) {
            ObjectNode item = list.addObject();
            int id = row.path("id").asInt();
            item.put("id", id);
            item.put("observedOn", text(row, "observed_on"));
            item.put("place", text(row, "place_guess"));
            item.put("user", text(row.path("user"), "login"));
            item.put("url", firstText(text(row, "uri"), "https://www.inaturalist.org/observations/" + id));
            item.put("photoUrl", photoUrl(row.path("photos").isArray() && !row.path("photos").isEmpty()
                    ? row.path("photos").get(0) : null));
            item.put("scientificName", text(row.path("taxon"), "name"));
        }
        return list;
    }

    private String resolveJwt(String token) {
        if (!StringUtils.hasText(token)) {
            return "";
        }
        String trimmed = token.trim();
        if (trimmed.length() > 4000 || trimmed.chars().anyMatch(ch -> ch < 32)) {
            return "";
        }
        long dots = trimmed.chars().filter(ch -> ch == '.').count();
        if (dots == 2 && trimmed.length() > 40) {
            return trimmed;
        }
        CachedJwt cached = jwtCache.get(trimmed);
        long now = System.currentTimeMillis();
        if (cached != null && cached.expiresAt() > now) {
            return cached.jwt();
        }
        try {
            HttpHeaders headers = jsonHeaders();
            headers.setBearerAuth(trimmed);
            ResponseEntity<String> response = http.exchange(
                    URI.create("https://www.inaturalist.org/users/api_token"),
                    HttpMethod.GET,
                    new HttpEntity<>(headers),
                    String.class);
            JsonNode root = objectMapper.readTree(response.getBody() == null ? "{}" : response.getBody());
            String jwt = firstText(text(root, "api_token"), text(root, "jwt"));
            if (!StringUtils.hasText(jwt)) {
                return "";
            }
            jwtCache.put(trimmed, new CachedJwt(jwt, now + 20L * 60L * 60L * 1000L));
            return jwt;
        } catch (Exception e) {
            log.warn("iNaturalist token exchange failed");
            return "";
        }
    }

    private JsonNode getJson(String url) {
        try {
            HttpHeaders headers = jsonHeaders();
            ResponseEntity<String> response = http.exchange(
                    URI.create(url), HttpMethod.GET, new HttpEntity<>(headers), String.class);
            if (!StringUtils.hasText(response.getBody())) {
                return null;
            }
            return objectMapper.readTree(response.getBody());
        } catch (Exception e) {
            log.debug("GET failed for living lookup");
            return null;
        }
    }

    private HttpHeaders jsonHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
        headers.setAccept(List.of(MediaType.APPLICATION_JSON));
        return headers;
    }

    private PreparedImage prepare(byte[] raw, String contentType) {
        String mime = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
        if (StringUtils.hasText(mime) && !mime.startsWith("image/")) {
            return null;
        }
        try {
            BufferedImage image = ImageIO.read(new ByteArrayInputStream(raw));
            if (image == null) {
                if (raw.length > 8_000_000) {
                    return null;
                }
                String fallback = mime.startsWith("image/") ? mime : "image/jpeg";
                String name = fallback.contains("png") ? "photo.png" : "photo.jpg";
                return new PreparedImage(raw, fallback, name);
            }
            int width = image.getWidth();
            int height = image.getHeight();
            double scale = Math.min(1d, VISION_EDGE / (double) Math.max(width, height));
            int targetW = Math.max(1, (int) Math.round(width * scale));
            int targetH = Math.max(1, (int) Math.round(height * scale));
            BufferedImage rgb = new BufferedImage(targetW, targetH, BufferedImage.TYPE_INT_RGB);
            Graphics2D graphics = rgb.createGraphics();
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, targetW, targetH);
            graphics.drawImage(image, 0, 0, targetW, targetH, null);
            graphics.dispose();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(rgb, "jpg", out);
            return new PreparedImage(out.toByteArray(), "image/jpeg", "photo.jpg");
        } catch (Exception e) {
            log.debug("Image decode failed");
            return null;
        }
    }

    private static ByteArrayResource fileResource(byte[] bytes, String filename) {
        return new ByteArrayResource(bytes) {
            @Override
            public String getFilename() {
                return filename;
            }
        };
    }

    private IdentifyOptions sanitize(IdentifyOptions options) {
        IdentifyOptions opts = options == null
                ? new IdentifyOptions(false, null, null, false, "", "fr", "all", 5, true, false, 25, "")
                : options;
        String lang = StringUtils.hasText(opts.lang()) ? opts.lang().trim().toLowerCase(Locale.ROOT) : "fr";
        String group = GROUP_IDS.containsKey(opts.group()) ? opts.group() : "all";
        int limit = Math.min(8, Math.max(1, opts.limit() <= 0 ? 5 : opts.limit()));
        int radius = Math.min(100, Math.max(1, opts.radiusKm() <= 0 ? 25 : opts.radiusKm()));
        Double lat = opts.useGps() ? opts.lat() : null;
        Double lng = opts.useGps() ? opts.lng() : null;
        if (!isCoord(lat, lng)) {
            lat = null;
            lng = null;
        }
        String observed = "";
        if (opts.useDate() && opts.observedOn() != null && DATE.matcher(opts.observedOn().trim()).matches()) {
            try {
                observed = LocalDate.parse(opts.observedOn().trim()).toString();
            } catch (DateTimeParseException ignored) {
                observed = "";
            }
        }
        String token = opts.inatToken() == null ? "" : opts.inatToken().trim();
        return new IdentifyOptions(
                opts.useGps() && lat != null,
                lat,
                lng,
                opts.useDate() && StringUtils.hasText(observed),
                observed,
                lang,
                group,
                limit,
                opts.wikipedia(),
                opts.nearby(),
                radius,
                token);
    }

    private List<Suggestion> filterGroup(List<Suggestion> suggestions, String group) {
        if (!StringUtils.hasText(group) || "all".equals(group)) {
            return suggestions;
        }
        List<Suggestion> kept = new ArrayList<>();
        for (Suggestion suggestion : suggestions) {
            if (matchesGroup(group, suggestion.iconicTaxon())) {
                kept.add(suggestion);
            }
        }
        return kept;
    }

    private static boolean matchesGroup(String group, String iconic) {
        if (!StringUtils.hasText(iconic)) {
            return true;
        }
        if ("Animalia".equals(group)) {
            return ANIMALS.contains(iconic);
        }
        return group.equals(iconic);
    }

    private void addPhoto(ArrayNode photos, JsonNode photo) {
        String url = photoUrl(photo);
        if (!StringUtils.hasText(url)) {
            return;
        }
        for (JsonNode existing : photos) {
            if (url.equals(existing.path("url").asText())) {
                return;
            }
        }
        ObjectNode row = photos.addObject();
        row.put("url", url);
        row.put("attribution", text(photo, "attribution"));
    }

    private static String photoUrl(JsonNode photo) {
        if (photo == null || photo.isMissingNode() || photo.isNull()) {
            return "";
        }
        String url = firstText(text(photo, "medium_url"), text(photo, "url"));
        if (url.contains("/square.")) {
            url = url.replace("/square.", "/medium.");
        }
        return url.startsWith("https://") ? url : "";
    }

    private JsonNode parseJsonObject(String text) {
        if (!StringUtils.hasText(text)) {
            return null;
        }
        String trimmed = text.trim();
        if (trimmed.startsWith("```")) {
            int start = trimmed.indexOf('\n');
            int end = trimmed.lastIndexOf("```");
            if (start >= 0 && end > start) {
                trimmed = trimmed.substring(start + 1, end).trim();
            }
        }
        int open = trimmed.indexOf('{');
        int close = trimmed.lastIndexOf('}');
        if (open < 0 || close <= open) {
            return null;
        }
        try {
            return objectMapper.readTree(trimmed.substring(open, close + 1));
        } catch (Exception e) {
            return null;
        }
    }

    private static String assistantText(JsonNode message) {
        JsonNode content = message.get("content");
        if (content == null || content.isNull()) {
            return "";
        }
        if (content.isTextual()) {
            return content.asText("");
        }
        if (!content.isArray()) {
            return "";
        }
        StringBuilder text = new StringBuilder();
        for (JsonNode part : content) {
            if (part.isTextual()) {
                text.append(part.asText());
            } else if (part.has("text")) {
                text.append(part.path("text").asText(""));
            }
        }
        return text.toString();
    }

    private static List<JsonNode> resultsOf(JsonNode root) {
        JsonNode results = root.path("results");
        if (results.isArray()) {
            List<JsonNode> list = new ArrayList<>();
            results.forEach(list::add);
            return list;
        }
        if (results.path("results").isArray()) {
            List<JsonNode> list = new ArrayList<>();
            results.path("results").forEach(list::add);
            return list;
        }
        return List.of();
    }

    private static Double firstNumber(JsonNode node, String... names) {
        for (String name : names) {
            JsonNode value = node.get(name);
            if (value != null && value.isNumber()) {
                double raw = value.asDouble();
                double percent = raw <= 1d ? raw * 100d : raw;
                return Math.round(percent * 10d) / 10d;
            }
        }
        return null;
    }

    private static Double confidenceScore(String confidence, int index) {
        double base = switch (confidence == null ? "" : confidence.toLowerCase(Locale.ROOT)) {
            case "high" -> 90d;
            case "medium" -> 62d;
            case "low" -> 35d;
            default -> 50d;
        };
        return Math.max(5d, base - index * 8d);
    }

    private static String cleanName(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        String name = value.trim().replaceAll("\\s+", " ");
        name = name.replaceFirst("(?i)^(cf\\.|aff\\.|sp\\.)\\s+", "");
        if (name.length() > 120) {
            name = name.substring(0, 120).trim();
        }
        return name;
    }

    private static String plain(String html) {
        if (!StringUtils.hasText(html)) {
            return "";
        }
        return TAG.matcher(html).replaceAll("").replace("&nbsp;", " ").replaceAll("\\s+", " ").trim();
    }

    private static String clip(String value, int max) {
        if (value == null) {
            return "";
        }
        String trimmed = value.trim();
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max).trim();
    }

    private static boolean usableSummary(JsonNode summary) {
        return summary != null && summary.isObject() && StringUtils.hasText(text(summary, "title"))
                && (StringUtils.hasText(text(summary, "extract")) || StringUtils.hasText(text(summary, "description")));
    }

    private ObjectNode error(String code) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("error", code);
        return node;
    }

    private static boolean isCoord(Double lat, Double lng) {
        return lat != null && lng != null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
                && !(lat == 0d && lng == 0d);
    }

    private static String trimCoord(Double value) {
        return String.format(Locale.ROOT, "%.5f", value);
    }

    private static String inatLocale(String lang) {
        if (!StringUtils.hasText(lang)) {
            return "fr";
        }
        String code = lang.trim().toLowerCase(Locale.ROOT);
        if (code.startsWith("jp")) {
            return "ja";
        }
        if (code.startsWith("cn")) {
            return "zh";
        }
        if (code.startsWith("in")) {
            return "hi";
        }
        if (code.length() > 2) {
            code = code.substring(0, 2);
        }
        return code.matches("[a-z]{2}") ? code : "en";
    }

    private static String enc(String value) {
        return java.net.URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String text(JsonNode node, String field) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return "";
        }
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return "";
        }
        return value.asText("").trim();
    }

    private static String firstText(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "";
    }

    private record PreparedImage(byte[] bytes, String mime, String filename) {
    }

    private record Suggestion(
            int taxonId,
            String scientificName,
            String commonName,
            String rank,
            String iconicTaxon,
            String photoUrl,
            Double score) {
    }

    private record Candidate(String scientificName, String commonName, String rank, String confidence) {
    }

    private record ModelGuess(List<Candidate> candidates, String note, String error) {
        static ModelGuess fail(String error) {
            return new ModelGuess(List.of(), "", error);
        }
    }

    private record CachedJwt(String jwt, long expiresAt) {
    }
}
