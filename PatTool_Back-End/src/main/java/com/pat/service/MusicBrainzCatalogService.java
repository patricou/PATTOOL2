package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.MusicBrainzArtistDto;
import com.pat.controller.dto.MusicBrainzDossierDto;
import com.pat.controller.dto.MusicBrainzReleaseDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Public MusicBrainz catalog. Identifiers, dates, labels and tags are not part
 * of the Deezer API. Calls stay on the server and respect the 1 request/second limit.
 */
@Service
public class MusicBrainzCatalogService {

    private static final Logger log = LoggerFactory.getLogger(MusicBrainzCatalogService.class);
    private static final String USER_AGENT = "PatTool/1.0 (musicbrainz helper; https://www.patrickdeschamps.com)";
    private static final Duration TIMEOUT = Duration.ofSeconds(8);
    private static final long HIT_TTL_MS = Duration.ofHours(12).toMillis();
    private static final long MISS_TTL_MS = Duration.ofMinutes(10).toMillis();
    private static final long PARTIAL_TTL_MS = Duration.ofSeconds(20).toMillis();
    private static final long PACE_MS = 1_100;
    private static final long DOSSIER_BUDGET_MS = 18_000;
    private static final int MAX_CACHE = 200;
    private static final int MAX_BODY = 1_500_000;
    private static final int MAX_TAGS = 8;
    private static final Pattern SAFE_QUERY = Pattern.compile("[\\p{L}\\p{N} .,'’\\-&+/()]{1,120}");

    private final ObjectMapper objectMapper;
    private final String apiBase;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .followRedirects(HttpClient.Redirect.NORMAL)
            .connectTimeout(TIMEOUT)
            .build();
    private final ConcurrentHashMap<String, Cached> cache = new ConcurrentHashMap<>();
    private final Object paceLock = new Object();
    private final ThreadLocal<Long> deadlineAt = new ThreadLocal<>();
    private long nextAllowedAt;

    public MusicBrainzCatalogService(
            ObjectMapper objectMapper,
            @Value("${app.musicbrainz.api-base:https://musicbrainz.org/ws/2}") String apiBase) {
        this.objectMapper = objectMapper;
        this.apiBase = trimSlash(apiBase);
    }

    public static class UpstreamException extends RuntimeException {
        public UpstreamException() {
            super("musicbrainz");
        }
    }

    public MusicBrainzDossierDto dossier(String artist, String album) {
        String artistName = cleanQuery(artist);
        String albumTitle = cleanQuery(album);
        if (artistName.isEmpty()) {
            return new MusicBrainzDossierDto(null, null);
        }
        String key = artistName.toLowerCase(Locale.ROOT) + "|" + albumTitle.toLowerCase(Locale.ROOT);
        long now = System.currentTimeMillis();
        Cached cached = cache.get(key);
        if (cached != null && cached.expiresAt > now) {
            return cached.dossier;
        }
        deadlineAt.set(now + DOSSIER_BUDGET_MS);
        try {
            return loadDossier(artistName, albumTitle, key, cached);
        } finally {
            deadlineAt.remove();
        }
    }

    private MusicBrainzDossierDto loadDossier(
            String artistName,
            String albumTitle,
            String key,
            Cached cached) {
        boolean reusePartial = cached != null
                && (cached.dossier.artist() == null || (!albumTitle.isEmpty() && cached.dossier.release() == null));
        MusicBrainzArtistDto artistDto = reusePartial ? cached.dossier.artist() : null;
        MusicBrainzReleaseDto releaseDto = reusePartial ? cached.dossier.release() : null;
        UpstreamException failure = null;
        if (artistDto == null) {
            try {
                artistDto = findArtist(artistName);
            } catch (UpstreamException failed) {
                failure = failed;
            }
        }
        if (!albumTitle.isEmpty() && releaseDto == null) {
            try {
                releaseDto = findRelease(artistName, albumTitle);
            } catch (UpstreamException failed) {
                failure = failed;
            }
        }
        if (failure != null && budgetLeft(4_000) && (artistDto == null || (!albumTitle.isEmpty() && releaseDto == null))) {
            try {
                Thread.sleep(1500);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
            if (artistDto == null) {
                try {
                    artistDto = findArtist(artistName);
                    if (artistDto != null && (albumTitle.isEmpty() || releaseDto != null)) {
                        failure = null;
                    }
                } catch (UpstreamException failed) {
                    failure = failed;
                }
            }
            if (!albumTitle.isEmpty() && releaseDto == null) {
                try {
                    releaseDto = findRelease(artistName, albumTitle);
                    if (releaseDto != null && artistDto != null) {
                        failure = null;
                    }
                } catch (UpstreamException failed) {
                    failure = failed;
                }
            }
        }
        if (artistDto == null && releaseDto == null && failure != null) {
            if (cached != null) {
                return cached.dossier;
            }
            throw failure;
        }
        MusicBrainzDossierDto dossier = new MusicBrainzDossierDto(artistDto, releaseDto);
        long ttl = failure != null
                ? PARTIAL_TTL_MS
                : (artistDto == null && releaseDto == null) ? MISS_TTL_MS : HIT_TTL_MS;
        if (cache.size() > MAX_CACHE) {
            cache.clear();
        }
        cache.put(key, new Cached(dossier, System.currentTimeMillis() + ttl));
        return dossier;
    }

    public static String cleanQuery(String raw) {
        if (!StringUtils.hasText(raw)) {
            return "";
        }
        String cleaned = raw.trim().replaceAll("\\s+", " ");
        if (cleaned.length() > 120) {
            cleaned = cleaned.substring(0, 120).trim();
        }
        return SAFE_QUERY.matcher(cleaned).matches() ? cleaned : cleaned.replaceAll("[^\\p{L}\\p{N} .,'’\\-&+/()]", " ").trim();
    }

    private MusicBrainzArtistDto findArtist(String artistName) {
        JsonNode search = getJson("/artist/?query=" + encode("artist:\"" + artistName + "\"") + "&fmt=json&limit=5");
        JsonNode hit = bestNamed(search.path("artists"), artistName, "name");
        if (hit == null) {
            return null;
        }
        String id = text(hit, "id");
        if (!StringUtils.hasText(id)) {
            return mapArtist(hit, null);
        }
        JsonNode detail = getJsonOrNull("/artist/" + encode(id) + "?inc=url-rels+tags+genres&fmt=json");
        return mapArtist(detail != null ? detail : hit, id);
    }

    private MusicBrainzReleaseDto findRelease(String artistName, String albumTitle) {
        String query = "release:\"" + albumTitle + "\" AND artist:\"" + artistName + "\"";
        JsonNode search = getJson("/release/?query=" + encode(query) + "&fmt=json&limit=25");
        JsonNode hit = bestRelease(search.path("releases"), albumTitle);
        if (hit == null) {
            return null;
        }
        String id = text(hit, "id");
        if (!StringUtils.hasText(id)) {
            return mapRelease(hit, null);
        }
        JsonNode detail = getJsonOrNull("/release/" + encode(id) + "?inc=labels+media&fmt=json");
        return mapRelease(detail != null ? detail : hit, id);
    }

    private MusicBrainzArtistDto mapArtist(JsonNode node, String id) {
        if (node == null || node.isMissingNode()) {
            return null;
        }
        String name = text(node, "name");
        if (!StringUtils.hasText(name)) {
            return null;
        }
        String mbid = StringUtils.hasText(id) ? id : text(node, "id");
        JsonNode life = node.path("life-span");
        return new MusicBrainzArtistDto(
                blankToNull(mbid),
                name,
                blankToNull(text(node, "type")),
                blankToNull(text(node, "country")),
                blankToNull(text(node.path("area"), "name")),
                blankToNull(text(life, "begin")),
                blankToNull(text(life, "end")),
                life.path("ended").asBoolean(false),
                blankToNull(text(node, "disambiguation")),
                tagsOf(node),
                relationUrl(node, "official homepage"),
                relationUrl(node, "wikipedia"),
                StringUtils.hasText(mbid) ? "https://musicbrainz.org/artist/" + mbid : null
        );
    }

    private MusicBrainzReleaseDto mapRelease(JsonNode node, String id) {
        if (node == null || node.isMissingNode()) {
            return null;
        }
        String title = text(node, "title");
        if (!StringUtils.hasText(title)) {
            return null;
        }
        String mbid = StringUtils.hasText(id) ? id : text(node, "id");
        Integer tracks = null;
        JsonNode media = node.path("media");
        if (media.isArray() && media.size() > 0) {
            int count = 0;
            for (JsonNode medium : media) {
                count += medium.path("track-count").asInt(0);
            }
            if (count > 0) {
                tracks = count;
            }
        }
        String label = null;
        JsonNode labels = node.path("label-info");
        if (labels.isArray()) {
            for (JsonNode info : labels) {
                String name = text(info.path("label"), "name");
                if (StringUtils.hasText(name)) {
                    label = name;
                    break;
                }
            }
        }
        return new MusicBrainzReleaseDto(
                blankToNull(mbid),
                title,
                blankToNull(text(node, "date")),
                blankToNull(text(node, "country")),
                blankToNull(label),
                tracks,
                StringUtils.hasText(mbid) ? "https://musicbrainz.org/release/" + mbid : null,
                StringUtils.hasText(mbid) ? "https://coverartarchive.org/release/" + mbid + "/front-250" : null
        );
    }

    private List<String> tagsOf(JsonNode node) {
        List<JsonNode> rows = new ArrayList<>();
        addTagRows(rows, node.path("genres"));
        addTagRows(rows, node.path("tags"));
        rows.sort(Comparator.comparingInt((JsonNode tag) -> tag.path("count").asInt(0)).reversed());
        List<String> tags = new ArrayList<>();
        for (JsonNode tag : rows) {
            String name = text(tag, "name");
            if (!StringUtils.hasText(name) || tags.contains(name) || tag.path("count").asInt(0) < 0) {
                continue;
            }
            tags.add(name);
            if (tags.size() >= MAX_TAGS) {
                break;
            }
        }
        return tags;
    }

    private static void addTagRows(List<JsonNode> rows, JsonNode source) {
        if (source != null && source.isArray()) {
            source.forEach(rows::add);
        }
    }

    private String relationUrl(JsonNode node, String type) {
        JsonNode relations = node.path("relations");
        if (!relations.isArray()) {
            return null;
        }
        for (JsonNode relation : relations) {
            if (type.equalsIgnoreCase(text(relation, "type"))) {
                String url = text(relation.path("url"), "resource");
                if (url.startsWith("https://") || url.startsWith("http://")) {
                    return url;
                }
            }
        }
        return null;
    }

    private JsonNode bestRelease(JsonNode rows, String albumTitle) {
        if (rows == null || !rows.isArray() || rows.isEmpty()) {
            return null;
        }
        String want = albumTitle.toLowerCase(Locale.ROOT);
        JsonNode best = null;
        int bestScore = Integer.MIN_VALUE;
        String bestDate = "9999";
        for (JsonNode row : rows) {
            String title = text(row, "title").toLowerCase(Locale.ROOT);
            int score = row.path("score").asInt(0);
            if (title.equals(want)) {
                score += 80;
            } else if (title.contains(want) || want.contains(title)) {
                score += 20;
            }
            if ("Official".equalsIgnoreCase(text(row, "status"))) {
                score += 25;
            }
            String primary = text(row.path("release-group"), "primary-type");
            if ("Album".equalsIgnoreCase(primary)) {
                score += 15;
            }
            String date = text(row, "date");
            if (date.isEmpty()) {
                date = "9999";
            }
            if (score > bestScore || (score == bestScore && date.compareTo(bestDate) < 0)) {
                bestScore = score;
                bestDate = date;
                best = row;
            }
        }
        return best;
    }

    private JsonNode bestNamed(JsonNode rows, String expected, String field) {
        if (rows == null || !rows.isArray() || rows.isEmpty()) {
            return null;
        }
        String want = expected.toLowerCase(Locale.ROOT);
        JsonNode best = null;
        int bestScore = -1;
        for (JsonNode row : rows) {
            String name = text(row, field).toLowerCase(Locale.ROOT);
            int score = row.path("score").asInt(0);
            if (name.equals(want)) {
                score += 50;
            } else if (name.contains(want) || want.contains(name)) {
                score += 15;
            }
            if (score > bestScore) {
                bestScore = score;
                best = row;
            }
        }
        return bestScore >= 70 ? best : rows.get(0);
    }

    private JsonNode getJsonOrNull(String pathAndQuery) {
        try {
            return getJson(pathAndQuery);
        } catch (UpstreamException failed) {
            log.warn("MusicBrainz detail unavailable, keeping the search hit");
            return null;
        }
    }

    private JsonNode getJson(String pathAndQuery) {
        if (!budgetLeft(1_000)) {
            throw new UpstreamException();
        }
        pace();
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(apiBase + pathAndQuery))
                    .timeout(TIMEOUT)
                    .header("User-Agent", USER_AGENT)
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            for (int attempt = 0; attempt < 2 && budgetLeft(2_500) && (response.statusCode() == 503 || response.statusCode() == 429); attempt++) {
                pace();
                try {
                    Thread.sleep(retryWaitMs(response, attempt));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new UpstreamException();
                }
                response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            }
            if (response.statusCode() == 404) {
                return objectMapper.createObjectNode();
            }
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                log.warn("MusicBrainz HTTP {}", response.statusCode());
                throw new UpstreamException();
            }
            String body = response.body() == null ? "" : response.body();
            if (body.length() > MAX_BODY) {
                throw new UpstreamException();
            }
            return objectMapper.readTree(body);
        } catch (UpstreamException e) {
            throw e;
        } catch (Exception e) {
            log.warn("MusicBrainz call failed: {}", e.getMessage());
            throw new UpstreamException();
        }
    }

    private static long retryWaitMs(HttpResponse<?> response, int attempt) {
        long seconds = 1;
        String retryAfter = response.headers().firstValue("Retry-After").orElse("");
        try {
            if (!retryAfter.isBlank()) {
                seconds = Math.max(1L, Long.parseLong(retryAfter.trim()));
            }
        } catch (NumberFormatException ignored) {
            seconds = 1;
        }
        return Math.min(2000L, Math.max(1000L, seconds * 1000L));
    }

    private boolean budgetLeft(long neededMs) {
        Long deadline = deadlineAt.get();
        return deadline == null || deadline - System.currentTimeMillis() >= neededMs;
    }

    private void pace() {
        synchronized (paceLock) {
            long now = System.currentTimeMillis();
            long wait = nextAllowedAt - now;
            if (wait > 0) {
                if (!budgetLeft(wait)) {
                    throw new UpstreamException();
                }
                try {
                    Thread.sleep(wait);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new UpstreamException();
                }
            }
            nextAllowedAt = System.currentTimeMillis() + PACE_MS;
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static String text(JsonNode node, String field) {
        if (node == null || node.isMissingNode()) {
            return "";
        }
        JsonNode value = node.path(field);
        return value.isMissingNode() || value.isNull() ? "" : value.asText("").trim();
    }

    private static String blankToNull(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    private static String trimSlash(String value) {
        String base = value == null ? "" : value.trim();
        while (base.endsWith("/")) {
            base = base.substring(0, base.length() - 1);
        }
        return base.isEmpty() ? "https://musicbrainz.org/ws/2" : base;
    }

    private record Cached(MusicBrainzDossierDto dossier, long expiresAt) {
    }
}
