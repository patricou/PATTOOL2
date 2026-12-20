package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.AirQualityDto;
import com.pat.controller.dto.AirQualityHourDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Open-Meteo air quality, UV and pollen. Free, no key. Calls stay on the server.
 */
@Service
public class OpenMeteoAirQualityService {

    private static final Logger log = LoggerFactory.getLogger(OpenMeteoAirQualityService.class);
    private static final String USER_AGENT = "PatTool/1.0 (air quality helper; https://www.patrickdeschamps.com)";
    private static final Duration TIMEOUT = Duration.ofSeconds(8);
    private static final Duration CACHE_TTL = Duration.ofMinutes(20);
    private static final int CACHE_MAX = 200;
    private static final int HOUR_LIMIT = 24;

    private final ObjectMapper objectMapper;
    private final String apiBase;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .followRedirects(HttpClient.Redirect.NORMAL)
            .connectTimeout(TIMEOUT)
            .build();
    private final ConcurrentHashMap<String, Cached> cache = new ConcurrentHashMap<>();

    public OpenMeteoAirQualityService(
            ObjectMapper objectMapper,
            @Value("${app.openmeteo.air-quality-base:https://air-quality-api.open-meteo.com/v1/air-quality}") String apiBase) {
        this.objectMapper = objectMapper;
        this.apiBase = apiBase == null || apiBase.isBlank()
                ? "https://air-quality-api.open-meteo.com/v1/air-quality"
                : apiBase.trim();
    }

    public AirQualityDto current(Double lat, Double lon) {
        if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            return AirQualityDto.failure("invalid_coordinates");
        }
        String key = String.format(Locale.ROOT, "%.3f|%.3f", lat, lon);
        Cached hit = cache.get(key);
        if (hit != null && hit.expiresAt.isAfter(Instant.now())) {
            return hit.payload;
        }
        String url = apiBase
                + "?latitude=" + lat
                + "&longitude=" + lon
                + "&current=european_aqi,pm2_5,pm10,uv_index,ozone,nitrogen_dioxide,"
                + "alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen"
                + "&hourly=european_aqi,pm2_5,uv_index"
                + "&forecast_days=2";
        JsonNode raw = fetch(url);
        if (raw == null) {
            return AirQualityDto.failure("upstream_error");
        }
        AirQualityDto dto = map(raw, lat, lon);
        if (cache.size() > CACHE_MAX) {
            cache.clear();
        }
        cache.put(key, new Cached(dto, Instant.now().plus(CACHE_TTL)));
        return dto;
    }

    private AirQualityDto map(JsonNode raw, double lat, double lon) {
        JsonNode current = raw.path("current");
        List<AirQualityHourDto> hours = new ArrayList<>();
        JsonNode hourly = raw.path("hourly");
        JsonNode times = hourly.path("time");
        if (times.isArray()) {
            int start = 0;
            String currentTime = text(current, "time");
            for (int i = 0; i < times.size(); i++) {
                if (currentTime.equals(times.get(i).asText(""))) {
                    start = i;
                    break;
                }
            }
            for (int i = start; i < times.size() && hours.size() < HOUR_LIMIT; i++) {
                hours.add(new AirQualityHourDto(
                        times.get(i).asText(""),
                        intOrNull(hourly.path("european_aqi"), i),
                        doubleOrNull(hourly.path("pm2_5"), i),
                        doubleOrNull(hourly.path("uv_index"), i)
                ));
            }
        }
        return new AirQualityDto(
                null,
                lat,
                lon,
                blankToNull(text(current, "time")),
                intOrNull(current.path("european_aqi")),
                doubleOrNull(current.path("pm2_5")),
                doubleOrNull(current.path("pm10")),
                doubleOrNull(current.path("uv_index")),
                doubleOrNull(current.path("ozone")),
                doubleOrNull(current.path("nitrogen_dioxide")),
                doubleOrNull(current.path("alder_pollen")),
                doubleOrNull(current.path("birch_pollen")),
                doubleOrNull(current.path("grass_pollen")),
                doubleOrNull(current.path("mugwort_pollen")),
                doubleOrNull(current.path("olive_pollen")),
                doubleOrNull(current.path("ragweed_pollen")),
                hours
        );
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
                log.warn("Open-Meteo air quality HTTP {}", response.statusCode());
                return null;
            }
            return objectMapper.readTree(response.body());
        } catch (Exception e) {
            log.warn("Open-Meteo air quality failed: {}", e.getMessage());
            return null;
        }
    }

    private static Integer intOrNull(JsonNode node) {
        return node == null || node.isMissingNode() || node.isNull() ? null : node.asInt();
    }

    private static Integer intOrNull(JsonNode array, int index) {
        if (array == null || !array.isArray() || index >= array.size() || array.get(index).isNull()) {
            return null;
        }
        return array.get(index).asInt();
    }

    private static Double doubleOrNull(JsonNode node) {
        return node == null || node.isMissingNode() || node.isNull() ? null : node.asDouble();
    }

    private static Double doubleOrNull(JsonNode array, int index) {
        if (array == null || !array.isArray() || index >= array.size() || array.get(index).isNull()) {
            return null;
        }
        return array.get(index).asDouble();
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isMissingNode() || value.isNull() ? "" : value.asText("").trim();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private record Cached(AirQualityDto payload, Instant expiresAt) {
    }
}
