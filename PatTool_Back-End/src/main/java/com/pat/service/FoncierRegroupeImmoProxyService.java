package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Regroupe Immo listings — API key stays server-side.
 */
@Service
public class FoncierRegroupeImmoProxyService {

    private static final Logger log = LoggerFactory.getLogger(FoncierRegroupeImmoProxyService.class);
    private static final String USER_AGENT = "PatTool/1.0 (foncier; https://www.patrickdeschamps.com)";
    private static final int PAGE_SIZE = 20;
    private static final long CURSOR_TTL_MS = 10 * 60 * 1000L;

    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;
    private final FoncierGeoService geoService;
    private final Map<String, CursorSlot> cursors = new ConcurrentHashMap<>();

    @Value("${app.foncier.regroupe-immo.api-base:https://api.regroupe-immo.fr}")
    private String apiBase;

    @Value("${app.foncier.regroupe-immo.api-key:}")
    private String apiKey;

    public FoncierRegroupeImmoProxyService(
            RestTemplate restTemplate,
            ObjectMapper objectMapper,
            FoncierGeoService geoService) {
        this.restTemplate = restTemplate;
        this.objectMapper = objectMapper;
        this.geoService = geoService;
    }

    public boolean isConfigured() {
        return StringUtils.hasText(apiKey);
    }

    public JsonNode listings(
            String query,
            String type,
            Integer priceMin,
            Integer priceMax,
            Integer surfaceMin,
            Integer surfaceMax,
            Integer page,
            String codeInsee,
            Integer radiusKm) {
        if (!isConfigured()) {
            throw new IllegalStateException("not_configured");
        }
        int p = page == null || page < 1 ? 1 : Math.min(page, 50);
        UriComponentsBuilder builder = baseBuilder(query, type, priceMin, priceMax, surfaceMin, surfaceMax, codeInsee, radiusKm);
        String preview = builder.cloneBuilder().build().encode().toUriString();
        if (!preview.contains("commune=") && !preview.contains("radius_m=")) {
            return emptyPage(p);
        }
        String fingerprint = preview;
        String cursor = cursorFor(fingerprint, p);
        if (p > 1 && !StringUtils.hasText(cursor)) {
            cursor = walkToPage(builder, fingerprint, p);
        }
        if (p > 1 && !StringUtils.hasText(cursor)) {
            return emptyPage(p);
        }
        UriComponentsBuilder pageBuilder = builder.cloneBuilder();
        if (StringUtils.hasText(cursor)) {
            pageBuilder.queryParam("cursor", cursor);
        }
        JsonNode raw = fetchJson(pageBuilder.build().encode().toUri(), "listings");
        JsonNode mapped = mapListings(p, raw);
        rememberCursor(fingerprint, p, nextCursor(raw));
        return mapped;
    }

    private String walkToPage(UriComponentsBuilder builder, String fingerprint, int page) {
        String cursor = null;
        for (int i = 1; i < page; i++) {
            UriComponentsBuilder step = builder.cloneBuilder();
            if (StringUtils.hasText(cursor)) {
                step.queryParam("cursor", cursor);
            }
            JsonNode raw = fetchJson(step.build().encode().toUri(), "listings-walk");
            cursor = nextCursor(raw);
            rememberCursor(fingerprint, i, cursor);
            if (!StringUtils.hasText(cursor)) {
                return "";
            }
        }
        return cursor == null ? "" : cursor;
    }

    private UriComponentsBuilder baseBuilder(
            String query,
            String type,
            Integer priceMin,
            Integer priceMax,
            Integer surfaceMin,
            Integer surfaceMax,
            String codeInsee,
            Integer radiusKm) {
        UriComponentsBuilder builder = UriComponentsBuilder
                .fromUriString(trimBase(apiBase) + "/v1/listings")
                .queryParam("limit", PAGE_SIZE)
                .queryParam("sort", "recent");
        applyPlace(builder, query, codeInsee, radiusKm);
        String mappedType = mapType(type);
        if (StringUtils.hasText(mappedType)) {
            builder.queryParam("property_type", mappedType);
        }
        if (priceMin != null && priceMin > 0) {
            builder.queryParam("min_price", priceMin);
        }
        if (priceMax != null && priceMax > 0) {
            builder.queryParam("max_price", priceMax);
        }
        if (surfaceMin != null && surfaceMin > 0) {
            builder.queryParam("min_surface", surfaceMin);
        }
        if (surfaceMax != null && surfaceMax > 0) {
            builder.queryParam("max_surface", surfaceMax);
        }
        return builder;
    }

    private void applyPlace(UriComponentsBuilder builder, String query, String codeInsee, Integer radiusKm) {
        int radius = FoncierGeoService.clampRadiusKm(radiusKm);
        if (radius > 0) {
            ObjectNode center = geoService.centerOf(codeInsee, query);
            if (center != null && center.has("lat") && center.has("lon")) {
                int radiusM = Math.min(50_000, Math.max(100, radius * 1000));
                builder.queryParam("lat", center.get("lat").asDouble());
                builder.queryParam("lon", center.get("lon").asDouble());
                builder.queryParam("radius_m", radiusM);
                return;
            }
        }
        if (StringUtils.hasText(codeInsee) && codeInsee.trim().matches("\\d{5}")) {
            builder.queryParam("commune", codeInsee.trim());
            return;
        }
        if (!StringUtils.hasText(query)) {
            return;
        }
        ObjectNode commune = geoService.resolveCommune(query.trim());
        if (commune != null) {
            String insee = FoncierGeoService.text(commune.get("code"));
            if (StringUtils.hasText(insee)) {
                builder.queryParam("commune", insee);
            }
        }
    }

    private JsonNode mapListings(int page, JsonNode raw) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("configured", true);
        root.put("page", page);
        root.put("count", 0);
        ArrayNode items = objectMapper.createArrayNode();
        root.set("items", items);
        JsonNode list = raw == null ? null : raw.get("data");
        if (list == null || !list.isArray()) {
            log.warn("Regroupe Immo listings: unexpected payload");
            root.put("hasNext", false);
            return root;
        }
        for (JsonNode row : list) {
            ObjectNode item = mapListing(row);
            if (item != null) {
                fillListingUrl(item);
                items.add(item);
            }
        }
        int count = raw.has("total") && raw.get("total").canConvertToInt() ? raw.get("total").asInt() : items.size();
        if (count < items.size()) {
            count = items.size();
        }
        root.put("count", count);
        root.put("hasNext", StringUtils.hasText(nextCursor(raw)));
        log.info("Regroupe Immo listings: mapped={} total={}", items.size(), count);
        return root;
    }

    private ObjectNode mapListing(JsonNode row) {
        if (row == null || !row.isObject()) {
            return null;
        }
        ObjectNode item = objectMapper.createObjectNode();
        putText(item, "id", row.get("id"));
        putText(item, "title", row.get("title"));
        putNumber(item, "price", row.get("price"));
        putNumber(item, "pricePerM2", row.get("price_per_sqm"));
        putNumber(item, "surface", row.get("surface"));
        putNumber(item, "landSurface", row.get("surface_terrain"));
        putNumber(item, "rooms", row.get("rooms"));
        putNumber(item, "bedrooms", row.get("bedrooms"));
        putText(item, "dpe", row.get("dpe_letter"));
        item.put("type", typeLabel(row.get("property_type")));
        JsonNode commune = row.get("commune");
        String cityName = "";
        String zip = "";
        if (commune != null && commune.isObject()) {
            putText(item, "city", commune.get("name"));
            putInsee(item, commune.get("code"));
            cityName = FoncierGeoService.text(item.get("city"));
            ObjectNode geo = geoService.communeByInsee(FoncierGeoService.text(item.get("insee")));
            List<String> zips = geoService.zipcodesOf(geo);
            if (!zips.isEmpty()) {
                zip = zips.get(0);
                item.put("zipcode", zip);
            }
        }
        JsonNode position = row.get("position");
        if (position != null && position.isObject()) {
            geoService.copyCoordinates(item, position);
        }
        JsonNode photos = row.get("photos");
        if (photos != null && photos.isArray() && photos.size() > 0) {
            putText(item, "photo", photos.get(0));
        }
        JsonNode sources = row.get("sources");
        if (sources != null && sources.isArray() && sources.size() > 0) {
            JsonNode first = sources.get(0);
            if (first != null && first.isObject()) {
                putText(item, "source", first(first, "name", "id"));
            }
        }
        String sellerType = FoncierGeoService.text(row.get("seller_type"));
        if ("particulier".equalsIgnoreCase(sellerType)) {
            sellerType = "private";
        } else if ("pro".equalsIgnoreCase(sellerType)) {
            sellerType = "agency";
        }
        FoncierListingMeta.putOffer(item, "", sellerType, "", row.get("on_sale_since"), row.get("first_seen_at"));
        if (!item.has("title")) {
            String fallback = fallbackTitle(item);
            if (StringUtils.hasText(fallback)) {
                item.put("title", fallback);
            }
        }
        String place = (StringUtils.hasText(zip) ? zip + " " : "") + cityName;
        geoService.applyCoordinates(item, row, place, zip);
        if (!item.has("title") && !item.has("price") && !item.has("city")) {
            return null;
        }
        return item;
    }

    private void fillListingUrl(ObjectNode item) {
        if (item.has("url")) {
            return;
        }
        String id = FoncierGeoService.text(item.get("id"));
        if (!StringUtils.hasText(id)) {
            return;
        }
        JsonNode detail = fetchJson(
                URI.create(trimBase(apiBase) + "/v1/listings/" + id),
                "listing-detail");
        if (detail == null || !detail.isObject()) {
            return;
        }
        JsonNode urls = detail.get("urls");
        if (urls != null && urls.isArray()) {
            for (JsonNode entry : urls) {
                if (entry == null || !entry.isObject()) {
                    continue;
                }
                String url = FoncierGeoService.text(entry.get("url"));
                if (StringUtils.hasText(url)) {
                    item.put("url", url);
                    JsonNode source = entry.get("source");
                    if (source != null && source.isObject() && !item.has("source")) {
                        putText(item, "source", first(source, "name", "id"));
                    }
                    break;
                }
            }
        }
        if (!item.has("url")) {
            JsonNode portals = detail.get("portals");
            if (portals != null && portals.isArray()) {
                for (JsonNode portal : portals) {
                    String url = FoncierGeoService.text(portal == null ? null : portal.get("url"));
                    if (StringUtils.hasText(url)) {
                        item.put("url", url);
                        break;
                    }
                }
            }
        }
    }

    private static String fallbackTitle(ObjectNode item) {
        String type = FoncierGeoService.text(item.get("type"));
        String rooms = item.has("rooms") ? item.get("rooms").asInt() + " pièces" : "";
        String surface = item.has("surface") ? item.get("surface").asInt() + " m²" : "";
        String city = FoncierGeoService.text(item.get("city"));
        return String.join(" · ", java.util.stream.Stream.of(type, rooms, surface, city)
                .filter(StringUtils::hasText)
                .toList());
    }

    private JsonNode fetchJson(URI uri, String label) {
        HttpHeaders headers = new HttpHeaders();
        headers.set("Accept", "application/json");
        headers.set("User-Agent", USER_AGENT);
        headers.set("Authorization", "Bearer " + apiKey);
        try {
            ResponseEntity<String> response = restTemplate.exchange(
                    uri, HttpMethod.GET, new HttpEntity<>(headers), String.class);
            if (!response.getStatusCode().is2xxSuccessful() || !StringUtils.hasText(response.getBody())) {
                log.warn("Regroupe Immo {} failed: HTTP {}", label, response.getStatusCode());
                return null;
            }
            return objectMapper.readTree(response.getBody());
        } catch (HttpStatusCodeException ex) {
            int status = ex.getStatusCode().value();
            String body = ex.getResponseBodyAsString();
            log.warn("Regroupe Immo {} HTTP {}: {}", label, status, ex.getStatusText());
            if (status == 401) {
                throw new IllegalStateException("invalid_key");
            }
            if (status == 402 || containsCreditError(body)) {
                throw new IllegalStateException("insufficient_credits");
            }
            if (status == 403) {
                throw new IllegalStateException("forbidden");
            }
            if (ex.getStatusCode().is5xxServerError()) {
                throw new IllegalStateException("upstream_unavailable");
            }
            return null;
        } catch (RestClientException ex) {
            log.warn("Regroupe Immo {} error: {}", label, ex.getMessage());
            return null;
        } catch (IllegalStateException ex) {
            throw ex;
        } catch (Exception ex) {
            log.warn("Regroupe Immo {} parse error: {}", label, ex.getMessage());
            return null;
        }
    }

    private static boolean containsCreditError(String body) {
        if (!StringUtils.hasText(body)) {
            return false;
        }
        String lower = body.toLowerCase(Locale.ROOT);
        return lower.contains("spending_cap_reached") || lower.contains("quota");
    }

    private String cursorFor(String fingerprint, int page) {
        if (page <= 1) {
            return "";
        }
        CursorSlot slot = cursors.get(fingerprint + "|" + (page - 1));
        if (slot == null || System.currentTimeMillis() - slot.at > CURSOR_TTL_MS) {
            return "";
        }
        return slot.cursor;
    }

    private void rememberCursor(String fingerprint, int page, String cursor) {
        if (!StringUtils.hasText(cursor)) {
            cursors.remove(fingerprint + "|" + page);
            return;
        }
        cursors.put(fingerprint + "|" + page, new CursorSlot(cursor, System.currentTimeMillis()));
        if (cursors.size() > 200) {
            long now = System.currentTimeMillis();
            cursors.entrySet().removeIf(entry -> now - entry.getValue().at > CURSOR_TTL_MS);
        }
    }

    private static String nextCursor(JsonNode raw) {
        return raw == null ? "" : FoncierGeoService.text(raw.get("next_cursor"));
    }

    private ObjectNode emptyPage(int page) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("configured", true);
        root.put("page", page);
        root.put("count", 0);
        root.put("hasNext", false);
        root.putArray("items");
        return root;
    }

    private static String mapType(String type) {
        if (!StringUtils.hasText(type)) {
            return "";
        }
        return switch (type.trim().toLowerCase(Locale.ROOT)) {
            case "appartement", "apartment", "0" -> "appartement";
            case "maison", "house", "1" -> "maison";
            case "terrain", "land", "5" -> "terrain";
            default -> "";
        };
    }

    private static String typeLabel(JsonNode node) {
        String raw = FoncierGeoService.text(node).toLowerCase(Locale.ROOT);
        return switch (raw) {
            case "appartement" -> "Appartement";
            case "maison" -> "Maison";
            case "terrain" -> "Terrain";
            case "immeuble" -> "Immeuble";
            case "parking" -> "Parking";
            case "bureau" -> "Bureau";
            case "local_commercial", "local_activite", "fonds_de_commerce" -> "Commerce";
            default -> StringUtils.hasText(raw) ? raw : "";
        };
    }

    private static JsonNode first(JsonNode row, String... fields) {
        if (row == null || !row.isObject()) {
            return null;
        }
        for (String field : fields) {
            JsonNode node = row.get(field);
            if (node != null && !node.isNull()) {
                return node;
            }
        }
        return null;
    }

    private static void putText(ObjectNode target, String field, JsonNode node) {
        String value = FoncierGeoService.text(node);
        if (StringUtils.hasText(value)) {
            target.put(field, value);
        }
    }

    private static void putNumber(ObjectNode target, String field, JsonNode node) {
        if (node == null || node.isNull()) {
            return;
        }
        if (node.isNumber()) {
            target.put(field, node.asDouble());
        }
    }

    private static void putInsee(ObjectNode target, JsonNode node) {
        String raw = FoncierGeoService.text(node);
        if (!StringUtils.hasText(raw)) {
            return;
        }
        String digits = raw.replaceAll("\\D", "");
        if (digits.isEmpty()) {
            target.put("insee", raw);
            return;
        }
        target.put("insee", digits.length() >= 5 ? digits.substring(0, 5) : "0".repeat(5 - digits.length()) + digits);
    }

    private static String trimBase(String base) {
        if (!StringUtils.hasText(base)) {
            return "https://api.regroupe-immo.fr";
        }
        return base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
    }

    private record CursorSlot(String cursor, long at) {
    }
}
