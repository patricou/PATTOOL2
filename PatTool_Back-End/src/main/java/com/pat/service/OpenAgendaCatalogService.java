package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.OpenAgendaEventDto;
import com.pat.controller.dto.OpenAgendaPageDto;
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
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Public OpenAgenda events published as the national Opendatasoft aggregate.
 * No OpenAgenda key is required. Calls stay on the server.
 */
@Service
public class OpenAgendaCatalogService {

    private static final Logger log = LoggerFactory.getLogger(OpenAgendaCatalogService.class);
    private static final String USER_AGENT = "PatTool/1.0 (openagenda helper; https://www.patrickdeschamps.com)";
    private static final Duration TIMEOUT = Duration.ofSeconds(10);
    private static final Duration CACHE_TTL = Duration.ofMinutes(20);
    private static final int CACHE_MAX = 80;
    private static final int PAGE_SIZE = 100;
    private static final int MAX_EVENTS = 80;
    private static final String EXCLUDED_AGENDA = "38495884";
    private static final Pattern CITY = Pattern.compile("[\\p{L}\\p{N} .,'’\\-]{1,80}");
    private static final Pattern HTML = Pattern.compile("<[^>]+>");

    private final ObjectMapper objectMapper;
    private final String apiBase;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .followRedirects(HttpClient.Redirect.NORMAL)
            .connectTimeout(TIMEOUT)
            .build();
    private final ConcurrentHashMap<String, Cached> cache = new ConcurrentHashMap<>();

    public OpenAgendaCatalogService(
            ObjectMapper objectMapper,
            @Value("${app.openagenda.ods-base:https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/evenements-publics-openagenda/records}") String apiBase) {
        this.objectMapper = objectMapper;
        this.apiBase = apiBase == null || apiBase.isBlank()
                ? "https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/evenements-publics-openagenda/records"
                : apiBase.trim();
    }

    public OpenAgendaPageDto events(String city, String from, String to) {
        String place = cleanCity(city);
        Instant start = parseInstant(from);
        Instant end = parseInstant(to);
        if (place.isEmpty() || start == null || end == null || !end.isAfter(start)) {
            return OpenAgendaPageDto.failure("invalid_query");
        }
        if (Duration.between(start, end).toDays() > 62) {
            return OpenAgendaPageDto.failure("range_too_long");
        }
        String key = place.toLowerCase(Locale.ROOT) + "|" + start + "|" + end;
        Cached hit = cache.get(key);
        if (hit != null && hit.expiresAt.isAfter(Instant.now())) {
            return hit.payload;
        }
        String where = "location_city like \"" + place.replace("\"", "") + "\""
                + " AND firstdate_begin<=\"" + end + "\""
                + " AND lastdate_end>=\"" + start + "\""
                + " AND originagenda_uid!=\"" + EXCLUDED_AGENDA + "\"";
        String url = apiBase
                + "?limit=" + PAGE_SIZE
                + "&order_by=firstdate_begin"
                + "&select=uid,title_fr,firstdate_begin,firstdate_end,lastdate_end,timings,canonicalurl,thumbnail,image,"
                + "location_name,location_address,location_city,conditions_fr,keywords_fr,originagenda_uid"
                + "&where=" + encode(where);
        JsonNode raw = fetch(url);
        if (raw == null) {
            return OpenAgendaPageDto.failure("upstream_error");
        }
        List<OpenAgendaEventDto> events = mapEvents(raw.path("results"), start, end);
        OpenAgendaPageDto page = new OpenAgendaPageDto(null, place, events);
        if (cache.size() > CACHE_MAX) {
            cache.clear();
        }
        cache.put(key, new Cached(page, Instant.now().plus(CACHE_TTL)));
        return page;
    }

    private List<OpenAgendaEventDto> mapEvents(JsonNode rows, Instant from, Instant to) {
        List<OpenAgendaEventDto> events = new ArrayList<>();
        if (rows == null || !rows.isArray()) {
            return events;
        }
        Set<String> seen = new LinkedHashSet<>();
        for (JsonNode row : rows) {
            if (events.size() >= MAX_EVENTS) {
                break;
            }
            String title = text(row, "title_fr");
            if (!StringUtils.hasText(title)) {
                continue;
            }
            List<Occurrence> occurrences = occurrencesOf(row);
            if (occurrences.isEmpty()) {
                Instant begin = parseInstant(text(row, "firstdate_begin"));
                Instant finish = parseInstant(text(row, "firstdate_end"));
                if (begin != null) {
                    occurrences = List.of(new Occurrence(begin, finish == null ? begin.plus(Duration.ofHours(2)) : finish));
                }
            }
            for (Occurrence occurrence : occurrences) {
                if (events.size() >= MAX_EVENTS) {
                    break;
                }
                if (occurrence.end.isBefore(from) || occurrence.begin.isAfter(to)) {
                    continue;
                }
                String uid = text(row, "uid") + "|" + occurrence.begin;
                if (!seen.add(uid)) {
                    continue;
                }
                boolean allDay = Duration.between(occurrence.begin, occurrence.end).toHours() >= 20;
                events.add(new OpenAgendaEventDto(
                        uid,
                        title,
                        occurrence.begin.toString(),
                        occurrence.end.toString(),
                        allDay,
                        blankToNull(text(row, "location_city")),
                        blankToNull(text(row, "location_name")),
                        blankToNull(text(row, "location_address")),
                        safeUrl(text(row, "canonicalurl")),
                        safeUrl(firstText(row, "thumbnail", "image")),
                        blankToNull(stripHtml(text(row, "conditions_fr"))),
                        keywordsOf(row.path("keywords_fr"))
                ));
            }
        }
        return events;
    }

    private List<Occurrence> occurrencesOf(JsonNode row) {
        String raw = text(row, "timings");
        if (!StringUtils.hasText(raw)) {
            return List.of();
        }
        try {
            JsonNode timings = objectMapper.readTree(raw);
            if (!timings.isArray()) {
                return List.of();
            }
            List<Occurrence> out = new ArrayList<>();
            for (JsonNode timing : timings) {
                Instant begin = parseInstant(text(timing, "begin"));
                Instant end = parseInstant(text(timing, "end"));
                if (begin != null) {
                    out.add(new Occurrence(begin, end == null ? begin.plus(Duration.ofHours(2)) : end));
                }
            }
            return out;
        } catch (Exception ignored) {
            return List.of();
        }
    }

    private JsonNode fetch(String url) {
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(TIMEOUT)
                    .header("User-Agent", USER_AGENT)
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                log.warn("OpenAgenda HTTP {}", response.statusCode());
                return null;
            }
            return objectMapper.readTree(response.body());
        } catch (Exception e) {
            log.warn("OpenAgenda call failed: {}", e.getMessage());
            return null;
        }
    }

    static String cleanCity(String raw) {
        if (!StringUtils.hasText(raw)) {
            return "";
        }
        String city = raw.trim().replaceAll("\\s+", " ");
        return CITY.matcher(city).matches() ? city : "";
    }

    private static Instant parseInstant(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        try {
            return OffsetDateTime.parse(raw.trim()).toInstant();
        } catch (DateTimeParseException ignored) {
            try {
                return Instant.parse(raw.trim());
            } catch (DateTimeParseException ignoredAgain) {
                return null;
            }
        }
    }

    private static List<String> keywordsOf(JsonNode node) {
        List<String> keywords = new ArrayList<>();
        if (node != null && node.isArray()) {
            for (JsonNode item : node) {
                String value = item.asText("").trim();
                if (StringUtils.hasText(value) && keywords.size() < 6) {
                    keywords.add(value);
                }
            }
        }
        return keywords;
    }

    private static String firstText(JsonNode node, String... fields) {
        for (String field : fields) {
            String value = text(node, field);
            if (StringUtils.hasText(value)) {
                return value;
            }
        }
        return "";
    }

    private static String text(JsonNode node, String field) {
        if (node == null || node.isMissingNode()) {
            return "";
        }
        JsonNode value = node.path(field);
        return value.isMissingNode() || value.isNull() ? "" : value.asText("").trim();
    }

    private static String stripHtml(String value) {
        return HTML.matcher(value == null ? "" : value).replaceAll(" ").replaceAll("\\s+", " ").trim();
    }

    private static String safeUrl(String value) {
        if (value != null && (value.startsWith("https://") || value.startsWith("http://"))) {
            return value;
        }
        return null;
    }

    private static String blankToNull(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private record Occurrence(Instant begin, Instant end) {
    }

    private record Cached(OpenAgendaPageDto payload, Instant expiresAt) {
    }
}
