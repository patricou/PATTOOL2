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
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Fluximmo listings — API key stays server-side.
 */
@Service
public class FoncierFluximmoProxyService {

    private static final Logger log = LoggerFactory.getLogger(FoncierFluximmoProxyService.class);
    private static final String USER_AGENT = "PatTool/1.0 (foncier; https://www.patrickdeschamps.com)";
    private static final int PAGE_SIZE = 20;
    private static final long CURSOR_TTL_MS = 10 * 60 * 1000L;

    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;
    private final FoncierGeoService geoService;
    private final Map<String, CursorSlot> cursors = new ConcurrentHashMap<>();

    @Value("${app.foncier.fluximmo.api-base:https://api.flux.immo}")
    private String apiBase;

    @Value("${app.foncier.fluximmo.api-key:}")
    private String apiKey;

    public FoncierFluximmoProxyService(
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
        ObjectNode payload = buildPayload(query, type, priceMin, priceMax, surfaceMin, surfaceMax, codeInsee, radiusKm);
        JsonNode location = payload.path("search").path("filterProperty").path("location");
        if (!location.isArray() || location.size() == 0) {
            return emptyPage(p);
        }
        String fingerprint = payload.toString();
        String cursor = cursorFor(fingerprint, p);
        if (p > 1 && !StringUtils.hasText(cursor)) {
            cursor = walkToPage(payload, fingerprint, p);
        }
        if (p > 1 && !StringUtils.hasText(cursor)) {
            return emptyPage(p);
        }
        if (StringUtils.hasText(cursor)) {
            payload.put("searchAfterHash", cursor);
        }
        JsonNode raw = postJson(URI.create(trimBase(apiBase) + "/v2/protected/properties/search"), payload, "listings");
        JsonNode mapped = mapListings(p, raw);
        rememberCursor(fingerprint, p, searchAfterHash(raw));
        return mapped;
    }

    private String walkToPage(ObjectNode payload, String fingerprint, int page) {
        String cursor = null;
        for (int i = 1; i < page; i++) {
            ObjectNode step = payload.deepCopy();
            if (StringUtils.hasText(cursor)) {
                step.put("searchAfterHash", cursor);
            } else {
                step.remove("searchAfterHash");
            }
            JsonNode raw = postJson(URI.create(trimBase(apiBase) + "/v2/protected/properties/search"), step, "listings-walk");
            cursor = searchAfterHash(raw);
            rememberCursor(fingerprint, i, cursor);
            if (!StringUtils.hasText(cursor)) {
                return "";
            }
        }
        return cursor == null ? "" : cursor;
    }

    private ObjectNode buildPayload(
            String query,
            String type,
            Integer priceMin,
            Integer priceMax,
            Integer surfaceMin,
            Integer surfaceMax,
            String codeInsee,
            Integer radiusKm) {
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("size", PAGE_SIZE);
        payload.put("sortBy", "FIRST_SEEN_AT");
        payload.put("orderBy", "DESC");
        ObjectNode search = payload.putObject("search");
        ObjectNode filter = search.putObject("filterProperty");
        ArrayNode location = filter.putArray("location");
        applyPlace(location, query, codeInsee, radiusKm);
        String mappedType = mapType(type);
        if (StringUtils.hasText(mappedType)) {
            filter.putArray("type").add(mappedType);
        }
        filter.putArray("offer").addObject().put("type", "OFFER_BUY");
        filter.putObject("meta").put("isTotallyOffline", false);
        if ((priceMin != null && priceMin > 0) || (priceMax != null && priceMax > 0)) {
            ObjectNode value = filter.putObject("price").putObject("latest").putObject("value");
            if (priceMin != null && priceMin > 0) {
                value.put("min", priceMin);
            }
            if (priceMax != null && priceMax > 0) {
                value.put("max", priceMax);
            }
        }
        if ((surfaceMin != null && surfaceMin > 0) || (surfaceMax != null && surfaceMax > 0)) {
            ObjectNode total = filter.putObject("habitation").putObject("surface").putObject("total");
            if (surfaceMin != null && surfaceMin > 0) {
                total.put("min", surfaceMin);
            }
            if (surfaceMax != null && surfaceMax > 0) {
                total.put("max", surfaceMax);
            }
        }
        return payload;
    }

    private void applyPlace(ArrayNode location, String query, String codeInsee, Integer radiusKm) {
        int radius = FoncierGeoService.clampRadiusKm(radiusKm);
        if (radius > 0) {
            ObjectNode center = geoService.centerOf(codeInsee, query);
            if (center != null && center.has("lat") && center.has("lon")) {
                ObjectNode zone = location.addObject();
                ObjectNode distance = zone.putObject("locationCoordinate").putObject("location").putObject("geoDistance");
                ObjectNode pin = distance.putObject("pin");
                pin.put("lat", center.get("lat").asDouble());
                pin.put("lon", center.get("lon").asDouble());
                distance.put("distanceKm", radius);
                return;
            }
        }
        if (StringUtils.hasText(codeInsee) && codeInsee.trim().matches("\\d{5}")) {
            location.addObject().put("inseeCode", codeInsee.trim());
            return;
        }
        if (!StringUtils.hasText(query)) {
            return;
        }
        String trimmed = query.trim();
        if (trimmed.matches("\\d{5}")) {
            location.addObject().put("postalCode", trimmed);
            return;
        }
        ObjectNode commune = geoService.resolveCommune(trimmed);
        if (commune != null) {
            String insee = FoncierGeoService.text(commune.get("code"));
            if (StringUtils.hasText(insee)) {
                location.addObject().put("inseeCode", insee);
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
        JsonNode data = raw == null ? null : raw.get("data");
        JsonNode list = data != null && data.isObject() ? data.get("items") : null;
        if (list == null || !list.isArray()) {
            log.warn("Fluximmo listings: unexpected payload");
            root.put("hasNext", false);
            return root;
        }
        for (JsonNode row : list) {
            ObjectNode item = mapProperty(row);
            if (item != null) {
                items.add(item);
            }
        }
        int count = data.has("count") && data.get("count").canConvertToInt()
                ? data.get("count").asInt()
                : items.size();
        if (count < items.size()) {
            count = items.size();
        }
        root.put("count", count);
        root.put("hasNext", StringUtils.hasText(searchAfterHash(raw)));
        log.info("Fluximmo listings: mapped={} total={}", items.size(), count);
        return root;
    }

    private ObjectNode mapProperty(JsonNode row) {
        if (row == null || !row.isObject()) {
            return null;
        }
        ObjectNode item = objectMapper.createObjectNode();
        putText(item, "id", row.get("flxId"));
        putText(item, "title", row.get("title"));
        JsonNode price = row.path("price").path("latest");
        if (!price.isObject()) {
            price = row.path("price").path("initial");
        }
        putNumber(item, "price", price.get("value"));
        putNumber(item, "pricePerM2", price.get("valuePerArea"));
        JsonNode habitation = row.get("habitation");
        if (habitation != null && habitation.isObject()) {
            putNumber(item, "surface", habitation.path("surface").get("total"));
            putNumber(item, "rooms", habitation.get("roomCount"));
            putNumber(item, "bedrooms", habitation.get("bedroomCount"));
            String dpe = energyLetter(habitation.path("climate").get("epcEnergy"));
            if (StringUtils.hasText(dpe)) {
                item.put("dpe", dpe);
            }
        }
        JsonNode land = row.get("land");
        if (land != null && land.isObject()) {
            putNumber(item, "landSurface", first(land, "surface", "total"));
        }
        item.put("type", typeLabel(row.get("type")));
        JsonNode location = row.get("location");
        String cityName = "";
        String zip = "";
        if (location != null && location.isObject()) {
            putText(item, "city", location.get("city"));
            putText(item, "zipcode", location.get("postalCode"));
            putInsee(item, location.get("inseeCode"));
            cityName = FoncierGeoService.text(item.get("city"));
            zip = FoncierGeoService.text(item.get("zipcode"));
            geoService.copyCoordinates(item, location.get("locationCoordinate"));
            geoService.copyCoordinates(item, location);
        }
        JsonNode advert = preferredAdvert(row.get("adverts"));
        if (advert != null) {
            JsonNode source = advert.get("source");
            if (source != null && source.isObject()) {
                putText(item, "url", source.get("url"));
                putText(item, "source", source.get("website"));
            }
            if (!item.has("title")) {
                putText(item, "title", advert.get("title"));
            }
            JsonNode seller = advert.get("seller");
            String sellerName = seller != null && seller.isObject() ? FoncierGeoService.text(seller.get("name")) : "";
            String sellerType = "";
            if (advert.path("isPro").isBoolean() && !advert.path("isPro").asBoolean()) {
                sellerType = "private";
            } else if (seller != null && seller.isObject()) {
                String rawType = FoncierGeoService.text(seller.get("type")).toUpperCase(Locale.ROOT);
                sellerType = rawType.contains("AGENCY") || rawType.contains("NETWORK") || advert.path("isPro").asBoolean(false)
                        ? "agency"
                        : "";
            }
            FoncierListingMeta.putOffer(
                    item,
                    FoncierListingMeta.usableSeller(sellerName),
                    sellerType,
                    "",
                    advert.get("firstSeenAt"),
                    row.path("meta").get("firstSeenAt"));
        } else {
            FoncierListingMeta.putPublishedAt(item, row.path("meta").get("firstSeenAt"), row.path("meta").get("lastSeenAt"));
        }
        if (!item.has("url") && price.isObject()) {
            putText(item, "url", price.path("source").get("url"));
            if (!item.has("source")) {
                putText(item, "source", price.path("source").get("website"));
            }
        }
        putPhoto(item, row, advert);
        String place = (StringUtils.hasText(zip) ? zip + " " : "") + cityName;
        geoService.applyCoordinates(item, row, place, zip);
        if (!item.has("title") && !item.has("price") && !item.has("city")) {
            return null;
        }
        return item;
    }

    private static JsonNode preferredAdvert(JsonNode adverts) {
        if (adverts == null || !adverts.isArray() || adverts.size() == 0) {
            return null;
        }
        JsonNode fallback = null;
        for (JsonNode advert : adverts) {
            if (advert == null || !advert.isObject()) {
                continue;
            }
            if (fallback == null) {
                fallback = advert;
            }
            if (advert.path("isOnline").asBoolean(false) && StringUtils.hasText(FoncierGeoService.text(advert.path("source").get("url")))) {
                return advert;
            }
        }
        return fallback;
    }

    private static void putPhoto(ObjectNode item, JsonNode row, JsonNode advert) {
        JsonNode photo = firstImage(row == null ? null : row.get("medias"));
        if (photo == null && advert != null) {
            photo = firstImage(advert.get("medias"));
        }
        putText(item, "photo", photo);
    }

    private static JsonNode firstImage(JsonNode medias) {
        if (medias == null || !medias.isObject()) {
            return null;
        }
        JsonNode images = medias.get("images");
        if (images != null && images.isArray() && images.size() > 0) {
            JsonNode first = images.get(0);
            if (first != null && first.isObject()) {
                return first.get("url");
            }
            return first;
        }
        return null;
    }

    private JsonNode postJson(URI uri, JsonNode body, String label) {
        HttpHeaders headers = new HttpHeaders();
        headers.set("Accept", "application/json");
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("User-Agent", USER_AGENT);
        headers.set("x-api-key", apiKey);
        try {
            ResponseEntity<String> response = restTemplate.exchange(
                    uri, HttpMethod.POST, new HttpEntity<>(objectMapper.writeValueAsString(body), headers), String.class);
            if (!response.getStatusCode().is2xxSuccessful() || !StringUtils.hasText(response.getBody())) {
                log.warn("Fluximmo {} failed: HTTP {}", label, response.getStatusCode());
                return null;
            }
            return objectMapper.readTree(response.getBody());
        } catch (HttpStatusCodeException ex) {
            int status = ex.getStatusCode().value();
            String responseBody = ex.getResponseBodyAsString();
            log.warn("Fluximmo {} HTTP {}: {}", label, status, ex.getStatusText());
            if (status == 401) {
                throw new IllegalStateException("invalid_key");
            }
            if (status == 402 || containsCreditError(responseBody)) {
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
            log.warn("Fluximmo {} error: {}", label, ex.getMessage());
            return null;
        } catch (IllegalStateException ex) {
            throw ex;
        } catch (Exception ex) {
            log.warn("Fluximmo {} parse error: {}", label, ex.getMessage());
            return null;
        }
    }

    private static boolean containsCreditError(String body) {
        if (!StringUtils.hasText(body)) {
            return false;
        }
        String lower = body.toLowerCase(Locale.ROOT);
        return lower.contains("insufficient_credits") || lower.contains("overage_cap_reached")
                || lower.contains("no_active_subscription");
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

    private static String searchAfterHash(JsonNode raw) {
        if (raw == null || !raw.isObject()) {
            return "";
        }
        JsonNode data = raw.get("data");
        if (data != null && data.isObject()) {
            return FoncierGeoService.text(data.get("searchAfterHash"));
        }
        return FoncierGeoService.text(raw.get("searchAfterHash"));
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
            case "appartement", "apartment", "0" -> "CLASS_FLAT";
            case "maison", "house", "1" -> "CLASS_HOUSE";
            case "terrain", "land", "5" -> "CLASS_LAND";
            default -> "";
        };
    }

    private static String typeLabel(JsonNode node) {
        String raw = FoncierGeoService.text(node).toUpperCase(Locale.ROOT);
        return switch (raw) {
            case "CLASS_FLAT" -> "Appartement";
            case "CLASS_HOUSE" -> "Maison";
            case "CLASS_LAND" -> "Terrain";
            case "CLASS_BUILDING" -> "Immeuble";
            case "CLASS_PARKING" -> "Parking";
            case "CLASS_OFFICE" -> "Bureau";
            case "CLASS_SHOP", "CLASS_PREMISES" -> "Commerce";
            default -> raw.startsWith("CLASS_") ? raw.substring(6).toLowerCase(Locale.ROOT) : raw;
        };
    }

    private static String energyLetter(JsonNode node) {
        String raw = FoncierGeoService.text(node).toUpperCase(Locale.ROOT);
        if (raw.startsWith("ENERGY_CLASSIFICATION_") && raw.length() > 22) {
            return raw.substring(22, 23);
        }
        return raw.length() == 1 ? raw : "";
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
            return;
        }
        if (node.isTextual()) {
            try {
                target.put(field, Double.parseDouble(node.asText().replace(" ", "").replace(",", ".")));
            } catch (NumberFormatException ignored) {
                // skip
            }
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
            return "https://api.flux.immo";
        }
        return base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
    }

    private record CursorSlot(String cursor, long at) {
    }
}
