package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;

import com.pat.util.SsrfGuard;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Proxy for Wikipedia REST search and summaries (read-only). The browser never
 * calls wikipedia.org directly (CSP {@code connect-src} is limited to this API).
 * A missing page is a normal empty result, not a 502.
 */
@Service
public class WikiProxyService {

    private static final Logger log = LoggerFactory.getLogger(WikiProxyService.class);
    private static final Pattern SAFE_TITLE = Pattern.compile("^[\\p{L}\\p{N}\\p{P}\\p{S}\\p{Z}_]{1,160}$");
    private static final Pattern HTML_TAG = Pattern.compile("<[^>]+>");
    private static final Pattern WIKIDATA_ID = Pattern.compile("Q\\d{1,12}");
    private static final Pattern COMMONS_IMAGE = Pattern.compile("(?i)\\.(jpe?g|png|gif|webp|svg|tiff?)$");
    private static final Set<String> SAFE_LANGS = Set.of(
            "fr", "en", "de", "es", "it", "ru", "ja", "zh", "ar", "he", "el", "hi"
    );
    private static final String USER_AGENT = "PatTool/1.0 (wikipedia helper; https://www.patrickdeschamps.com)";
    private static final Set<String> NAME_STOPWORDS = Set.of(
            "de", "la", "le", "les", "du", "des", "un", "une", "et", "au", "aux", "sur", "en", "of",
            "the", "and", "pour", "par", "dans", "avec", "sous", "chez", "von", "van", "di", "d"
    );
    /** Road words at the start of an OpenStreetMap name. The place itself follows them. */
    private static final Set<String> WAY_WORDS = Set.of(
            "route", "chemin", "sentier", "rue", "avenue", "boulevard", "place", "impasse",
            "allee", "voie", "road", "street", "path", "track", "trail", "highway", "forestiere", "rte"
    );
    private static final int DEFAULT_SEARCH_LIMIT = 10;
    private static final int MAX_SEARCH_LIMIT = 20;
    /** Place photos use this radius unless the viewer asks for another. */
    private static final double PHOTO_RADIUS_M = 300;
    /** Widest radius the photo slider can ask for. */
    private static final double PHOTO_RADIUS_MAX_M = 1_000;
    /** Frames kept for one source. The viewer shows them as one gallery. */
    private static final int PHOTO_GALLERY_MAX = 48;
    /** Half the circumference of the Earth in Web Mercator metres (EPSG:3857). */
    private static final double WEB_MERCATOR_M = 20_037_508.342789244;
    /** Street-level frames closer than this are the same view. */
    private static final double STREET_FRAME_SPACING_M = 15;
    /** Orthophoto frame. Wider than this, the picture becomes a map. */
    private static final int ORTHO_WIDTH = 960;
    private static final int ORTHO_HEIGHT = 720;
    /**
     * A survey with no coverage still returns a JPEG: a flat white tile of about
     * 11 KB at this size. A real aerial view is several times larger.
     */
    private static final int ORTHO_MIN_BYTES = 20_000;
    /** Candidates read around one point before the gallery picks what to keep. */
    private static final int PHOTO_CANDIDATE_MAX = 400;
    /** A street-level 360° JPEG stays under this. Larger files are refused. */
    private static final int PANO_IMAGE_MAX_BYTES = 16_000_000;

    private static double photoRadius(Double requested) {
        if (requested == null || !Double.isFinite(requested) || requested < 10) {
            return PHOTO_RADIUS_M;
        }
        return Math.min(PHOTO_RADIUS_MAX_M, requested);
    }

    /** Today's count up to {@link #PHOTO_RADIUS_M}. A wider search may keep more hits. */
    private static int widePhotoCap(double radiusM, int base, int max) {
        if (radiusM <= PHOTO_RADIUS_M || max <= base) {
            return base;
        }
        double span = PHOTO_RADIUS_MAX_M - PHOTO_RADIUS_M;
        double extra = Math.min(1.0, Math.max(0.0, (radiusM - PHOTO_RADIUS_M) / span));
        return (int) Math.round(base + (max - base) * extra);
    }

    /**
     * Indexes to keep, nearest first. Each row is latitude, longitude, distance in metres.
     * A short gallery used to stop on the nearest cluster, so the far side of the circle
     * never appeared. Street frames closer than {@code minSpacingM} stay one view. When
     * they still overflow, the spacing grows until the kept frames reach the edge.
     */
    static List<Integer> coverCircle(double[][] points, double radiusM, int cap, double minSpacingM) {
        if (points == null || cap <= 0) {
            return List.of();
        }
        List<Integer> inside = new ArrayList<>();
        for (int i = 0; i < points.length; i++) {
            double distance = points[i][2];
            if (Double.isFinite(distance) && distance >= 0 && distance <= radiusM
                    && Double.isFinite(points[i][0]) && Double.isFinite(points[i][1])) {
                inside.add(i);
            }
        }
        inside.sort(Comparator.comparingDouble(i -> points[i][2]));
        double spacing = Math.max(0, minSpacingM);
        if (inside.size() > cap) {
            double low = spacing;
            double high = Math.max(low + 1, radiusM);
            for (int step = 0; step < 16; step++) {
                double mid = (low + high) / 2.0;
                if (spacedFrames(points, inside, mid, cap + 1).size() > cap) {
                    low = mid;
                } else {
                    spacing = mid;
                    high = mid;
                }
            }
        }
        return spacedFrames(points, inside, spacing, cap);
    }

    private static List<Integer> spacedFrames(double[][] points, List<Integer> inside, double spacingM, int cap) {
        List<Integer> kept = new ArrayList<>();
        for (int index : inside) {
            if (kept.size() >= cap) {
                break;
            }
            boolean close = false;
            if (spacingM > 0) {
                for (int chosen : kept) {
                    if (haversineMeters(points[index][0], points[index][1], points[chosen][0], points[chosen][1]) < spacingM) {
                        close = true;
                        break;
                    }
                }
            }
            if (!close) {
                kept.add(index);
            }
        }
        return kept;
    }

    private final RestTemplate restTemplate;
    /** Nominatim and Commons can take longer than the short default client. */
    private final RestTemplate photoRestTemplate;
    private final ObjectMapper objectMapper;
    /** Client token from https://www.mapillary.com/dashboard/developers . Empty skips Mapillary. */
    private final String mapillaryToken;
    /** Key from https://www.flickr.com/services/apps/create/apply . Empty skips Flickr. */
    private final String flickrApiKey;
    /** Access Key from https://unsplash.com/developers . Empty skips Unsplash. */
    private final String unsplashAccessKey;
    /** Places API (New). Empty skips Google photos. The key stays on the server. */
    private final String googlePlacesKey;
    /** One lookup per click, shared by the sources that need the place name. */
    private final ConcurrentHashMap<String, NearbyPlace> nearbyPlaceCache = new ConcurrentHashMap<>();

    public WikiProxyService(
            RestTemplate restTemplate,
            ObjectMapper objectMapper,
            @Value("${app.mapillary.access-token:}") String mapillaryToken,
            @Value("${app.flickr.api-key:}") String flickrApiKey,
            @Value("${app.unsplash.access-key:}") String unsplashAccessKey,
            @Value("${app.google.places-api-key:}") String googlePlacesKey) {
        this.restTemplate = restTemplate;
        this.objectMapper = objectMapper;
        this.mapillaryToken = mapillaryToken == null ? "" : mapillaryToken.trim();
        this.flickrApiKey = flickrApiKey == null ? "" : flickrApiKey.trim();
        this.unsplashAccessKey = unsplashAccessKey == null ? "" : unsplashAccessKey.trim();
        this.googlePlacesKey = googlePlacesKey == null ? "" : googlePlacesKey.trim();
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(8));
        this.photoRestTemplate = new RestTemplate(factory);
    }

    public JsonNode search(String query, String lang, Integer limit) {
        String trimmed = query == null ? "" : query.trim();
        String code = normalizeLang(lang);
        int n = clampLimit(limit);
        if (!StringUtils.hasText(trimmed)) {
            return emptySearch(trimmed, code);
        }
        if (!SAFE_TITLE.matcher(trimmed).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_query");
        }
        String encoded = URLEncoder.encode(trimmed, StandardCharsets.UTF_8).replace("+", "%20");
        String url = "https://" + code + ".wikipedia.org/w/rest.php/v1/search/page?q=" + encoded + "&limit=" + n;
        JsonNode raw = fetchJson(url, "search " + trimmed, code);
        return mapSearch(trimmed, code, raw);
    }

    /**
     * Summary in {@code lang} when Wikipedia has that edition, otherwise the
     * article in the language the source actually provides (English, then French).
     */
    public JsonNode fetchSummary(String title, String lang) {
        String trimmed = title == null ? "" : title.trim();
        if (!SAFE_TITLE.matcher(trimmed).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid_title");
        }
        String want = normalizeLang(lang);

        // Prefer the user's language via EN interlanguage links: English titles
        // like "Mars" collide on other wikis (disambiguation / unrelated pages).
        // French uses catalogue titles already disambiguated (Mars_(planète)).
        if (!"en".equals(want) && !"fr".equals(want)) {
            JsonNode localized = fetchViaLanglink(trimmed, "en", want);
            if (isUsable(localized)) {
                return localized;
            }
        }

        JsonNode direct = fetchOne(trimmed, want);
        if (isUsable(direct)) {
            return direct;
        }

        if (!"fr".equals(want)) {
            JsonNode fromFrench = fetchViaLanglink(trimmed, "fr", want);
            if (isUsable(fromFrench)) {
                return fromFrench;
            }
        }

        if (!"en".equals(want)) {
            JsonNode english = fetchOne(trimmed, "en");
            if (isUsable(english)) {
                return english;
            }
            JsonNode englishFromFr = fetchViaLanglink(trimmed, "fr", "en");
            if (isUsable(englishFromFr)) {
                return englishFromFr;
            }
        }

        if (!"fr".equals(want)) {
            JsonNode french = fetchOne(trimmed, "fr");
            if (isUsable(french)) {
                return french;
            }
            JsonNode frenchFromEn = fetchViaLanglink(trimmed, "en", "fr");
            if (isUsable(frenchFromEn)) {
                return frenchFromEn;
            }
        }

        return objectMapper.createObjectNode();
    }

    /**
     * Image for a map attraction or a place dot. Wikidata and the OpenStreetMap
     * tags already known for that object come first, then a search around the
     * click, then a geotagged Commons file whose title shares the place name.
     */
    public JsonNode fetchPoiPhoto(
            String id, String name, String nameEn, Double lat, Double lng,
            String wikipedia, String commons, String image, String source, String lang, Double radiusM) {
        String qid = normalizeWikidataId(id);
        String label = clipTitle(name);
        String english = clipTitle(nameEn);
        boolean located = isCoord(lat, lng);
        if (!StringUtils.hasText(qid) && !StringUtils.hasText(label) && !StringUtils.hasText(english)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "missing_poi");
        }
        String code = normalizeLang(lang);
        String only = photoSource(source);
        double radius = photoRadius(radiusM);
        if (located && unnamedPoint(label, english) && placeNameHelps(only)) {
            NearbyPlace place = nearestNamedPlace(lat, lng, radius);
            if (place != null) {
                label = place.name();
                if (!StringUtils.hasText(qid)) {
                    qid = place.wikidata();
                }
            } else {
                if (isCoordinateLabel(label)) {
                    label = "";
                }
                if (isCoordinateLabel(english)) {
                    english = "";
                }
            }
        }
        ObjectNode out = objectMapper.createObjectNode();
        out.put("title", StringUtils.hasText(label) ? label : english);
        out.put("imageUrl", "");
        out.put("pageUrl", "");
        out.put("source", "");
        out.putArray("photos");
        if (StringUtils.hasText(qid) && (allows(only, "wikidata") || allows(only, "wikipedia"))) {
            fillFromWikidata(out, qid, code, label, only);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText())) {
            fillFromOsmTags(out, label, english, wikipedia, commons, image, only);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && nominatimCanHelp(only)) {
            fillFromNominatim(out, label, english, lat, lng, code, only, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && allows(only, "wikipedia")) {
            fillFromMatchingArticle(out, label, code);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && allows(only, "wikipedia") && !english.equalsIgnoreCase(label)) {
            fillFromMatchingArticle(out, english, "en");
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "wikipedia")) {
            fillFromWikipediaNearby(out, lat, lng, code, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "commons")) {
            fillFromCommonsNearby(out, label, english, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "panoramio")) {
            fillFromPanoramio(out, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "camptocamp")) {
            fillFromCamptocamp(out, label, english, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "inaturalist")) {
            fillFromINaturalist(out, label, lat, lng, code, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "flickr")) {
            fillFromFlickr(out, label, english, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && allows(only, "openverse")
                && (specificPlaceName(label) || specificPlaceName(english) || "openverse".equals(only))) {
            fillFromOpenverse(out, label, english);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && allows(only, "unsplash")
                && (specificPlaceName(label) || specificPlaceName(english) || "unsplash".equals(only))) {
            fillFromUnsplash(out, label, english);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "mapillary")) {
            fillFromMapillary(out, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "panoramax")) {
            fillFromPanoramax(out, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "kartaview")) {
            fillFromKartaView(out, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "mapilio")) {
            fillFromMapilio(out, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "ortho")) {
            fillFromOrtho(out, lat, lng, radius);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText()) && located && allows(only, "google")) {
            fillFromGoogle(out, lat, lng, code, radius);
        }
        out.put("unsplash", StringUtils.hasText(unsplashAccessKey));
        out.put("google", StringUtils.hasText(googlePlacesKey));
        return out;
    }

    private static String photoSource(String raw) {
        if (!StringUtils.hasText(raw)) {
            return "";
        }
        String value = raw.trim().toLowerCase(Locale.ROOT);
        return switch (value) {
            case "wikidata", "wikipedia", "commons", "panoramio", "flickr", "openverse", "unsplash", "mapillary", "panoramax", "kartaview", "mapilio", "ortho", "camptocamp", "inaturalist", "osm", "google" -> value;
            default -> "";
        };
    }

    /** Keeps every photo already found. The first one stays in {@code imageUrl}. */
    private void rememberPhoto(ObjectNode out, String imageUrl, String pageUrl, String source) {
        rememberPhoto(out, imageUrl, pageUrl, source, false, "", false);
    }

    /** {@code pano} is a Mapillary 360° image the viewer can turn. */
    private void rememberPhoto(ObjectNode out, String imageUrl, String pageUrl, String source, boolean pano) {
        rememberPhoto(out, imageUrl, pageUrl, source, pano, "", false);
    }

    /**
     * {@code title} replaces the place name for this frame (a nearby article or file).
     * {@code nearby} is a photo of the surroundings, not one named after the place.
     */
    private void rememberPhoto(
            ObjectNode out, String imageUrl, String pageUrl, String source,
            boolean pano, String title, boolean nearby) {
        rememberPhoto(out, imageUrl, pageUrl, source, pano, title, nearby, Double.NaN, Double.NaN);
    }

    /** {@code photoLat} and {@code photoLng} are the picture's own GPS position, when it has one. */
    private void rememberPhoto(
            ObjectNode out, String imageUrl, String pageUrl, String source,
            boolean pano, String title, boolean nearby, double photoLat, double photoLng) {
        if (!StringUtils.hasText(imageUrl) || !imageUrl.startsWith("https://")) {
            return;
        }
        var photos = out.withArray("photos");
        for (JsonNode existing : photos) {
            if (imageUrl.equals(existing.path("imageUrl").asText())) {
                return;
            }
        }
        if (photos.size() >= PHOTO_GALLERY_MAX) {
            return;
        }
        String page = StringUtils.hasText(pageUrl) && pageUrl.startsWith("https://") ? pageUrl : "";
        String caption = StringUtils.hasText(title) ? clipTitle(title) : "";
        ObjectNode photo = photos.addObject();
        photo.put("imageUrl", imageUrl);
        photo.put("pageUrl", page);
        photo.put("source", source);
        if (StringUtils.hasText(caption)) {
            photo.put("title", caption);
        }
        if (pano) {
            photo.put("pano", true);
        }
        if (nearby) {
            photo.put("nearby", true);
        }
        if (geoPhoto(photoLat, photoLng)) {
            photo.put("lat", photoLat);
            photo.put("lng", photoLng);
        }
        if (!StringUtils.hasText(out.path("imageUrl").asText())) {
            out.put("imageUrl", imageUrl);
            out.put("pageUrl", page);
            out.put("source", source);
            out.put("pano", pano);
            if (StringUtils.hasText(caption)) {
                out.put("title", caption);
            }
        }
    }

    /** A picture position, not the clicked point. Out-of-range values are dropped. */
    private static boolean geoPhoto(double lat, double lng) {
        return Double.isFinite(lat) && Double.isFinite(lng)
                && lat >= -90 && lat <= 90
                && lng >= -180 && lng <= 180;
    }

    /** Empty {@code only} accepts every source. A named source skips the others. */
    private static boolean allows(String only, String source) {
        return !StringUtils.hasText(only) || only.equals(source);
    }

    /** A map click sends "46.27094, 5.93987" and no place name. */
    static boolean isCoordinateLabel(String value) {
        return StringUtils.hasText(value)
                && value.trim().matches("-?\\d+(?:\\.\\d+)?\\s*,\\s*-?\\d+(?:\\.\\d+)?");
    }

    /** Wikidata, Wikipedia, Openverse and Unsplash need a place, not a coordinate pair. */
    private static boolean placeNameHelps(String only) {
        return !StringUtils.hasText(only)
                || "wikidata".equals(only)
                || "wikipedia".equals(only)
                || "openverse".equals(only)
                || "unsplash".equals(only)
                || "flickr".equals(only);
    }

    /** No usable place name: blank, or only the clicked coordinates. */
    private static boolean unnamedPoint(String label, String english) {
        boolean labelBare = !StringUtils.hasText(label) || isCoordinateLabel(label);
        boolean englishBare = !StringUtils.hasText(english) || isCoordinateLabel(english);
        return labelBare && englishBare;
    }

    /** Name and Wikidata id of the OpenStreetMap feature closest to the click. */
    record NearbyPlace(String name, String wikidata) {}

    /**
     * Closest named OpenStreetMap feature inside the radius that carries a
     * Wikidata id. A coordinate label cannot be matched to "Crêt de la Neige".
     */
    private NearbyPlace nearestNamedPlace(double lat, double lng, double radiusM) {
        int meters = Math.max(10, (int) Math.round(radiusM));
        String key = String.format(Locale.US, "%.5f,%.5f,%d", lat, lng, meters);
        NearbyPlace cached = nearbyPlaceCache.get(key);
        if (cached != null) {
            return StringUtils.hasText(cached.name()) ? cached : null;
        }
        if (nearbyPlaceCache.size() > 200) {
            nearbyPlaceCache.clear();
        }
        String query = String.format(Locale.US, """
                [out:json][timeout:8];
                (
                  node(around:%1$d,%2$.6f,%3$.6f)["name"]["wikidata"];
                  way(around:%1$d,%2$.6f,%3$.6f)["name"]["wikidata"];
                );
                out tags center 20;
                """, meters, lat, lng);
        String[] urls = {
                "https://overpass.openstreetmap.fr/api/interpreter",
                "https://overpass-api.de/api/interpreter"
        };
        for (String url : urls) {
            MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
            form.add("data", query);
            JsonNode raw = postPhotoForm(url, form, "nearby place");
            if (raw == null || !raw.isObject() || !raw.has("elements")) {
                continue;
            }
            NearbyPlace found = closestNamedPlace(raw, lat, lng, radiusM);
            nearbyPlaceCache.put(key, found == null ? new NearbyPlace("", "") : found);
            return found;
        }
        return null;
    }

    static NearbyPlace closestNamedPlace(JsonNode raw, double lat, double lng, double radiusM) {
        JsonNode elements = raw == null ? null : raw.get("elements");
        if (elements == null || !elements.isArray()) {
            return null;
        }
        NearbyPlace best = null;
        double bestDistance = radiusM;
        for (JsonNode element : elements) {
            JsonNode tags = element.get("tags");
            if (tags == null || !tags.isObject()) {
                continue;
            }
            if ("administrative".equals(textOrEmpty(tags.get("boundary")))) {
                continue;
            }
            String name = textOrEmpty(tags.get("name"));
            String wikidata = normalizeWikidataId(textOrEmpty(tags.get("wikidata")));
            if (!StringUtils.hasText(name) || isCoordinateLabel(name) || !StringUtils.hasText(wikidata)) {
                continue;
            }
            double placeLat = element.path("lat").asDouble(Double.NaN);
            double placeLng = element.path("lon").asDouble(Double.NaN);
            if (!Double.isFinite(placeLat) || !Double.isFinite(placeLng)) {
                placeLat = element.path("center").path("lat").asDouble(Double.NaN);
                placeLng = element.path("center").path("lon").asDouble(Double.NaN);
            }
            if (!Double.isFinite(placeLat) || !Double.isFinite(placeLng)) {
                continue;
            }
            double distance = haversineMeters(lat, lng, placeLat, placeLng);
            if (distance <= bestDistance) {
                bestDistance = distance;
                best = new NearbyPlace(name, wikidata);
            }
        }
        return best;
    }

    /** Nominatim only recovers tags used by these sources. Openverse and Unsplash search by name. */
    private static boolean nominatimCanHelp(String only) {
        return allows(only, "wikidata") || allows(only, "wikipedia") || allows(only, "commons")
                || allows(only, "flickr") || allows(only, "mapillary") || allows(only, "osm");
    }

    /** Tags already stored on the OpenStreetMap object (place dot or recovered hit). */
    private void fillFromOsmTags(
            ObjectNode out, String label, String english,
            String wikipedia, String commons, String image, String only) {
        if (allows(only, "wikipedia")) {
            String[] wiki = parseWikipediaTag(wikipedia);
            if (wiki != null) {
                applyArticleImage(out, fetchOne(wiki[1], wiki[0]), label);
                if (StringUtils.hasText(out.path("imageUrl").asText())) {
                    return;
                }
            }
        }
        if (allows(only, "commons") && applyCommonsTag(out, commons, label, english)) {
            return;
        }
        String direct = osmImageUrl(image);
        if (allows(only, "osm") && StringUtils.hasText(direct)) {
            out.put("imageUrl", direct);
            out.put("pageUrl", direct);
            out.put("source", "osm");
        }
    }

    /**
     * The vector tile often drops Wikidata. The OpenStreetMap object at the
     * click still has it, plus wikipedia / image / commons tags.
     */
    private void fillFromNominatim(ObjectNode out, String label, String english, double lat, double lng, String lang, String only, double radiusM) {
        String query = StringUtils.hasText(label) ? label : english;
        if (!StringUtils.hasText(query)) {
            return;
        }
        double dLat = radiusM / 111_320.0;
        double dLng = dLat / Math.max(0.25, Math.cos(Math.toRadians(lat)));
        String viewbox = (lng - dLng) + "," + (lat + dLat) + "," + (lng + dLng) + "," + (lat - dLat);
        String url = "https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&limit=6&bounded=1"
                + "&q=" + urlEncode(query)
                + "&viewbox=" + viewbox;
        JsonNode raw = fetchPhotoJson(url, "nominatim " + query);
        if (raw == null || !raw.isArray() || raw.isEmpty()) {
            return;
        }
        List<JsonNode> hits = new ArrayList<>();
        raw.forEach(hits::add);
        hits.sort(Comparator.comparingDouble(hit -> distanceMeters(lat, lng, hit)));
        int tried = 0;
        for (JsonNode hit : hits) {
            if (tried >= 4 || StringUtils.hasText(out.path("imageUrl").asText())) {
                return;
            }
            double meters = distanceMeters(lat, lng, hit);
            String hitName = firstText(textOrEmpty(hit.get("name")), textOrEmpty(hit.path("namedetails").path("name")));
            if (!StringUtils.hasText(hitName)) {
                hitName = query;
            }
            boolean exact = fold(hitName).equals(fold(query)) || fold(hitName).equals(fold(english));
            if (meters > radiusM || !samePlace(query, hitName, meters) && !samePlace(english, hitName, meters)) {
                continue;
            }
            if (skipOsmClass(textOrEmpty(hit.get("category")), meters, exact)) {
                continue;
            }
            tried++;
            JsonNode tags = hit.get("extratags");
            if (tags == null || !tags.isObject()) {
                continue;
            }
            String foundId = normalizeWikidataId(textOrEmpty(tags.get("wikidata")));
            if (StringUtils.hasText(foundId) && (allows(only, "wikidata") || allows(only, "wikipedia"))) {
                fillFromWikidata(out, foundId, lang, label, only);
                if (StringUtils.hasText(out.path("imageUrl").asText())) {
                    return;
                }
            }
            if (allows(only, "wikipedia")) {
                String[] wiki = parseWikipediaTag(textOrEmpty(tags.get("wikipedia")));
                if (wiki != null) {
                    applyArticleImage(out, fetchOne(wiki[1], wiki[0]), label);
                    if (StringUtils.hasText(out.path("imageUrl").asText())) {
                        return;
                    }
                }
            }
            if (allows(only, "commons") && applyCommonsTag(out, textOrEmpty(tags.get("wikimedia_commons")), label, english)) {
                return;
            }
            if (allows(only, "flickr") && applyFlickrTag(out, textOrEmpty(tags.get("flickr")))) {
                return;
            }
            if (allows(only, "mapillary") && applyMapillaryId(out, textOrEmpty(tags.get("mapillary")))) {
                return;
            }
            String image = osmImageUrl(textOrEmpty(tags.get("image")));
            if (allows(only, "osm") && StringUtils.hasText(image)) {
                out.put("imageUrl", image);
                out.put("pageUrl", image);
                out.put("source", "osm");
                return;
            }
        }
    }

    /**
     * Geotagged Commons files within the search radius. Files named like the
     * place come first. The other photographs around the point stay in the gallery.
     */
    private void fillFromCommonsNearby(ObjectNode out, String label, String english, double lat, double lng, double radiusM) {
        int fetch = 100;
        String url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=geosearch"
                + "&gscoord=" + lat + "|" + lng
                + "&gsradius=" + (int) radiusM + "&gsnamespace=6&gslimit=" + fetch;
        JsonNode raw = fetchPhotoJson(url, "commons geo " + label);
        JsonNode rows = raw == null ? null : raw.path("query").path("geosearch");
        if (rows == null || !rows.isArray()) {
            return;
        }
        List<JsonNode> named = new ArrayList<>();
        List<JsonNode> scenic = new ArrayList<>();
        for (JsonNode row : rows) {
            String title = textOrEmpty(row.get("title"));
            double dist = row.path("dist").asDouble(Double.MAX_VALUE);
            if (!scenicCommonsFile(title) || panoramioFile(title) || dist > radiusM) {
                continue;
            }
            if (samePlace(label, title, dist) || samePlace(english, title, dist)) {
                named.add(row);
            } else {
                scenic.add(row);
            }
        }
        Comparator<JsonNode> byDistance = Comparator.comparingDouble(row -> row.path("dist").asDouble(Double.MAX_VALUE));
        named.sort(byDistance);
        scenic.sort(byDistance);
        List<JsonNode> chosen = new ArrayList<>(named.size() + scenic.size());
        chosen.addAll(named);
        chosen.addAll(scenic);
        int limit = PHOTO_GALLERY_MAX;
        int added = 0;
        for (JsonNode row : chosen) {
            if (added >= limit) {
                break;
            }
            boolean nearby = !named.contains(row);
            int before = out.withArray("photos").size();
            applyCommonsFile(
                    out, textOrEmpty(row.get("title")), nearby, "commons",
                    row.path("lat").asDouble(Double.NaN), row.path("lon").asDouble(Double.NaN));
            if (out.withArray("photos").size() > before) {
                added++;
            }
        }
    }

    /**
     * Panoramio closed in 2016. The photos that were given to Wikimedia stay
     * on Commons, under a title that ends with “panoramio”. They get their own
     * button so a summit full of them does not crowd out the other files.
     */
    private void fillFromPanoramio(ObjectNode out, double lat, double lng, double radiusM) {
        Map<String, PhotoSpot> found = new LinkedHashMap<>();
        String geoUrl = "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=geosearch"
                + "&gscoord=" + lat + "|" + lng
                + "&gsradius=" + (int) radiusM + "&gsnamespace=6&gsprimary=all&gslimit=100";
        addPanoramioRows(found, fetchPhotoJson(geoUrl, "panoramio"), radiusM);
        if (found.size() < PHOTO_GALLERY_MAX) {
            String query = String.format(Locale.US, "panoramio nearcoord:%dm,%.6f,%.6f", (int) radiusM, lat, lng);
            String searchUrl = "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search"
                    + "&srnamespace=6&srlimit=50&srsearch=" + urlEncode(query);
            addPanoramioByTitle(found, fetchPhotoJson(searchUrl, "panoramio search"), lat, lng, radiusM);
        }
        List<Map.Entry<String, PhotoSpot>> ordered = new ArrayList<>(found.entrySet());
        ordered.sort(Comparator.comparingDouble(entry -> entry.getValue().distance()));
        int added = 0;
        for (Map.Entry<String, PhotoSpot> hit : ordered) {
            if (added >= PHOTO_GALLERY_MAX) {
                break;
            }
            int before = out.withArray("photos").size();
            PhotoSpot spot = hit.getValue();
            applyCommonsFile(out, hit.getKey(), true, "panoramio", spot.lat(), spot.lng());
            if (out.withArray("photos").size() > before) {
                added++;
            }
        }
    }

    private void addPanoramioRows(Map<String, PhotoSpot> found, JsonNode raw, double radiusM) {
        JsonNode rows = raw == null ? null : raw.path("query").path("geosearch");
        if (rows == null || !rows.isArray()) {
            return;
        }
        for (JsonNode row : rows) {
            String title = textOrEmpty(row.get("title"));
            double dist = row.path("dist").asDouble(Double.MAX_VALUE);
            if (!panoramioFile(title) || !scenicCommonsFile(title) || dist > radiusM) {
                continue;
            }
            keepCloser(found, title, dist, row.path("lat").asDouble(Double.NaN), row.path("lon").asDouble(Double.NaN));
        }
    }

    /** Titles from a word search have no distance, so the coordinates are read next. */
    private void addPanoramioByTitle(Map<String, PhotoSpot> found, JsonNode raw, double lat, double lng, double radiusM) {
        JsonNode hits = raw == null ? null : raw.path("query").path("search");
        if (hits == null || !hits.isArray() || hits.isEmpty()) {
            return;
        }
        List<String> titles = new ArrayList<>();
        for (JsonNode hit : hits) {
            String title = textOrEmpty(hit.get("title"));
            if (panoramioFile(title) && scenicCommonsFile(title) && !found.containsKey(title)) {
                titles.add(title);
            }
        }
        if (titles.isEmpty()) {
            return;
        }
        StringBuilder joined = new StringBuilder();
        for (String title : titles) {
            if (joined.length() > 0) {
                joined.append("%7C");
            }
            joined.append(urlEncode(title));
        }
        String url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=coordinates&titles="
                + joined;
        JsonNode loaded = fetchPhotoJson(url, "panoramio coords");
        JsonNode pages = loaded == null ? null : loaded.path("query").path("pages");
        if (pages == null || !pages.isObject()) {
            return;
        }
        pages.fields().forEachRemaining(entry -> {
            JsonNode page = entry.getValue();
            String title = textOrEmpty(page.get("title"));
            JsonNode coords = page.path("coordinates");
            if (!panoramioFile(title) || !coords.isArray() || coords.isEmpty()) {
                return;
            }
            double photoLat = coords.get(0).path("lat").asDouble(Double.NaN);
            double photoLng = coords.get(0).path("lon").asDouble(Double.NaN);
            double distance = haversineMeters(lat, lng, photoLat, photoLng);
            if (Double.isFinite(distance) && distance <= radiusM) {
                keepCloser(found, title, distance, photoLat, photoLng);
            }
        });
    }

    /** Keeps the closer of two hits for the same file. */
    private static void keepCloser(Map<String, PhotoSpot> found, String title, double distance, double lat, double lng) {
        if (!StringUtils.hasText(title) || !Double.isFinite(distance)) {
            return;
        }
        PhotoSpot current = found.get(title);
        if (current == null || distance < current.distance()) {
            found.put(title, new PhotoSpot(distance, lat, lng));
        }
    }

    private record PhotoSpot(double distance, double lat, double lng) {}

    /** A Commons file that came from Panoramio. The site itself no longer answers. */
    static boolean panoramioFile(String title) {
        String folded = fold(title);
        return folded.contains("panoramio") || folded.contains("panoramia");
    }

    static String panoramioCaption(String fileTitle) {
        String caption = commonsCaption(fileTitle);
        return caption.replaceAll("(?i)\\s+-\\s+panorami[oa](?:\\s+\\(\\d+\\))?$", "").trim();
    }

    /**
     * Photos published on Google Maps for places inside the radius. Google only
     * returns them through Places API (New), and at most twenty places per search.
     * The picture address is resolved here so the key never reaches the browser.
     */
    private void fillFromGoogle(ObjectNode out, double lat, double lng, String lang, double radiusM) {
        if (!StringUtils.hasText(googlePlacesKey)) {
            return;
        }
        ObjectNode body = objectMapper.createObjectNode();
        body.put("maxResultCount", 20);
        body.put("rankPreference", "DISTANCE");
        if (SAFE_LANGS.contains(lang)) {
            body.put("languageCode", lang);
        }
        ObjectNode circle = body.putObject("locationRestriction").putObject("circle");
        ObjectNode center = circle.putObject("center");
        center.put("latitude", lat);
        center.put("longitude", lng);
        circle.put("radius", radiusM);
        JsonNode raw = postGoogleJson(
                "https://places.googleapis.com/v1/places:searchNearby",
                body.toString(),
                "places.displayName,places.location,places.googleMapsUri,"
                        + "places.photos.name,places.photos.authorAttributions.displayName,"
                        + "places.photos.authorAttributions.uri");
        JsonNode places = raw == null ? null : raw.get("places");
        if (places == null || !places.isArray() || places.isEmpty()) {
            return;
        }
        List<List<GooglePlacePhoto>> grouped = new ArrayList<>();
        for (JsonNode place : places) {
            double placeLat = place.path("location").path("latitude").asDouble(Double.NaN);
            double placeLng = place.path("location").path("longitude").asDouble(Double.NaN);
            double distance = haversineMeters(lat, lng, placeLat, placeLng);
            if (!Double.isFinite(distance) || distance > radiusM) {
                continue;
            }
            String placeName = textOrEmpty(place.path("displayName").path("text"));
            String maps = googlePageUrl(textOrEmpty(place.get("googleMapsUri")));
            JsonNode photos = place.get("photos");
            if (photos == null || !photos.isArray()) {
                continue;
            }
            List<GooglePlacePhoto> group = new ArrayList<>();
            for (JsonNode photo : photos) {
                String name = textOrEmpty(photo.get("name"));
                if (!googlePhotoName(name)) {
                    continue;
                }
                String author = "";
                String authorPage = "";
                JsonNode attributions = photo.get("authorAttributions");
                if (attributions != null && attributions.isArray() && !attributions.isEmpty()) {
                    author = textOrEmpty(attributions.get(0).get("displayName"));
                    authorPage = googlePageUrl(textOrEmpty(attributions.get(0).get("uri")));
                }
                String caption = placeName;
                if (StringUtils.hasText(author)) {
                    caption = StringUtils.hasText(caption) ? caption + " · " + author : author;
                }
                group.add(new GooglePlacePhoto(
                        name, StringUtils.hasText(authorPage) ? authorPage : maps, caption, distance, placeLat, placeLng));
            }
            if (!group.isEmpty()) {
                grouped.add(group);
            }
        }
        List<GooglePlacePhoto> chosen = new ArrayList<>();
        for (int round = 0; chosen.size() < 24; round++) {
            boolean any = false;
            for (List<GooglePlacePhoto> group : grouped) {
                if (round < group.size() && chosen.size() < 24) {
                    chosen.add(group.get(round));
                    any = true;
                }
            }
            if (!any) {
                break;
            }
        }
        if (chosen.isEmpty()) {
            return;
        }
        String[] images = new String[chosen.size()];
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(6, chosen.size()));
        try {
            List<CompletableFuture<Void>> waits = new ArrayList<>();
            for (int i = 0; i < chosen.size(); i++) {
                int index = i;
                waits.add(CompletableFuture.runAsync(() -> {
                images[index] = googlePhotoMedia(chosen.get(index).name());
            }, pool));
            }
            CompletableFuture.allOf(waits.toArray(CompletableFuture[]::new)).get(12, TimeUnit.SECONDS);
        } catch (TimeoutException ignored) {
            // The pictures that arrived still go in the gallery.
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (Exception ignored) {
            // One failed lookup must not drop the others.
        } finally {
            pool.shutdownNow();
        }
        for (int i = 0; i < chosen.size(); i++) {
            if (!StringUtils.hasText(images[i])) {
                continue;
            }
            GooglePlacePhoto photo = chosen.get(i);
            rememberPhoto(out, images[i], photo.page(), "google", false, photo.title(), true, photo.lat(), photo.lng());
        }
    }

    private String googlePhotoMedia(String photoName) {
        if (!googlePhotoName(photoName)) {
            return "";
        }
        String url = "https://places.googleapis.com/v1/" + photoName
                + "/media?maxHeightPx=1200&maxWidthPx=1600&skipHttpRedirect=true";
        JsonNode raw = postGoogleJson(url, "", "");
        return googleImageUrl(raw == null ? "" : textOrEmpty(raw.get("photoUri")));
    }

    private JsonNode postGoogleJson(String url, String body, String fieldMask) {
        if (!url.startsWith("https://places.googleapis.com/")) {
            return objectMapper.nullNode();
        }
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
            headers.set("X-Goog-Api-Key", googlePlacesKey);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            if (StringUtils.hasText(fieldMask)) {
                headers.set("X-Goog-FieldMask", fieldMask);
                headers.setContentType(MediaType.APPLICATION_JSON);
            }
            HttpEntity<String> entity = StringUtils.hasText(body)
                    ? new HttpEntity<>(body, headers)
                    : new HttpEntity<>(headers);
            ResponseEntity<String> response = photoRestTemplate.exchange(
                    URI.create(url),
                    StringUtils.hasText(body) ? HttpMethod.POST : HttpMethod.GET,
                    entity,
                    String.class);
            String text = response.getBody();
            if (!StringUtils.hasText(text)) {
                return objectMapper.nullNode();
            }
            return objectMapper.readTree(text);
        } catch (Exception e) {
            log.warn("Google Places unavailable");
            return objectMapper.nullNode();
        }
    }

    /** Resource name Places returns, nothing else. */
    static boolean googlePhotoName(String name) {
        return StringUtils.hasText(name)
                && name.matches("places/[A-Za-z0-9_-]{8,200}/photos/[A-Za-z0-9_-]{8,800}");
    }

    /** Picture host Google sends back. A foreign host is refused. */
    static String googleImageUrl(String url) {
        return googleHost(url, "googleusercontent.com", "ggpht.com") ? url.trim() : "";
    }

    /** Attribution or place page. Only a Google address is kept. */
    static String googlePageUrl(String url) {
        return googleHost(url, "google.com") ? url.trim() : "";
    }

    private static boolean googleHost(String url, String... suffixes) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return false;
        }
        try {
            String host = URI.create(url.trim()).getHost();
            if (!StringUtils.hasText(host)) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            for (String suffix : suffixes) {
                if (host.equals(suffix) || host.endsWith("." + suffix)) {
                    return true;
                }
            }
            return false;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private record GooglePlacePhoto(String name, String page, String title, double distance, double lat, double lng) {}

    /**
     * Illustrated Wikipedia article within the search radius, when the
     * place itself has no page.
     */
    private void fillFromWikipediaNearby(ObjectNode out, double lat, double lng, String lang, double radiusM) {
        if (collectNearbyArticles(out, lat, lng, lang, radiusM)) {
            return;
        }
        if (!"fr".equals(lang)) {
            collectNearbyArticles(out, lat, lng, "fr", radiusM);
        }
    }

    private boolean collectNearbyArticles(ObjectNode out, double lat, double lng, String lang, double radiusM) {
        int fetch = widePhotoCap(radiusM, 6, 12);
        int tryCap = widePhotoCap(radiusM, 4, 8);
        int addCap = widePhotoCap(radiusM, 3, 6);
        String url = "https://" + lang + ".wikipedia.org/w/api.php?action=query&format=json&list=geosearch"
                + "&gscoord=" + lat + "|" + lng
                + "&gsradius=" + (int) radiusM + "&gslimit=" + fetch;
        JsonNode raw = fetchPhotoJson(url, "wiki geo " + lang);
        JsonNode rows = raw == null ? null : raw.path("query").path("geosearch");
        if (rows == null || !rows.isArray()) {
            return false;
        }
        int tried = 0;
        int added = 0;
        for (JsonNode row : rows) {
            if (tried >= tryCap || added >= addCap) {
                break;
            }
            String title = textOrEmpty(row.get("title"));
            double dist = row.path("dist").asDouble(Double.MAX_VALUE);
            if (!StringUtils.hasText(title) || dist > radiusM || skipNearbyArticle(title)) {
                continue;
            }
            tried++;
            int before = out.withArray("photos").size();
            rememberArticle(
                    out, fetchOne(title, lang), true,
                    row.path("lat").asDouble(Double.NaN), row.path("lon").asDouble(Double.NaN));
            if (out.withArray("photos").size() > before) {
                added++;
            }
        }
        return added > 0;
    }

    private static boolean skipNearbyArticle(String title) {
        String folded = fold(title);
        return folded.startsWith("canton ")
                || folded.startsWith("arrondissement ")
                || folded.startsWith("departement ")
                || folded.startsWith("department ")
                || folded.startsWith("liste ")
                || folded.startsWith("list of ");
    }

    private void rememberArticle(ObjectNode out, JsonNode summary, boolean nearby) {
        rememberArticle(out, summary, nearby, Double.NaN, Double.NaN);
    }

    private void rememberArticle(ObjectNode out, JsonNode summary, boolean nearby, double photoLat, double photoLng) {
        if (!isUsable(summary)) {
            return;
        }
        String image = safeImageUrl(widerThumb(textOrEmpty(summary.path("thumbnail").path("source"))));
        if (!StringUtils.hasText(image)) {
            image = safeImageUrl(textOrEmpty(summary.path("originalimage").path("source")));
        }
        if (!StringUtils.hasText(image)) {
            return;
        }
        String page = safePageUrl(textOrEmpty(summary.path("content_urls").path("desktop").path("page")));
        String title = textOrEmpty(summary.get("title"));
        rememberPhoto(out, image, page, "wikipedia", false, title, nearby, photoLat, photoLng);
    }

    /** Wikimedia thumb URLs are 330 px. The popup is readable at 960. */
    private static String widerThumb(String url) {
        if (!StringUtils.hasText(url)) {
            return "";
        }
        return url.replaceAll("/\\d+px-", "/960px-");
    }

    /**
     * Street-level photo from Panoramax, the open coverage used on French roads.
     * No account is required. A picture farther than the search radius is left out.
     */
    private void fillFromPanoramax(ObjectNode out, double lat, double lng, double radiusM) {
        double dLat = radiusM / 111_320.0;
        double dLng = dLat / Math.max(0.2, Math.cos(Math.toRadians(lat)));
        String url = String.format(Locale.US,
                "https://api.panoramax.xyz/api/search?limit=200&bbox=%.5f,%.5f,%.5f,%.5f",
                lng - dLng, lat - dLat, lng + dLng, lat + dLat);
        List<JsonNode> rows = new ArrayList<>();
        for (int page = 0; page < 2 && rows.size() < PHOTO_CANDIDATE_MAX; page++) {
            JsonNode raw = fetchPhotoJson(url, "panoramax");
            JsonNode features = raw == null ? null : raw.get("features");
            if (features == null || !features.isArray() || features.isEmpty()) {
                break;
            }
            features.forEach(rows::add);
            String next = panoramaxNextPage(raw);
            if (!StringUtils.hasText(next) || features.size() < 200) {
                break;
            }
            url = next;
        }
        if (rows.isEmpty()) {
            return;
        }
        double[][] points = new double[rows.size()][3];
        for (int i = 0; i < rows.size(); i++) {
            JsonNode coords = rows.get(i).path("geometry").path("coordinates");
            if (!coords.isArray() || coords.size() < 2) {
                points[i][2] = Double.NaN;
                continue;
            }
            points[i][1] = coords.get(0).asDouble();
            points[i][0] = coords.get(1).asDouble();
            points[i][2] = haversineMeters(lat, lng, points[i][0], points[i][1]);
        }
        for (int index : coverCircle(points, radiusM, PHOTO_GALLERY_MAX, STREET_FRAME_SPACING_M)) {
            JsonNode feature = rows.get(index);
            String id = textOrEmpty(feature.get("id"));
            if (!id.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
                continue;
            }
            String image = panoramaxImage(feature);
            if (!StringUtils.hasText(image)) {
                continue;
            }
            rememberPhoto(
                    out, image, "https://api.panoramax.xyz/#focus=pic&pic=" + id,
                    "panoramax", panoramaxPano(feature), "", true, points[index][0], points[index][1]);
        }
    }

    /** Next search page, and only that. A foreign host is refused. */
    static String panoramaxNextPage(JsonNode raw) {
        JsonNode links = raw == null ? null : raw.get("links");
        if (links == null || !links.isArray()) {
            return "";
        }
        for (JsonNode link : links) {
            if (!"next".equals(textOrEmpty(link.get("rel")))) {
                continue;
            }
            return httpsOnHost(textOrEmpty(link.get("href")), "api.panoramax.xyz", "/api/search");
        }
        return "";
    }

    /**
     * Prefer the JPEG already hosted on a catalog we can read. Pictures stored on
     * the instance's object storage are fetched through the catalog, which redirects
     * to that file. A raw storage URL cannot be read into the 360° viewer.
     */
    static String panoramaxImage(JsonNode feature) {
        String sd = textOrEmpty(feature.path("assets").path("sd").path("href"));
        String thumb = textOrEmpty(feature.path("assets").path("thumb").path("href"));
        String chosen = sd.startsWith("https://") ? sd : thumb;
        if (panoramaxImageHost(chosen)) {
            return chosen;
        }
        String id = textOrEmpty(feature.get("id"));
        if (id.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
            return "https://api.panoramax.xyz/api/pictures/" + id + "/sd.jpg";
        }
        return "";
    }

    /**
     * A Panoramax sphere is an equirectangular frame: field of view around 360°,
     * or a picture twice as wide as it is tall. The same viewer as Mapillary can turn it.
     */
    static boolean panoramaxPano(JsonNode feature) {
        if (feature == null || !feature.isObject()) {
            return false;
        }
        JsonNode properties = feature.path("properties");
        JsonNode orientation = properties.path("pers:interior_orientation");
        double fov = jsonDouble(orientation.path("field_of_view"));
        if (!Double.isFinite(fov)) {
            fov = jsonDouble(properties.path("field_of_view"));
        }
        if (fov >= 300) {
            return true;
        }
        JsonNode dims = orientation.path("sensor_array_dimensions");
        if (dims.isArray() && dims.size() >= 2 && equirectFrame(jsonDouble(dims.get(0)), jsonDouble(dims.get(1)))) {
            return true;
        }
        JsonNode exif = properties.path("exif");
        double width = jsonDouble(exif.path("Exif.Photo.PixelXDimension"));
        double height = jsonDouble(exif.path("Exif.Photo.PixelYDimension"));
        if (!equirectFrame(width, height)) {
            width = jsonDouble(exif.path("Exif.Image.ImageWidth"));
            height = jsonDouble(exif.path("Exif.Image.ImageLength"));
        }
        return equirectFrame(width, height);
    }

    static boolean equirectFrame(double width, double height) {
        if (!(width > 0) || !(height > 0)) {
            return false;
        }
        double ratio = width / height;
        return ratio >= 1.9 && ratio <= 2.1;
    }

    private static double jsonDouble(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return Double.NaN;
        }
        if (node.isNumber()) {
            return node.asDouble();
        }
        if (!node.isTextual()) {
            return Double.NaN;
        }
        try {
            return Double.parseDouble(node.asText().trim());
        } catch (NumberFormatException e) {
            return Double.NaN;
        }
    }

    private static boolean panoramaxImageHost(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return false;
        }
        try {
            String host = URI.create(url.trim()).getHost();
            if (!StringUtils.hasText(host)) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            return "panoramax.xyz".equals(host) || host.endsWith(".panoramax.xyz")
                    || "panoramax.fr".equals(host) || host.endsWith(".panoramax.fr")
                    || "panoramax.openstreetmap.fr".equals(host)
                    || "panoramax.ign.fr".equals(host) || host.endsWith(".panoramax.ign.fr");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /**
     * Geotagged mountain photo from Camptocamp. The bounding box is Web Mercator
     * metres. A file whose camera position is outside the search radius is left out.
     * No account is required.
     */
    private void fillFromCamptocamp(
            ObjectNode out, String label, String english, double lat, double lng, double radiusM) {
        int cap = PHOTO_GALLERY_MAX;
        String bbox = urlEncode(webMercatorBbox(lat, lng, radiusM));
        List<JsonNode> rows = new ArrayList<>();
        String firstId = "";
        for (int offset = 0; offset <= 100 && rows.size() < PHOTO_CANDIDATE_MAX; offset += 50) {
            String url = "https://api.camptocamp.org/images?limit=50&offset=" + offset
                    + "&pl=fr&bbox=" + bbox;
            JsonNode raw = fetchPhotoJson(url, "camptocamp");
            JsonNode documents = raw == null ? null : raw.get("documents");
            if (documents == null || !documents.isArray() || documents.isEmpty()) {
                break;
            }
            String pageId = documents.get(0).path("document_id").asText("");
            if (offset > 0 && pageId.equals(firstId)) {
                break;
            }
            if (offset == 0) {
                firstId = pageId;
            }
            documents.forEach(rows::add);
            if (documents.size() < 50) {
                break;
            }
        }
        if (rows.isEmpty()) {
            return;
        }
        rows.sort(Comparator.comparingDouble(row -> camptocampDistance(lat, lng, row)));
        int added = 0;
        for (JsonNode row : rows) {
            if (added >= cap) {
                break;
            }
            double distance = camptocampDistance(lat, lng, row);
            if (distance > radiusM) {
                break;
            }
            String image = camptocampImageUrl(textOrEmpty(row.get("filename")));
            long id = row.path("document_id").asLong(0);
            if (!StringUtils.hasText(image) || id <= 0) {
                continue;
            }
            String title = camptocampTitle(row);
            boolean named = samePlace(label, title, distance) || samePlace(english, title, distance);
            int before = out.withArray("photos").size();
            double[] at = camptocampLatLng(row);
            rememberPhoto(
                    out, image, "https://www.camptocamp.org/images/" + id + "/fr",
                    "camptocamp", false, title, !named,
                    at == null ? Double.NaN : at[0], at == null ? Double.NaN : at[1]);
            if (out.withArray("photos").size() > before) {
                added++;
            }
        }
    }

    private double camptocampDistance(double lat, double lng, JsonNode row) {
        double[] at = camptocampLatLng(row);
        if (at == null) {
            return Double.MAX_VALUE;
        }
        return haversineMeters(lat, lng, at[0], at[1]);
    }

    private double[] camptocampLatLng(JsonNode row) {
        String geom = textOrEmpty(row.path("geometry").path("geom"));
        if (!geom.startsWith("{")) {
            return null;
        }
        try {
            JsonNode coords = objectMapper.readTree(geom).path("coordinates");
            if (!coords.isArray() || coords.size() < 2) {
                return null;
            }
            return mercatorToLatLng(coords.get(0).asDouble(), coords.get(1).asDouble());
        } catch (Exception e) {
            return null;
        }
    }

    private static String camptocampTitle(JsonNode row) {
        String title = "";
        JsonNode locales = row.path("locales");
        if (!locales.isArray()) {
            return "";
        }
        for (JsonNode locale : locales) {
            String value = textOrEmpty(locale.get("title"));
            if (!StringUtils.hasText(value)) {
                continue;
            }
            title = value;
            if ("fr".equals(textOrEmpty(locale.get("lang")))) {
                break;
            }
        }
        return title;
    }

    /** Big Camptocamp rendition ({@code BI}), still small enough for the popup. */
    static String camptocampImageUrl(String filename) {
        if (!StringUtils.hasText(filename)) {
            return "";
        }
        Matcher matcher = Pattern.compile("^(\\d+_\\d+)\\.(jpe?g|png|webp)$", Pattern.CASE_INSENSITIVE)
                .matcher(filename.trim());
        if (!matcher.matches()) {
            return "";
        }
        return "https://media.camptocamp.org/c2corg-active/"
                + matcher.group(1) + "BI." + matcher.group(2).toLowerCase(Locale.ROOT);
    }

    /**
     * Nature photos from iNaturalist within the search radius. The radius is in
     * kilometres. No account is required. One frame per observation. The whole
     * circle is read, not only the first handful of popular observations.
     */
    private void fillFromINaturalist(
            ObjectNode out, String label, double lat, double lng, String lang, double radiusM) {
        String locale = SAFE_LANGS.contains(lang) ? lang : "en";
        double radiusKm = Math.max(0.01, radiusM / 1000.0);
        int perPage = 100;
        for (int page = 1; page <= 4; page++) {
            String url = String.format(Locale.US,
                    "https://api.inaturalist.org/v1/observations?photos=true&order_by=votes&order=desc"
                            + "&per_page=%d&page=%d&locale=%s&lat=%.6f&lng=%.6f&radius=%.3f",
                    perPage, page, locale, lat, lng, radiusKm);
            JsonNode raw = fetchPhotoJson(url, "inaturalist " + label);
            JsonNode results = raw == null ? null : raw.get("results");
            if (results == null || !results.isArray() || results.isEmpty()) {
                return;
            }
            int seen = 0;
            for (JsonNode row : results) {
                seen++;
                if (out.withArray("photos").size() >= PHOTO_GALLERY_MAX) {
                    return;
                }
                double distance = inaturalistDistance(lat, lng, row);
                if (!Double.isFinite(distance) || distance > radiusM) {
                    continue;
                }
                String id = row.path("id").asText("");
                if (!id.matches("\\d{1,12}")) {
                    continue;
                }
                String image = inaturalistPhoto(row.get("photos"));
                if (!StringUtils.hasText(image)) {
                    continue;
                }
                String title = firstText(
                        textOrEmpty(row.path("taxon").path("preferred_common_name")),
                        textOrEmpty(row.get("species_guess")),
                        textOrEmpty(row.path("taxon").path("name")));
                double[] at = inaturalistLatLng(row);
                rememberPhoto(
                        out, image, "https://www.inaturalist.org/observations/" + id,
                        "inaturalist", false, title, true,
                        at == null ? Double.NaN : at[0], at == null ? Double.NaN : at[1]);
            }
            int total = raw.path("total_results").asInt(seen);
            if (seen < perPage || page * perPage >= total) {
                return;
            }
        }
    }

    /** First usable photo on the observation. iNaturalist serves several sizes. */
    private static String inaturalistPhoto(JsonNode photos) {
        if (photos == null || !photos.isArray()) {
            return "";
        }
        for (JsonNode photo : photos) {
            String image = inaturalistImageUrl(textOrEmpty(photo.get("url")));
            if (StringUtils.hasText(image)) {
                return image;
            }
        }
        return "";
    }

    private static double inaturalistDistance(double lat, double lng, JsonNode row) {
        double[] at = inaturalistLatLng(row);
        if (at == null) {
            return Double.NaN;
        }
        return haversineMeters(lat, lng, at[0], at[1]);
    }

    private static double[] inaturalistLatLng(JsonNode row) {
        JsonNode coords = row.path("geojson").path("coordinates");
        if (!coords.isArray() || coords.size() < 2) {
            return null;
        }
        return new double[] { coords.get(1).asDouble(), coords.get(0).asDouble() };
    }

    /** iNaturalist serves a square thumb. The popup uses the large rendition. */
    static String inaturalistImageUrl(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return "";
        }
        try {
            URI uri = URI.create(url.trim());
            String host = uri.getHost();
            if (!StringUtils.hasText(host)) {
                return "";
            }
            host = host.toLowerCase(Locale.ROOT);
            if (!"inaturalist-open-data.s3.amazonaws.com".equals(host) && !"static.inaturalist.org".equals(host)) {
                return "";
            }
            String path = uri.getRawPath();
            if (!StringUtils.hasText(path) || path.contains("..")) {
                return "";
            }
            String sized = path.replaceFirst("/(square|thumb|small|medium)\\.(jpe?g|png|webp)$", "/large.$2");
            if (!sized.matches(".*/large\\.(jpe?g|png|webp)$")) {
                return "";
            }
            return "https://" + host + sized;
        } catch (IllegalArgumentException e) {
            return "";
        }
    }

    /**
     * Street-level photo from KartaView (OpenStreetCam). No account is required.
     * Frames a few metres apart are the same drive, so only one of them is kept.
     */
    private void fillFromKartaView(ObjectNode out, double lat, double lng, double radiusM) {
        int cap = PHOTO_GALLERY_MAX;
        List<JsonNode> photos = new ArrayList<>();
        for (int page = 1; page <= 4 && photos.size() < PHOTO_CANDIDATE_MAX; page++) {
            MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
            form.add("lat", String.format(Locale.US, "%.6f", lat));
            form.add("lng", String.format(Locale.US, "%.6f", lng));
            form.add("radius", Integer.toString((int) Math.round(radiusM)));
            form.add("page", Integer.toString(page));
            form.add("ipp", "100");
            JsonNode raw = postPhotoForm("https://api.kartaview.org/1.0/list/nearby-photos/", form, "kartaview");
            if (raw == null || raw.path("status").path("apiCode").asInt(0) != 600) {
                break;
            }
            JsonNode rows = raw.get("currentPageItems");
            if (rows == null || !rows.isArray() || rows.isEmpty()) {
                break;
            }
            int before = photos.size();
            rows.forEach(photos::add);
            if (rows.size() < 100 || photos.size() == before) {
                break;
            }
        }
        if (photos.isEmpty()) {
            return;
        }
        double[][] points = new double[photos.size()][3];
        for (int i = 0; i < photos.size(); i++) {
            points[i][0] = jsonDouble(photos.get(i).get("lat"));
            points[i][1] = jsonDouble(photos.get(i).get("lng"));
            if (!Double.isFinite(points[i][0]) || !Double.isFinite(points[i][1])) {
                points[i][2] = Double.NaN;
            } else {
                points[i][2] = haversineMeters(lat, lng, points[i][0], points[i][1]);
            }
        }
        for (int index : coverCircle(points, radiusM, cap, STREET_FRAME_SPACING_M)) {
            JsonNode row = photos.get(index);
            String image = kartaviewImageUrl(firstText(
                    textOrEmpty(row.get("lth_name")),
                    textOrEmpty(row.get("name")),
                    textOrEmpty(row.get("th_name"))));
            String sequence = textOrEmpty(row.get("sequence_id"));
            String sequenceIndex = textOrEmpty(row.get("sequence_index"));
            if (!StringUtils.hasText(image) || !sequence.matches("\\d{1,12}") || !sequenceIndex.matches("\\d{1,8}")) {
                continue;
            }
            boolean pano = jsonDouble(row.get("field_of_view")) >= 300;
            rememberPhoto(
                    out, image, "https://kartaview.org/details/" + sequence + "/" + sequenceIndex,
                    "kartaview", pano, "", true, points[index][0], points[index][1]);
        }
    }

    /**
     * KartaView returns a storage path. The picture itself is on the CDN, which
     * wraps the storage URL. The storage host does not answer directly.
     */
    static String kartaviewImageUrl(String storagePath) {
        if (!StringUtils.hasText(storagePath)) {
            return "";
        }
        String path = storagePath.trim();
        Matcher matcher = Pattern.compile(
                "^(storage\\d+)/files/photo/(\\d{4}/\\d{1,2}/\\d{1,2}/(?:lth|proc|th)/[A-Za-z0-9_]+\\.jpe?g)$"
        ).matcher(path);
        if (!matcher.matches()) {
            return "";
        }
        String direct = "https://" + matcher.group(1) + ".openstreetcam.org/files/photo/" + matcher.group(2);
        String token = Base64.getEncoder().encodeToString(direct.getBytes(StandardCharsets.UTF_8)).replace("=", "");
        return "https://cdn.kartaview.org/pr:sharp/" + token;
    }

    /**
     * Street-level photo from Mapilio. No account is required. The points come
     * from the public coverage layer; frames a few metres apart are one drive.
     */
    private void fillFromMapilio(ObjectNode out, double lat, double lng, double radiusM) {
        double dLat = radiusM / 111_320.0;
        double dLng = dLat / Math.max(0.2, Math.cos(Math.toRadians(lat)));
        String url = String.format(Locale.US,
                "https://geo.mapilio.com/geoserver/mapilio/ows?service=WFS&version=1.0.0"
                        + "&request=GetFeature&typeName=mapilio:map_points&outputFormat=application/json"
                        + "&bbox=%.5f,%.5f,%.5f,%.5f,EPSG:4326&maxFeatures=%d",
                lng - dLng, lat - dLat, lng + dLng, lat + dLat, PHOTO_CANDIDATE_MAX);
        JsonNode raw = fetchPhotoJson(url, "mapilio");
        JsonNode features = raw == null ? null : raw.get("features");
        if (features == null || !features.isArray() || features.isEmpty()) {
            return;
        }
        List<JsonNode> rows = new ArrayList<>();
        for (JsonNode feature : features) {
            if (rows.size() >= PHOTO_CANDIDATE_MAX) {
                break;
            }
            rows.add(feature);
        }
        double[][] points = new double[rows.size()][3];
        for (int i = 0; i < rows.size(); i++) {
            JsonNode coords = rows.get(i).path("geometry").path("coordinates");
            if (!coords.isArray() || coords.size() < 2) {
                points[i][2] = Double.NaN;
                continue;
            }
            points[i][1] = coords.get(0).asDouble();
            points[i][0] = coords.get(1).asDouble();
            points[i][2] = haversineMeters(lat, lng, points[i][0], points[i][1]);
        }
        for (int index : coverCircle(points, radiusM, PHOTO_GALLERY_MAX, STREET_FRAME_SPACING_M)) {
            JsonNode props = rows.get(index).path("properties");
            boolean pano = mapilioPano(textOrEmpty(props.get("resolution")), jsonDouble(props.get("fov")));
            String image = mapilioImageUrl(
                    textOrEmpty(props.get("uploaded_hash")),
                    textOrEmpty(props.get("filename")),
                    pano);
            if (!StringUtils.hasText(image)) {
                continue;
            }
            rememberPhoto(
                    out, image, mapilioPageUrl(points[index][0], points[index][1], props.path("id").asText("")),
                    "mapilio", pano, "", true, points[index][0], points[index][1]);
        }
    }

    /** Resized JPEG on the Mapilio CDN. The hash and the file name are checked before use. */
    static String mapilioImageUrl(String hash, String filename, boolean pano) {
        if (!StringUtils.hasText(hash) || !StringUtils.hasText(filename)) {
            return "";
        }
        if (!hash.trim().matches("[0-9a-fA-F]{32,128}")) {
            return "";
        }
        if (!filename.trim().matches("[A-Za-z0-9._-]{1,80}\\.(jpe?g|png|webp)")) {
            return "";
        }
        return "https://cdn.mapilio.com/im/" + hash.trim() + "/" + filename.trim() + "/" + (pano ? "2080" : "1080");
    }

    static String mapilioPageUrl(double lat, double lng, String id) {
        if (!StringUtils.hasText(id) || !id.trim().matches("\\d{1,12}") || !isCoord(lat, lng)) {
            return "";
        }
        return String.format(Locale.US, "https://mapilio.com/app?lat=%.6f&lng=%.6f&zoom=17&pId=%s", lat, lng, id.trim());
    }

    /** A Mapilio sphere is a 360° frame, or a picture twice as wide as it is tall. */
    static boolean mapilioPano(String resolution, double fov) {
        if (fov >= 300) {
            return true;
        }
        if (!StringUtils.hasText(resolution)) {
            return false;
        }
        Matcher matcher = Pattern.compile("^(\\d{3,5})x(\\d{3,5})$").matcher(resolution.trim());
        if (!matcher.matches()) {
            return false;
        }
        return equirectFrame(Double.parseDouble(matcher.group(1)), Double.parseDouble(matcher.group(2)));
    }

    /**
     * Aerial photograph of the point. IGN covers France, Swisstopo Switzerland
     * and PNOA Spain. The picture stays on the place: the search radius widens
     * it only up to a couple of hundred metres. A white tile means no coverage.
     */
    private void fillFromOrtho(ObjectNode out, double lat, double lng, double radiusM) {
        for (String provider : orthoProviders(lat, lng)) {
            String image = orthoImageUrl(provider, lat, lng, radiusM);
            if (!StringUtils.hasText(image) || !orthoImageExists(image)) {
                continue;
            }
            rememberPhoto(out, image, orthoPageUrl(provider, lat, lng), "ortho", false, "", true, lat, lng);
            return;
        }
    }

    /** Surveys that publish an orthophoto for this point, preferred one first. */
    static List<String> orthoProviders(double lat, double lng) {
        if (!isCoord(lat, lng)) {
            return List.of();
        }
        List<String> providers = new ArrayList<>();
        if (inBox(lat, lng, 45.82, 47.81, 5.96, 10.49)) {
            providers.add("swisstopo");
        }
        if (inFrance(lat, lng)) {
            providers.add("ign");
        }
        if (inSpain(lat, lng)) {
            providers.add("pnoa");
        }
        return providers;
    }

    /** GetMap URL for one survey. The box matches the 4:3 frame, in metres. */
    static String orthoImageUrl(String provider, double lat, double lng, double radiusM) {
        String layer = switch (provider == null ? "" : provider) {
            case "ign" -> "https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ORTHOIMAGERY.ORTHOPHOTOS";
            case "swisstopo" -> "https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.swissimage";
            case "pnoa" -> "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage";
            default -> "";
        };
        if (!StringUtils.hasText(layer) || !isCoord(lat, lng)) {
            return "";
        }
        double halfH = orthoHalfMeters(radiusM);
        double halfW = halfH * ORTHO_WIDTH / (double) ORTHO_HEIGHT;
        double dLat = halfH / 111_320.0;
        double dLng = (halfW / 111_320.0) / Math.max(0.2, Math.cos(Math.toRadians(lat)));
        return layer + String.format(Locale.US,
                "&STYLES=&CRS=EPSG:4326&BBOX=%.5f,%.5f,%.5f,%.5f&WIDTH=%d&HEIGHT=%d&FORMAT=image/jpeg",
                lat - dLat, lng - dLng, lat + dLat, lng + dLng, ORTHO_WIDTH, ORTHO_HEIGHT);
    }

    static String orthoPageUrl(String provider, double lat, double lng) {
        if (!isCoord(lat, lng)) {
            return "";
        }
        return switch (provider == null ? "" : provider) {
            case "ign" -> String.format(Locale.US, "https://www.geoportail.gouv.fr/carte?c=%.6f,%.6f&z=18", lng, lat);
            case "swisstopo" -> String.format(Locale.US,
                    "https://map.geo.admin.ch/#/map?lang=fr&z=18&center=%.6f,%.6f&bgLayer=ch.swisstopo.swissimage", lng, lat);
            case "pnoa" -> String.format(Locale.US, "https://www.ign.es/iberpix?center=%.6f,%.6f&zoom=18", lng, lat);
            default -> "";
        };
    }

    /** A JPEG large enough to be a photograph, not the white tile sent outside the survey. */
    static boolean orthoJpeg(byte[] bytes) {
        return bytes != null
                && bytes.length >= ORTHO_MIN_BYTES
                && (bytes[0] & 0xff) == 0xff
                && (bytes[1] & 0xff) == 0xd8
                && (bytes[2] & 0xff) == 0xff;
    }

    static double orthoHalfMeters(double radiusM) {
        double radius = !Double.isFinite(radiusM) || radiusM < 10 ? PHOTO_RADIUS_M : radiusM;
        return Math.max(70, Math.min(220, radius));
    }

    private static boolean inFrance(double lat, double lng) {
        return inBox(lat, lng, 41.30, 51.10, -5.20, 9.70)
                || inBox(lat, lng, 15.80, 16.60, -61.90, -61.00)
                || inBox(lat, lng, 14.30, 14.90, -61.30, -60.80)
                || inBox(lat, lng, -21.40, -20.80, 55.20, 55.90)
                || inBox(lat, lng, 2.10, 5.80, -54.60, -51.60)
                || inBox(lat, lng, -13.05, -12.60, 45.00, 45.30)
                || inBox(lat, lng, 46.70, 47.15, -56.50, -56.10);
    }

    private static boolean inSpain(double lat, double lng) {
        return inBox(lat, lng, 35.90, 43.85, -9.40, 4.40)
                || inBox(lat, lng, 27.60, 29.50, -18.20, -13.30);
    }

    private static boolean inBox(double lat, double lng, double south, double north, double west, double east) {
        return lat >= south && lat <= north && lng >= west && lng <= east;
    }

    /** Reads only the start of the JPEG. A short file is the empty tile and is refused. */
    private boolean orthoImageExists(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) URI.create(url).toURL().openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept", "image/jpeg");
            if (conn.getResponseCode() != 200) {
                return false;
            }
            try (InputStream input = conn.getInputStream()) {
                return orthoJpeg(input.readNBytes(ORTHO_MIN_BYTES));
            }
        } catch (IOException | IllegalArgumentException e) {
            log.warn("Orthophoto unavailable");
            return false;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    /** West, south, east, north in EPSG:3857 metres, the box Camptocamp expects. */
    static String webMercatorBbox(double lat, double lng, double radiusM) {
        double pad = radiusM / Math.max(0.2, Math.cos(Math.toRadians(lat)));
        double x = lng / 180.0 * WEB_MERCATOR_M;
        double y = Math.log(Math.tan(Math.PI / 4.0 + Math.toRadians(lat) / 2.0)) / Math.PI * WEB_MERCATOR_M;
        return String.format(Locale.US, "%.1f,%.1f,%.1f,%.1f", x - pad, y - pad, x + pad, y + pad);
    }

    static double[] mercatorToLatLng(double x, double y) {
        double lng = x / WEB_MERCATOR_M * 180.0;
        double lat = Math.toDegrees(Math.atan(Math.sinh(y * Math.PI / WEB_MERCATOR_M)));
        return new double[] { lat, lng };
    }

    /**
     * Creative Commons photo indexed by Openverse, matched on the place name.
     * One request covers the French and English names. Dead-link checks stay off:
     * Openverse probes each file before answering and that holds the button.
     * A title that does not contain the place name is ignored.
     */
    private void fillFromOpenverse(ObjectNode out, String label, String english) {
        List<String> names = new ArrayList<>();
        addSearchName(names, label);
        addSearchName(names, english);
        if (names.isEmpty()) {
            return;
        }
        String query = String.join(" OR ", names);
        String url = "https://api.openverse.org/v1/images/?page_size=12&q=" + urlEncode(query);
        JsonNode raw = fetchPhotoJson(url, "openverse " + label);
        JsonNode results = raw == null ? null : raw.get("results");
        if (results == null || !results.isArray()) {
            return;
        }
        List<String> wanted = new ArrayList<>();
        for (String name : names) {
            wanted.add(fold(name));
        }
        int added = 0;
        for (JsonNode row : results) {
            String title = fold(textOrEmpty(row.get("title")));
            boolean matches = false;
            for (String name : wanted) {
                if (title.contains(name)) {
                    matches = true;
                    break;
                }
            }
            if (!matches) {
                continue;
            }
            String image = openverseImage(textOrEmpty(row.get("url")));
            if (!StringUtils.hasText(image)) {
                continue;
            }
            String page = textOrEmpty(row.get("foreign_landing_url"));
            int before = out.withArray("photos").size();
            rememberPhoto(out, image, page, "openverse");
            if (out.withArray("photos").size() > before) {
                added++;
            }
            if (added >= 6) {
                break;
            }
        }
    }

    /** The place after a leading road word, and the shortest “du / de la” tail that still names it. */
    static String corePlaceName(String name) {
        if (!StringUtils.hasText(name)) {
            return "";
        }
        String[] words = name.trim().split("\\s+");
        List<String> kept = new ArrayList<>();
        for (String word : words) {
            String token = fold(word);
            if (kept.isEmpty() && (token.isEmpty() || NAME_STOPWORDS.contains(token) || WAY_WORDS.contains(token))) {
                continue;
            }
            kept.add(word);
        }
        if (kept.isEmpty()) {
            return name.trim();
        }
        int bestFrom = 0;
        String bestFolded = fold(String.join(" ", kept));
        for (int i = 0; i < kept.size(); i++) {
            String token = fold(kept.get(i));
            if (!token.equals("de") && !token.equals("du") && !token.equals("des") && !token.equals("of") && !token.equals("d")) {
                continue;
            }
            int from = i + 1;
            if (token.equals("de") && from < kept.size()) {
                String next = fold(kept.get(from));
                if (next.equals("la") || next.equals("le") || next.equals("les") || next.equals("l")) {
                    from++;
                }
            }
            if (from >= kept.size()) {
                continue;
            }
            String tail = fold(String.join(" ", kept.subList(from, kept.size())));
            if (tail.length() >= 6 && tail.length() < bestFolded.length()) {
                bestFrom = from;
                bestFolded = tail;
            }
        }
        return String.join(" ", kept.subList(bestFrom, kept.size())).trim();
    }

    /** Query Openverse with the place, not the road designation in front of it. */
    private static void addSearchName(List<String> names, String raw) {
        String core = corePlaceName(raw);
        if (fold(core).length() < 4) {
            return;
        }
        for (String existing : names) {
            if (fold(existing).equals(fold(core))) {
                return;
            }
        }
        names.add(core);
    }

    /** Short generic names stay out of the automatic search. The button can still ask. */
    private static boolean specificPlaceName(String name) {
        return fold(name).length() >= 8 || fold(corePlaceName(name)).length() >= 8;
    }

    /**
     * Best Unsplash photo for the place name. The image stays on images.unsplash.com,
     * which is how Unsplash requires photos to be shown.
     */
    private void fillFromUnsplash(ObjectNode out, String label, String english) {
        if (!StringUtils.hasText(unsplashAccessKey)) {
            return;
        }
        if (searchUnsplash(out, label)) {
            return;
        }
        if (StringUtils.hasText(english) && !fold(english).equals(fold(label))) {
            searchUnsplash(out, english);
        }
    }

    private boolean searchUnsplash(ObjectNode out, String name) {
        if (fold(name).length() < 4) {
            return false;
        }
        String url = "https://api.unsplash.com/search/photos?per_page=6&content_filter=high&query=" + urlEncode(name);
        JsonNode raw = fetchUnsplash(url, name);
        JsonNode results = raw == null ? null : raw.get("results");
        if (results == null || !results.isArray() || results.isEmpty()) {
            return false;
        }
        int added = 0;
        for (JsonNode row : results) {
            if (applyUnsplashPhoto(out, row)) {
                added++;
            }
            if (added >= 6) {
                break;
            }
        }
        return added > 0;
    }

    private boolean applyUnsplashPhoto(ObjectNode out, JsonNode photo) {
        if (photo == null || !photo.isObject()) {
            return false;
        }
        String image = unsplashImage(textOrEmpty(photo.path("urls").path("regular")));
        if (!StringUtils.hasText(image)) {
            image = unsplashImage(textOrEmpty(photo.path("urls").path("small")));
        }
        if (!StringUtils.hasText(image)) {
            return false;
        }
        String page = textOrEmpty(photo.path("links").path("html"));
        if (page.startsWith("https://unsplash.com/") && !page.contains("utm_source=")) {
            page = page + (page.contains("?") ? "&" : "?") + "utm_source=pattool&utm_medium=referral";
        }
        int before = out.withArray("photos").size();
        rememberPhoto(out, image, page, "unsplash");
        if (out.withArray("photos").size() == before) {
            return false;
        }
        String download = textOrEmpty(photo.path("links").path("download_location"));
        if (download.startsWith("https://api.unsplash.com/photos/")) {
            fetchUnsplash(download, "download");
        }
        return true;
    }

    private static String unsplashImage(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return "";
        }
        try {
            String host = URI.create(url).getHost();
            if (host != null && "images.unsplash.com".equals(host.toLowerCase(Locale.ROOT))) {
                return url;
            }
        } catch (IllegalArgumentException e) {
            return "";
        }
        return "";
    }

    private JsonNode fetchUnsplash(String url, String label) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            headers.set(HttpHeaders.AUTHORIZATION, "Client-ID " + unsplashAccessKey);
            ResponseEntity<String> response = photoRestTemplate.exchange(
                    URI.create(url),
                    HttpMethod.GET,
                    new HttpEntity<>(headers),
                    String.class
            );
            String body = response.getBody();
            if (!StringUtils.hasText(body)) {
                return objectMapper.nullNode();
            }
            return objectMapper.readTree(body);
        } catch (RestClientException e) {
            log.warn("Unsplash unavailable for {}", label);
            return objectMapper.nullNode();
        } catch (Exception e) {
            log.warn("Unsplash parse failed for {}", label);
            return objectMapper.nullNode();
        }
    }

    private static String openverseImage(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://") || url.contains("@")) {
            return "";
        }
        try {
            String host = URI.create(url).getHost();
            if (!StringUtils.hasText(host)) {
                return "";
            }
            host = host.toLowerCase(Locale.ROOT);
            if ("localhost".equals(host) || host.endsWith(".local") || host.chars().allMatch(ch -> Character.isDigit(ch) || ch == '.')) {
                return "";
            }
            return url;
        } catch (IllegalArgumentException e) {
            return "";
        }
    }

    /**
     * Public Flickr photo whose title matches the place name, within the search radius.
     * A geotagged photo with an unrelated title is ignored.
     */
    private void fillFromFlickr(ObjectNode out, String label, String english, double lat, double lng, double radiusM) {
        if (!StringUtils.hasText(flickrApiKey)) {
            return;
        }
        if (searchFlickr(out, label, lat, lng, radiusM)) {
            return;
        }
        if (StringUtils.hasText(english) && !fold(english).equals(fold(label))) {
            searchFlickr(out, english, lat, lng, radiusM);
        }
    }

    private boolean searchFlickr(ObjectNode out, String name, double lat, double lng, double radiusM) {
        if (!StringUtils.hasText(name)) {
            return false;
        }
        String url = "https://www.flickr.com/services/rest/?method=flickr.photos.search"
                + "&api_key=" + urlEncode(flickrApiKey)
                + "&format=json&nojsoncallback=1"
                + "&content_type=1&media=photos&safe_search=1&privacy_filter=1"
                + "&sort=relevance&per_page=8"
                + "&lat=" + String.format(Locale.US, "%.6f", lat)
                + "&lon=" + String.format(Locale.US, "%.6f", lng)
                + "&radius=" + String.format(Locale.US, "%.3f", radiusM / 1000.0) + "&radius_units=km"
                + "&text=" + urlEncode(name)
                + "&extras=url_l,url_c,url_z";
        JsonNode raw = fetchFlickr(url, name);
        JsonNode photos = raw == null ? null : raw.path("photos").path("photo");
        if (photos == null || !photos.isArray()) {
            return false;
        }
        String wanted = fold(name);
        for (JsonNode photo : photos) {
            String title = textOrEmpty(photo.get("title"));
            String folded = fold(title);
            boolean named = samePlace(name, title, 0) || (wanted.length() >= 4 && folded.contains(wanted));
            if (!named) {
                continue;
            }
            if (applyFlickrPhoto(out, photo)) {
                return true;
            }
        }
        return false;
    }

    /** OSM tag {@code flickr} is a photo page. The image itself comes from the API. */
    private boolean applyFlickrTag(ObjectNode out, String tag) {
        if (!StringUtils.hasText(flickrApiKey) || !StringUtils.hasText(tag)) {
            return false;
        }
        Matcher matcher = Pattern.compile("flickr\\.com/photos/[^/\\s]+/(\\d{5,20})").matcher(tag);
        if (!matcher.find()) {
            return false;
        }
        String photoId = matcher.group(1);
        String url = "https://www.flickr.com/services/rest/?method=flickr.photos.getSizes"
                + "&api_key=" + urlEncode(flickrApiKey)
                + "&format=json&nojsoncallback=1"
                + "&photo_id=" + photoId;
        JsonNode raw = fetchFlickr(url, photoId);
        JsonNode sizes = raw == null ? null : raw.path("sizes").path("size");
        if (sizes == null || !sizes.isArray()) {
            return false;
        }
        String image = "";
        String page = "";
        for (String wanted : List.of("Large 1024", "Large", "Medium 800", "Medium")) {
            for (JsonNode size : sizes) {
                if (!wanted.equals(textOrEmpty(size.get("label"))) || !flickrImageHost(textOrEmpty(size.get("source")))) {
                    continue;
                }
                image = textOrEmpty(size.get("source"));
                String candidate = textOrEmpty(size.get("url"));
                if (candidate.startsWith("https://www.flickr.com/photos/")) {
                    page = candidate;
                }
                break;
            }
            if (StringUtils.hasText(image)) {
                break;
            }
        }
        if (!StringUtils.hasText(image)) {
            return false;
        }
        out.put("imageUrl", image);
        out.put("pageUrl", StringUtils.hasText(page) ? page : "https://www.flickr.com/photos/" + photoId);
        out.put("source", "flickr");
        return true;
    }

    private boolean applyFlickrPhoto(ObjectNode out, JsonNode photo) {
        if (photo == null || !photo.isObject()) {
            return false;
        }
        String id = textOrEmpty(photo.get("id"));
        String owner = textOrEmpty(photo.get("owner"));
        if (!id.matches("\\d{5,20}") || !owner.matches("[A-Za-z0-9@]+")) {
            return false;
        }
        String image = firstText(
                flickrImage(textOrEmpty(photo.get("url_l"))),
                flickrImage(textOrEmpty(photo.get("url_c"))),
                flickrImage(textOrEmpty(photo.get("url_z"))));
        if (!StringUtils.hasText(image)) {
            String server = textOrEmpty(photo.get("server"));
            String secret = textOrEmpty(photo.get("secret"));
            if (server.matches("\\d{1,12}") && secret.matches("[A-Za-z0-9]+")) {
                image = flickrImage("https://live.staticflickr.com/" + server + "/" + id + "_" + secret + "_b.jpg");
            }
        }
        if (!StringUtils.hasText(image)) {
            return false;
        }
        out.put("imageUrl", image);
        out.put("pageUrl", "https://www.flickr.com/photos/" + owner + "/" + id);
        out.put("source", "flickr");
        return true;
    }

    private static String flickrImage(String url) {
        return flickrImageHost(url) ? url : "";
    }

    private static boolean flickrImageHost(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return false;
        }
        try {
            String host = URI.create(url).getHost();
            if (!StringUtils.hasText(host)) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            return "staticflickr.com".equals(host) || host.endsWith(".staticflickr.com");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private JsonNode fetchFlickr(String url, String label) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            ResponseEntity<String> response = photoRestTemplate.exchange(
                    URI.create(url),
                    HttpMethod.GET,
                    new HttpEntity<>(headers),
                    String.class
            );
            String body = response.getBody();
            if (!StringUtils.hasText(body)) {
                return objectMapper.nullNode();
            }
            JsonNode tree = objectMapper.readTree(body);
            if (!"ok".equals(textOrEmpty(tree.get("stat")))) {
                return objectMapper.nullNode();
            }
            return tree;
        } catch (RestClientException e) {
            log.warn("Flickr unavailable for {}", label);
            return objectMapper.nullNode();
        } catch (Exception e) {
            log.warn("Flickr parse failed for {}", label);
            return objectMapper.nullNode();
        }
    }

    /**
     * Street-level photo within the search radius. Mapillary rejects a
     * radius above 50 m, so the search is a bounding box. One kilometre stays
     * under the 0.01 square-degree box limit. The place name only chooses the point.
     */
    private void fillFromMapillary(ObjectNode out, double lat, double lng, double radiusM) {
        if (!StringUtils.hasText(mapillaryToken)) {
            return;
        }
        double dLat = radiusM / 111_320.0;
        double dLng = dLat / Math.max(0.2, Math.cos(Math.toRadians(lat)));
        String url = String.format(Locale.US,
                "https://graph.mapillary.com/images?fields=id,thumb_1024_url,thumb_2048_url,is_pano,computed_geometry"
                        + "&bbox=%.6f,%.6f,%.6f,%.6f&limit=200",
                lng - dLng, lat - dLat, lng + dLng, lat + dLat);
        List<JsonNode> rows = new ArrayList<>();
        for (int page = 0; page < 2 && rows.size() < PHOTO_CANDIDATE_MAX; page++) {
            JsonNode raw = fetchMapillary(url, "bbox");
            JsonNode data = raw == null ? null : raw.get("data");
            if (data == null || !data.isArray() || data.isEmpty()) {
                break;
            }
            data.forEach(rows::add);
            String next = mapillaryNextPage(raw);
            if (!StringUtils.hasText(next) || data.size() < 200) {
                break;
            }
            url = next;
        }
        if (rows.isEmpty()) {
            return;
        }
        double[][] points = new double[rows.size()][3];
        for (int i = 0; i < rows.size(); i++) {
            JsonNode coords = rows.get(i).path("computed_geometry").path("coordinates");
            if (!coords.isArray() || coords.size() < 2) {
                points[i][0] = lat;
                points[i][1] = lng;
                points[i][2] = 0;
                continue;
            }
            points[i][1] = coords.get(0).asDouble();
            points[i][0] = coords.get(1).asDouble();
            points[i][2] = haversineMeters(lat, lng, points[i][0], points[i][1]);
        }
        for (int index : coverCircle(points, radiusM, PHOTO_GALLERY_MAX, STREET_FRAME_SPACING_M)) {
            applyMapillaryImage(out, rows.get(index));
        }
    }

    /** Next Mapillary page, and only that. A foreign host is refused. */
    static String mapillaryNextPage(JsonNode raw) {
        if (raw == null) {
            return "";
        }
        return httpsOnHost(textOrEmpty(raw.path("paging").path("next")), "graph.mapillary.com", "/images");
    }

    private static String httpsOnHost(String url, String host, String pathPrefix) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return "";
        }
        try {
            URI uri = URI.create(url.trim());
            String seenHost = uri.getHost();
            String path = uri.getRawPath();
            if (!StringUtils.hasText(seenHost) || path == null || !path.startsWith(pathPrefix)) {
                return "";
            }
            if (!host.equals(seenHost.toLowerCase(Locale.ROOT))) {
                return "";
            }
            return url.trim();
        } catch (IllegalArgumentException e) {
            return "";
        }
    }

    /** OSM tag {@code mapillary} stores the image id linked to that place. */
    private boolean applyMapillaryId(ObjectNode out, String imageId) {
        if (!StringUtils.hasText(mapillaryToken) || imageId == null || !imageId.trim().matches("\\d{5,30}")) {
            return false;
        }
        String url = "https://graph.mapillary.com/" + imageId.trim() + "?fields=id,thumb_1024_url,thumb_2048_url,is_pano";
        JsonNode image = fetchMapillary(url, imageId.trim());
        if (image == null || !image.isObject() || image.has("error")) {
            return false;
        }
        applyMapillaryImage(out, image);
        return StringUtils.hasText(out.path("imageUrl").asText());
    }

    private void applyMapillaryImage(ObjectNode out, JsonNode image) {
        if (image == null || !image.isObject()) {
            return;
        }
        String id = textOrEmpty(image.get("id"));
        boolean pano = image.path("is_pano").asBoolean(false);
        String thumb = textOrEmpty(image.get("thumb_1024_url"));
        if (pano) {
            String large = textOrEmpty(image.get("thumb_2048_url"));
            if (large.startsWith("https://")) {
                thumb = large;
            }
        }
        if (!id.matches("\\d{5,30}") || !thumb.startsWith("https://")) {
            return;
        }
        JsonNode coords = image.path("computed_geometry").path("coordinates");
        double photoLat = Double.NaN;
        double photoLng = Double.NaN;
        if (coords.isArray() && coords.size() >= 2) {
            photoLng = coords.get(0).asDouble(Double.NaN);
            photoLat = coords.get(1).asDouble(Double.NaN);
        }
        rememberPhoto(
                out, thumb, "https://www.mapillary.com/app/?focus=photo&pKey=" + id,
                "mapillary", pano, "", false, photoLat, photoLng);
    }

    /**
     * Same-origin bytes for a Mapillary or Panoramax picture. The browser cannot
     * read the CDN image into a canvas, so the 360° viewer asks the API for it.
     */
    public ResponseEntity<byte[]> fetchPublicImage(String url) {
        if (!proxiedPanoHost(url)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "image_host");
        }
        String current = url.trim();
        String reason = "unreachable";
        try {
            for (int hop = 0; hop < 4; hop++) {
                HttpURLConnection conn = (HttpURLConnection) URI.create(current).toURL().openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("User-Agent", USER_AGENT);
                conn.setRequestProperty("Accept", "image/*,*/*");
                int status = conn.getResponseCode();
                if (status >= 300 && status < 400) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (!StringUtils.hasText(location)) {
                        reason = "redirect";
                        break;
                    }
                    current = URI.create(current).resolve(location).toString();
                    // Panoramax answers on its API host, then redirects the JPEG to object storage.
                    if (!current.startsWith("https://") || !SsrfGuard.isPublicHttpUrl(current)) {
                        reason = "redirect_blocked";
                        break;
                    }
                    continue;
                }
                if (status != 200) {
                    conn.disconnect();
                    reason = "status " + status;
                    break;
                }
                String contentType = conn.getContentType() == null ? "" : conn.getContentType();
                int semicolon = contentType.indexOf(';');
                if (semicolon >= 0) {
                    contentType = contentType.substring(0, semicolon).trim();
                }
                byte[] bytes;
                try (InputStream input = conn.getInputStream()) {
                    bytes = input.readNBytes(PANO_IMAGE_MAX_BYTES + 1);
                } finally {
                    conn.disconnect();
                }
                String sniffed = imageMediaType(bytes);
                if (bytes.length < 32 || bytes.length > PANO_IMAGE_MAX_BYTES
                        || (sniffed == null && !contentType.startsWith("image/"))) {
                    reason = "type " + contentType + " bytes " + bytes.length;
                    break;
                }
                String usable = contentType.startsWith("image/") ? contentType : sniffed;
                MediaType type = MediaType.IMAGE_JPEG;
                try {
                    type = MediaType.parseMediaType(usable);
                } catch (Exception ignored) {
                    type = MediaType.IMAGE_JPEG;
                }
                return ResponseEntity.ok()
                        .contentType(type)
                        .cacheControl(CacheControl.maxAge(Duration.ofHours(1)))
                        .body(bytes);
            }
        } catch (IOException | IllegalArgumentException e) {
            reason = "io";
        }
        log.warn("photo download failed ({})", reason);
        throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "image_download");
    }

    /** JPEG, PNG or WebP when the storage host does not send an image content type. */
    private static String imageMediaType(byte[] bytes) {
        if (bytes.length >= 3
                && (bytes[0] & 0xff) == 0xff
                && (bytes[1] & 0xff) == 0xd8
                && (bytes[2] & 0xff) == 0xff) {
            return "image/jpeg";
        }
        if (bytes.length >= 8
                && (bytes[0] & 0xff) == 0x89
                && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') {
            return "image/png";
        }
        if (bytes.length >= 12
                && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') {
            return "image/webp";
        }
        return null;
    }

    private static boolean proxiedPanoHost(String url) {
        return mapillaryThumbHost(url) || panoramaxImageHost(url) || depthImageHost(url);
    }

    /**
     * Hosts already used for place photos. The relief view has to read pixels,
     * and several of these CDNs omit CORS. Redirects are still checked by {@link SsrfGuard}.
     */
    private static boolean depthImageHost(String url) {
        String host = httpsHost(url);
        if (host == null) {
            return false;
        }
        return hostEnds(host, "wikimedia.org")
                || hostEnds(host, "wikipedia.org")
                || hostEnds(host, "unsplash.com")
                || hostEnds(host, "inaturalist.org")
                || (host.contains("inaturalist") && hostEnds(host, "amazonaws.com"))
                || hostEnds(host, "camptocamp.org")
                || hostEnds(host, "googleusercontent.com")
                || "places.googleapis.com".equals(host)
                || "maps.googleapis.com".equals(host)
                || hostEnds(host, "kartaview.org")
                || hostEnds(host, "openstreetcam.org")
                || hostEnds(host, "staticflickr.com")
                || hostEnds(host, "flickr.com")
                || hostEnds(host, "mapilio.com")
                || "data.geopf.fr".equals(host)
                || "wms.geo.admin.ch".equals(host)
                || "www.ign.es".equals(host);
    }

    private static String httpsHost(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return null;
        }
        try {
            String host = URI.create(url.trim()).getHost();
            if (!StringUtils.hasText(host)) {
                return null;
            }
            return host.toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static boolean hostEnds(String host, String domain) {
        return host.equals(domain) || host.endsWith("." + domain);
    }

    private static boolean mapillaryThumbHost(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return false;
        }
        try {
            String host = URI.create(url.trim()).getHost();
            if (!StringUtils.hasText(host)) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            return "mapillary.com".equals(host) || host.endsWith(".mapillary.com") || host.endsWith(".fbcdn.net");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private JsonNode fetchMapillary(String url, String label) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
            headers.set(HttpHeaders.AUTHORIZATION, "OAuth " + mapillaryToken);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            ResponseEntity<String> response = photoRestTemplate.exchange(
                    URI.create(url),
                    HttpMethod.GET,
                    new HttpEntity<>(headers),
                    String.class
            );
            String body = response.getBody();
            if (!StringUtils.hasText(body)) {
                return objectMapper.nullNode();
            }
            return objectMapper.readTree(body);
        } catch (RestClientException e) {
            log.warn("Mapillary unavailable for {}: {}", label, e.getMessage());
            return objectMapper.nullNode();
        } catch (Exception e) {
            log.warn("Mapillary parse failed for {}: {}", label, e.getMessage());
            return objectMapper.nullNode();
        }
    }

    private boolean applyCommonsTag(ObjectNode out, String tag, String label, String english) {
        if (!StringUtils.hasText(tag)) {
            return false;
        }
        String value = tag.trim();
        if (value.regionMatches(true, 0, "category:", 0, 9)) {
            return applyCommonsCategory(out, value, label, english);
        }
        String filename = value;
        int file = value.toLowerCase(Locale.ROOT).indexOf("file:");
        if (file >= 0) {
            filename = value.substring(file + 5).trim();
        }
        applyCommonsFile(out, "File:" + filename);
        return StringUtils.hasText(out.path("imageUrl").asText());
    }

    private boolean applyCommonsCategory(ObjectNode out, String category, String label, String english) {
        String title = category.regionMatches(true, 0, "category:", 0, 9) ? category : "Category:" + category;
        String url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=categorymembers"
                + "&cmtype=file&cmlimit=12&cmtitle=" + urlEncode(title.replace(' ', '_'));
        JsonNode raw = fetchPhotoJson(url, "commons cat " + title);
        JsonNode members = raw == null ? null : raw.path("query").path("categorymembers");
        if (members == null || !members.isArray()) {
            return false;
        }
        List<String> named = new ArrayList<>();
        List<String> other = new ArrayList<>();
        for (JsonNode member : members) {
            String file = textOrEmpty(member.get("title"));
            if (!file.toLowerCase(Locale.ROOT).startsWith("file:") || !COMMONS_IMAGE.matcher(file).find()) {
                continue;
            }
            if (samePlace(label, file, 0) || samePlace(english, file, 0)) {
                named.add(file);
            } else {
                other.add(file);
            }
        }
        List<String> chosen = new ArrayList<>(named);
        chosen.addAll(other);
        if (chosen.isEmpty()) {
            return false;
        }
        int added = 0;
        for (String file : chosen) {
            int before = out.withArray("photos").size();
            applyCommonsFile(out, file);
            if (out.withArray("photos").size() > before) {
                added++;
            }
            if (added >= 6) {
                break;
            }
        }
        return added > 0;
    }

    private void applyCommonsFile(ObjectNode out, String fileTitle) {
        applyCommonsFile(out, fileTitle, false);
    }

    private void applyCommonsFile(ObjectNode out, String fileTitle, boolean nearby) {
        applyCommonsFile(out, fileTitle, nearby, "commons");
    }

    private void applyCommonsFile(ObjectNode out, String fileTitle, boolean nearby, String source) {
        applyCommonsFile(out, fileTitle, nearby, source, Double.NaN, Double.NaN);
    }

    private void applyCommonsFile(
            ObjectNode out, String fileTitle, boolean nearby, String source, double photoLat, double photoLng) {
        String filename = fileTitle;
        if (filename.regionMatches(true, 0, "file:", 0, 5)) {
            filename = filename.substring(5).trim();
        }
        String image = commonsThumbnailUrl(filename, 960);
        String page = commonsFilePageUrl(filename);
        String caption = "panoramio".equals(source)
                ? panoramioCaption(fileTitle)
                : (nearby ? commonsCaption(fileTitle) : "");
        rememberPhoto(out, image, page, source, false, caption, nearby || "panoramio".equals(source), photoLat, photoLng);
    }

    static String commonsCaption(String fileTitle) {
        String name = fileTitle == null ? "" : fileTitle.trim();
        if (name.regionMatches(true, 0, "file:", 0, 5)) {
            name = name.substring(5).trim();
        }
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            name = name.substring(0, dot);
        }
        return name.replace('_', ' ').replaceAll("\\s+", " ").trim();
    }

    private void fillFromWikidata(ObjectNode out, String qid, String lang, String label, String only) {
        String url = "https://www.wikidata.org/w/api.php?action=wbgetentities&format=json"
                + "&props=claims|labels|sitelinks&ids=" + qid
                + "&languages=" + lang + "|en|fr"
                + "&sitefilter=" + lang + "wiki|enwiki|frwiki";
        JsonNode raw = fetchJson(url, qid, lang);
        JsonNode entity = raw == null ? null : raw.path("entities").path(qid);
        if (entity == null || !entity.isObject() || entity.has("missing")) {
            return;
        }
        String titled = firstText(
                textOrEmpty(entity.path("labels").path(lang).path("value")),
                textOrEmpty(entity.path("labels").path("en").path("value")),
                textOrEmpty(entity.path("labels").path("fr").path("value")),
                label
        );
        if (StringUtils.hasText(titled)) {
            out.put("title", titled);
        }
        if (allows(only, "wikidata")) {
            for (String filename : claimFilenames(entity.path("claims").path("P18"), 6)) {
                rememberPhoto(out, commonsThumbnailUrl(filename, 960), commonsFilePageUrl(filename), "wikidata");
            }
            if (StringUtils.hasText(out.path("imageUrl").asText())) {
                return;
            }
        }
        if (!allows(only, "wikipedia")) {
            return;
        }
        String article = firstText(
                textOrEmpty(entity.path("sitelinks").path(lang + "wiki").path("title")),
                textOrEmpty(entity.path("sitelinks").path("enwiki").path("title")),
                textOrEmpty(entity.path("sitelinks").path("frwiki").path("title"))
        );
        if (!StringUtils.hasText(article)) {
            return;
        }
        String articleLang = entity.path("sitelinks").path(lang + "wiki").path("title").isTextual()
                ? lang
                : entity.path("sitelinks").path("enwiki").path("title").isTextual() ? "en" : "fr";
        applyArticleImage(out, fetchOne(article.replace(' ', '_'), articleLang), titled);
    }

    private void fillFromMatchingArticle(ObjectNode out, String label, String lang) {
        if (!StringUtils.hasText(label) || !SAFE_TITLE.matcher(label).matches()) {
            return;
        }
        JsonNode summary = fetchOne(label, lang);
        if (!titleMatches(label, textOrEmpty(summary == null ? null : summary.get("title")))) {
            return;
        }
        applyArticleImage(out, summary, label);
    }

    private void applyArticleImage(ObjectNode out, JsonNode summary, String fallbackTitle) {
        if (!isUsable(summary)) {
            return;
        }
        String image = safeImageUrl(firstText(
                textOrEmpty(summary.path("originalimage").path("source")),
                textOrEmpty(summary.path("thumbnail").path("source"))
        ));
        if (!StringUtils.hasText(image)) {
            return;
        }
        String page = safePageUrl(textOrEmpty(summary.path("content_urls").path("desktop").path("page")));
        String title = firstText(textOrEmpty(summary.get("title")), fallbackTitle);
        if (StringUtils.hasText(title)) {
            out.put("title", title);
        }
        out.put("imageUrl", image);
        out.put("source", "wikipedia");
        if (StringUtils.hasText(page)) {
            out.put("pageUrl", page);
        }
    }

    private static List<String> claimFilenames(JsonNode claims, int limit) {
        List<String> preferred = new ArrayList<>();
        List<String> normal = new ArrayList<>();
        if (claims != null && claims.isArray()) {
            for (JsonNode claim : claims) {
                if (claim == null || !claim.isObject()) {
                    continue;
                }
                if ("deprecated".equals(textOrEmpty(claim.get("rank")))) {
                    continue;
                }
                JsonNode value = claim.path("mainsnak").path("datavalue").path("value");
                if (!value.isTextual() || !StringUtils.hasText(value.asText())) {
                    continue;
                }
                String filename = value.asText().trim();
                if ("preferred".equals(textOrEmpty(claim.get("rank")))) {
                    preferred.add(filename);
                } else {
                    normal.add(filename);
                }
            }
        }
        List<String> all = new ArrayList<>(preferred);
        all.addAll(normal);
        return all.size() > limit ? all.subList(0, limit) : all;
    }

    static String normalizeWikidataId(String raw) {
        if (!StringUtils.hasText(raw)) {
            return "";
        }
        Matcher matcher = WIKIDATA_ID.matcher(raw.toUpperCase(Locale.ROOT));
        return matcher.find() ? matcher.group() : "";
    }

    static String commonsThumbnailUrl(String filename, int width) {
        String encoded = encodeCommonsFile(filename);
        if (!StringUtils.hasText(encoded)) {
            return "";
        }
        int px = Math.max(120, Math.min(1280, width));
        return "https://commons.wikimedia.org/wiki/Special:FilePath/" + encoded + "?width=" + px;
    }

    static String commonsFilePageUrl(String filename) {
        String encoded = encodeCommonsFile(filename);
        if (!StringUtils.hasText(encoded)) {
            return "";
        }
        return "https://commons.wikimedia.org/wiki/File:" + encoded;
    }

    private static boolean isCoord(Double lat, Double lng) {
        return lat != null && lng != null
                && lat >= -90 && lat <= 90
                && lng >= -180 && lng <= 180
                && !(lat == 0 && lng == 0);
    }

    private static double distanceMeters(double lat, double lng, JsonNode hit) {
        double hitLat = hit.path("lat").asDouble(Double.NaN);
        double hitLng = hit.path("lon").asDouble(Double.NaN);
        if (!Double.isFinite(hitLat)) {
            try {
                hitLat = Double.parseDouble(textOrEmpty(hit.get("lat")));
                hitLng = Double.parseDouble(textOrEmpty(hit.get("lon")));
            } catch (NumberFormatException e) {
                return Double.MAX_VALUE;
            }
        }
        if (!Double.isFinite(hitLat) || !Double.isFinite(hitLng)) {
            return Double.MAX_VALUE;
        }
        return haversineMeters(lat, lng, hitLat, hitLng);
    }

    private static boolean skipOsmClass(String category, double meters, boolean exactName) {
        String kind = category == null ? "" : category.toLowerCase(Locale.ROOT);
        if (kind.equals("highway") || kind.equals("railway") || kind.equals("waterway") || kind.equals("boundary")) {
            return !(exactName && meters < 40);
        }
        return kind.equals("place") && !(exactName && meters < 40);
    }

    private static String osmImageUrl(String raw) {
        if (!StringUtils.hasText(raw) || !raw.startsWith("https://") || !COMMONS_IMAGE.matcher(raw).find()) {
            return "";
        }
        String known = safeImageUrl(raw);
        if (StringUtils.hasText(known)) {
            return known;
        }
        try {
            String host = URI.create(raw).getHost();
            return StringUtils.hasText(host) ? raw : "";
        } catch (IllegalArgumentException e) {
            return "";
        }
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static List<String> distinctiveTokens(String place) {
        List<String> tokens = new ArrayList<>();
        for (String token : fold(place).split(" ")) {
            if (token.length() >= 3 && !NAME_STOPWORDS.contains(token)) {
                tokens.add(token);
            }
        }
        return tokens;
    }

    /** A photograph, not a locator map, a coat of arms or a diagram. */
    static boolean scenicCommonsFile(String title) {
        String folded = fold(title);
        if (!folded.endsWith(" jpg") && !folded.endsWith(" jpeg") && !folded.endsWith(" png")
                && !folded.endsWith(" webp") && !folded.endsWith(" gif")) {
            return false;
        }
        return !folded.contains("locator")
                && !folded.contains("location map")
                && !folded.contains("carte de")
                && !folded.contains("plan de")
                && !folded.contains("blason")
                && !folded.contains("coat of arms")
                && !folded.contains("drapeau")
                && !folded.contains("flag of")
                && !folded.contains("logo")
                && !folded.contains("diagram");
    }

    static boolean samePlace(String place, String candidate, double meters) {
        if (!StringUtils.hasText(place) || !StringUtils.hasText(candidate)) {
            return false;
        }
        if (fold(place).equals(fold(candidate))) {
            return true;
        }
        List<String> tokens = distinctiveTokens(place);
        if (tokens.isEmpty()) {
            return false;
        }
        List<String> candidateTokens = distinctiveTokens(candidate);
        int hits = 0;
        String longHit = "";
        for (String token : tokens) {
            if (!candidateTokens.contains(token)) {
                continue;
            }
            hits++;
            if (token.length() >= 5) {
                longHit = token;
            }
        }
        if (hits == 0) {
            return false;
        }
        if (hits == tokens.size() || (tokens.size() >= 2 && hits >= 2)) {
            return true;
        }
        if (!StringUtils.hasText(longHit) || meters > 80) {
            return false;
        }
        for (String extra : candidateTokens) {
            if (!tokens.contains(extra)) {
                return false;
            }
        }
        return true;
    }

    static double haversineMeters(double lat1, double lon1, double lat2, double lon2) {
        double r = 6_371_000.0;
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = Math.toRadians(lat2 - lat1);
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2)
                + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    /** {@code fr:Title} or a Wikipedia URL. Returns language then title, or null. */
    static String[] parseWikipediaTag(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        String value = raw.trim();
        Matcher url = Pattern.compile("https?://([a-z]{2,3})\\.wikipedia\\.org/wiki/([^\\s#]+)").matcher(value);
        if (url.find()) {
            String lang = url.group(1).toLowerCase(Locale.ROOT);
            String title = url.group(2).replace('_', ' ');
            return SAFE_LANGS.contains(lang) && StringUtils.hasText(title) ? new String[] { lang, title } : null;
        }
        int colon = value.indexOf(':');
        if (colon < 2 || colon > 3) {
            return null;
        }
        String lang = value.substring(0, colon).toLowerCase(Locale.ROOT);
        String title = value.substring(colon + 1).trim();
        if (!SAFE_LANGS.contains(lang) || !StringUtils.hasText(title)) {
            return null;
        }
        return new String[] { lang, title };
    }

    static boolean titleMatches(String query, String title) {
        String left = fold(query);
        String right = fold(title);
        if (left.isEmpty() || right.isEmpty()) {
            return false;
        }
        if (left.equals(right)) {
            return true;
        }
        int shorter = Math.min(left.length(), right.length());
        if (shorter < 8) {
            return false;
        }
        return left.contains(right) || right.contains(left);
    }

    private static String encodeCommonsFile(String filename) {
        if (!StringUtils.hasText(filename)) {
            return "";
        }
        String clean = filename.trim();
        if (clean.regionMatches(true, 0, "file:", 0, 5)) {
            clean = clean.substring(5).trim();
        }
        if (clean.length() > 240 || clean.contains("/") || clean.contains("\\") || clean.contains("..")
                || clean.startsWith("http:") || clean.startsWith("https:")
                || !COMMONS_IMAGE.matcher(clean).find()) {
            return "";
        }
        return URLEncoder.encode(clean.replace(' ', '_'), StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String clipTitle(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        String trimmed = value.trim().replace('\n', ' ');
        return trimmed.length() > 160 ? trimmed.substring(0, 160) : trimmed;
    }

    private static String firstText(String... values) {
        if (values == null) {
            return "";
        }
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "";
    }

    private static String fold(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        String decomposed = Normalizer.normalize(value, Normalizer.Form.NFD).replaceAll("\\p{M}+", "");
        return decomposed.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim();
    }

    private static String safeImageUrl(String url) {
        return hostAllowed(url, true) ? url : "";
    }

    private static String safePageUrl(String url) {
        return hostAllowed(url, false) ? url : "";
    }

    private static boolean hostAllowed(String url, boolean image) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return false;
        }
        try {
            String host = URI.create(url).getHost();
            if (!StringUtils.hasText(host)) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            if ("upload.wikimedia.org".equals(host) || "commons.wikimedia.org".equals(host)
                    || "thumb.wikimedia.org".equals(host)) {
                return true;
            }
            if (image && (host.endsWith(".wikimedia.org")
                    || host.endsWith(".wikipedia.org") || "wikipedia.org".equals(host))) {
                return true;
            }
            return !image && (host.endsWith(".wikipedia.org") || "wikipedia.org".equals(host)
                    || host.endsWith(".wikimedia.org"));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private JsonNode fetchOne(String title, String code) {
        String encoded = encodeTitle(title);
        String url = "https://" + code + ".wikipedia.org/api/rest_v1/page/summary/" + encoded;
        return fetchJson(url, title, code);
    }

    /**
     * RestTemplate.exchange(String) re-encodes the URL. Titles with parentheses or
     * accents then become {@code %2528} / {@code %25C3} and Wikipedia REST answers
     * {@code 403 {"type":"Internal error"}}. Pass a prebuilt {@link URI} instead.
     */
    private JsonNode fetchPhotoJson(String url, String label) {
        return fetchJson(url, label, "photo", photoRestTemplate);
    }

    /** Form POST used by KartaView. A missing picture is an empty body, not an error page. */
    private JsonNode postPhotoForm(String url, MultiValueMap<String, String> form, String label) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
            ResponseEntity<String> response = photoRestTemplate.exchange(
                    URI.create(url),
                    HttpMethod.POST,
                    new HttpEntity<>(form, headers),
                    String.class
            );
            String body = response.getBody();
            if (!StringUtils.hasText(body)) {
                return objectMapper.nullNode();
            }
            return objectMapper.readTree(body);
        } catch (RestClientException e) {
            log.warn("Photo search unavailable for {}", label);
            return objectMapper.nullNode();
        } catch (Exception e) {
            log.warn("Photo search parse failed for {}", label);
            return objectMapper.nullNode();
        }
    }

    private JsonNode fetchJson(String url, String label, String code) {
        return fetchJson(url, label, code, restTemplate);
    }

    private JsonNode fetchJson(String url, String label, String code, RestTemplate client) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, USER_AGENT);
            headers.set("Api-User-Agent", USER_AGENT);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            ResponseEntity<String> response = client.exchange(
                    URI.create(url.replace("|", "%7C")),
                    HttpMethod.GET,
                    new HttpEntity<>(headers),
                    String.class
            );
            String body = response.getBody();
            if (!StringUtils.hasText(body)) {
                return objectMapper.nullNode();
            }
            return objectMapper.readTree(body);
        } catch (HttpStatusCodeException e) {
            if (isExpectedMiss(e)) {
                log.debug("Wikipedia page missing for {} ({}): {}", label, code, e.getStatusCode());
                return objectMapper.nullNode();
            }
            log.warn("Wikipedia HTTP {} for {} ({})", e.getStatusCode().value(), label, code);
            return objectMapper.nullNode();
        } catch (RestClientException e) {
            log.warn("Wikipedia unavailable for {} ({})", label, code);
            return objectMapper.nullNode();
        } catch (Exception e) {
            log.warn("Wikipedia parse failed for {} ({})", label, code);
            return objectMapper.nullNode();
        }
    }

    private JsonNode fetchViaLanglink(String title, String fromLang, String toLang) {
        String resolved = resolveLangTitle(title, fromLang, toLang);
        if (!StringUtils.hasText(resolved)) {
            return objectMapper.nullNode();
        }
        return fetchOne(resolved, toLang);
    }

    private String resolveLangTitle(String title, String fromLang, String toLang) {
        if (!StringUtils.hasText(title) || !StringUtils.hasText(fromLang) || !StringUtils.hasText(toLang)
                || fromLang.equals(toLang)) {
            return "";
        }
        String url = "https://" + fromLang + ".wikipedia.org/w/api.php?action=query&format=json&formatversion=2"
                + "&redirects=1&prop=langlinks&lllang=" + toLang + "&titles=" + encodeTitle(title);
        JsonNode raw = fetchJson(url, "langlinks " + title, fromLang);
        if (raw == null || !raw.isObject()) {
            return "";
        }
        JsonNode pages = raw.path("query").path("pages");
        if (!pages.isArray() || pages.isEmpty()) {
            return "";
        }
        JsonNode page = pages.get(0);
        if (page == null || page.path("missing").asBoolean(false)) {
            return "";
        }
        JsonNode links = page.get("langlinks");
        if (links == null || !links.isArray()) {
            return "";
        }
        for (JsonNode link : links) {
            if (link != null && toLang.equals(textOrEmpty(link.get("lang")))) {
                String resolved = textOrEmpty(link.get("title")).replace(' ', '_');
                if (StringUtils.hasText(resolved)) {
                    return resolved;
                }
            }
        }
        return "";
    }

    private JsonNode mapSearch(String query, String lang, JsonNode raw) {
        var root = objectMapper.createObjectNode();
        root.put("query", query);
        root.put("lang", lang);
        var pages = objectMapper.createArrayNode();
        root.set("pages", pages);
        if (raw == null || !raw.isObject()) {
            return root;
        }
        JsonNode list = raw.get("pages");
        if (list == null || !list.isArray()) {
            return root;
        }
        for (JsonNode page : list) {
            if (page == null || !page.isObject()) {
                continue;
            }
            var item = objectMapper.createObjectNode();
            if (page.has("id") && page.get("id").canConvertToInt()) {
                item.put("id", page.get("id").asInt());
            }
            putText(item, "key", page.get("key"));
            putText(item, "title", page.get("title"));
            item.put("excerpt", stripHtml(textOrEmpty(page.get("excerpt"))));
            putText(item, "description", page.get("description"));
            String thumb = thumbnailUrl(page.get("thumbnail"));
            if (StringUtils.hasText(thumb)) {
                item.put("thumbnailUrl", thumb);
            }
            if (item.has("title") || item.has("key")) {
                pages.add(item);
            }
        }
        return root;
    }

    private JsonNode emptySearch(String query, String lang) {
        var root = objectMapper.createObjectNode();
        root.put("query", query);
        root.put("lang", lang);
        root.set("pages", objectMapper.createArrayNode());
        return root;
    }

    private static void putText(ObjectNode target, String field, JsonNode node) {
        String value = textOrEmpty(node);
        if (StringUtils.hasText(value)) {
            target.put(field, value);
        }
    }

    private static String textOrEmpty(JsonNode node) {
        return node != null && node.isTextual() ? node.asText() : "";
    }

    private static String stripHtml(String html) {
        if (!StringUtils.hasText(html)) {
            return "";
        }
        return HTML_TAG.matcher(html)
                .replaceAll("")
                .replace("&quot;", "\"")
                .replace("&#039;", "'")
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&nbsp;", " ")
                .trim();
    }

    private static String thumbnailUrl(JsonNode thumbnail) {
        if (thumbnail == null || !thumbnail.isObject()) {
            return "";
        }
        String url = textOrEmpty(thumbnail.get("url"));
        if (!StringUtils.hasText(url)) {
            url = textOrEmpty(thumbnail.get("source"));
        }
        if (url.startsWith("//")) {
            return "https:" + url;
        }
        return url;
    }

    private static int clampLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_SEARCH_LIMIT;
        }
        return Math.max(1, Math.min(MAX_SEARCH_LIMIT, limit));
    }

    private static String encodeTitle(String title) {
        return URLEncoder.encode(title.replace(' ', '_'), StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static boolean isExpectedMiss(HttpStatusCodeException e) {
        if (e.getStatusCode().isSameCodeAs(HttpStatus.NOT_FOUND)) {
            return true;
        }
        if (!e.getStatusCode().isSameCodeAs(HttpStatus.FORBIDDEN)) {
            return false;
        }
        String body = e.getResponseBodyAsString();
        return StringUtils.hasText(body) && body.contains("\"type\":\"Internal error\"");
    }

    private static boolean isUsable(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode() || !node.isObject() || node.isEmpty()) {
            return false;
        }
        if ("disambiguation".equalsIgnoreCase(textOrEmpty(node.get("type")))) {
            return false;
        }
        JsonNode extract = node.get("extract");
        JsonNode description = node.get("description");
        JsonNode title = node.get("title");
        return (extract != null && extract.isTextual() && StringUtils.hasText(extract.asText()))
                || (description != null && description.isTextual() && StringUtils.hasText(description.asText()))
                || (title != null && title.isTextual() && StringUtils.hasText(title.asText()));
    }

    private static String normalizeLang(String lang) {
        if (!StringUtils.hasText(lang)) {
            return "fr";
        }
        String code = lang.trim().toLowerCase(Locale.ROOT);
        if (code.startsWith("jp")) {
            code = "ja";
        } else if (code.startsWith("cn")) {
            code = "zh";
        } else if (code.startsWith("in")) {
            code = "hi";
        }
        if (code.length() > 2) {
            code = code.substring(0, 2);
        }
        return SAFE_LANGS.contains(code) ? code : "en";
    }
}
