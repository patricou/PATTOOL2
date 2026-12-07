package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.pat.config.RestTemplateConfig;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpServerErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;
import uk.me.g4dpz.satellite.GroundStationPosition;
import uk.me.g4dpz.satellite.SatPos;
import uk.me.g4dpz.satellite.Satellite;
import uk.me.g4dpz.satellite.SatelliteFactory;
import uk.me.g4dpz.satellite.TLE;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/**
 * Proxies fixed allow-listed globe imagery URLs (Three.js sample textures, NASA BMNG, NASA GIBS WMS),
 * optional Natural Earth boundary GeoJSON and ISS position feeds —
 * browsers call PatTool only, not upstream hosts directly.
 */
@Service
public class GlobeProxyService {

    private static final Logger log = LoggerFactory.getLogger(GlobeProxyService.class);
    private static final int MAX_BYTES_TEXTURE = 14 * 1024 * 1024;
    private static final int MAX_BYTES_GEOJSON = 5 * 1024 * 1024;
    private static final int MAX_BYTES_ISS_FEED = 32 * 1024;
    private static final String UA = "PATTOOL-GlobeProxy/1.0";

    private static final Map<PlanetTextureAsset, String> THREE_JS_PLANET_URLS;

    static {
        String base = "https://threejs.org/examples/textures/planets/";
        THREE_JS_PLANET_URLS = new EnumMap<>(PlanetTextureAsset.class);
        THREE_JS_PLANET_URLS.put(PlanetTextureAsset.ATMOS, base + "earth_atmos_2048.jpg");
        THREE_JS_PLANET_URLS.put(PlanetTextureAsset.SPECULAR, base + "earth_specular_2048.jpg");
        THREE_JS_PLANET_URLS.put(PlanetTextureAsset.NORMAL, base + "earth_normal_2048.jpg");
        THREE_JS_PLANET_URLS.put(PlanetTextureAsset.CLOUDS, base + "earth_clouds_1024.png");
    }

    /**
     * Blue Marble Next Generation with topography (5400×2700).
     * eoimages.gsfc.nasa.gov often connect-times-out from this host.
     */
    private static final String NASA_BMNG_JPG =
            "https://eoimages.gsfc.nasa.gov/images/imagerecords/73000/73909/world.topo.bathy.200412.3x5400x2700.jpg";

    /**
     * Equirectangular day maps used when NASA is unreachable.
     * jsDelivr / unpkg serve the three-globe Blue Marble; Three.js atmos is the last resort.
     */
    private static final List<String> SATELLITE_BASEMAP_MIRRORS = List.of(
            "https://cdn.jsdelivr.net/npm/three-globe@2.45.0/example/img/earth-blue-marble.jpg",
            "https://unpkg.com/three-globe@2.45.0/example/img/earth-blue-marble.jpg",
            "https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg");

    /** One NASA timeout opens this skip window so later globe loads do not each wait on connect. */
    private static final long NASA_BMNG_CIRCUIT_MS = 30 * 60_000L;

    /** Public-domain land-boundary linework (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_BOUNDARIES_LAND_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_boundary_lines_land.geojson";

    /** Shoreline linework coast / land-ocean boundary (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_COASTLINE_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_coastline.geojson";

    /** Admin-0 country polygons with {@code LABEL_X}/{@code LABEL_Y} and multilingual names (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_ADMIN_0_COUNTRIES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_countries.geojson";

    /** Equator, tropics, polar circles (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_GEOGRAPHIC_LINES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_geographic_lines.geojson";

    /** Rivers / lake centerlines (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_RIVERS_LAKE_CENTERLINES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_rivers_lake_centerlines.geojson";

    /** Rivers / lake centerlines (Natural Earth 50m; much richer than 110m, under {@link #MAX_BYTES_GEOJSON}). */
    private static final String NATURAL_EARTH_50M_RIVERS_LAKE_CENTERLINES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_rivers_lake_centerlines.geojson";

    /** Lake polygons (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_LAKES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_lakes.geojson";

    /** Lake polygons (Natural Earth 10m; incl. Léman et lacs régionaux — sous {@link #MAX_BYTES_GEOJSON}). */
    private static final String NATURAL_EARTH_10M_LAKES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_lakes.geojson";

    /** Glaciers / ice sheets (Natural Earth 110m). */
    private static final String NATURAL_EARTH_110M_GLACIATED_AREAS_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_glaciated_areas.geojson";

    /** City / town points (Natural Earth 110m simplified). */
    private static final String NATURAL_EARTH_110M_POPULATED_PLACES_SIMPLE_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_populated_places_simple.geojson";

    /** No IANA 110m release : use 10m time zones (under {@link #MAX_BYTES_GEOJSON}). */
    private static final String NATURAL_EARTH_10M_TIME_ZONES_GEOJSON =
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_time_zones.geojson";

    private static final String OPEN_NOTIFY_ISS_NOW_JSON = "https://api.open-notify.org/iss-now.json";

    /** Upcoming visible passes for a ground observer (lat/lon in degrees, alt in metres). */
    private static final String OPEN_NOTIFY_ISS_PASS_JSON = "https://api.open-notify.org/iss-pass.json";

    /** ISS pass predictions (often more reachable than Open Notify). */
    private static final String CDN_SPACE_ISS_PASSES_JSON = "https://iss.cdnspace.ca/api/passes";

    /** NORAD 25544 = ISS ; JSON with {@code latitude} / {@code longitude} (degrees). */
    private static final int ISS_NORAD_ID = 25544;
    private static final String WHERE_THE_ISS_AT_ISS_JSON = "https://api.wheretheiss.at/v1/satellites/25544";

    /** ISS ground-track forecast (SGP4 via WhereTheISS.at), up to 10 timestamps per request. */
    private static final String WHERE_THE_ISS_AT_ISS_POSITIONS =
            "https://api.wheretheiss.at/v1/satellites/25544/positions";

    /**
     * CelesTrak GP/TLE for a NORAD catalog number (FORMAT=TLE → name + 2 lines).
     * Used as last resort — celestrak.org is often unreachable (connect timeout).
     */
    private static final String CELESTRAK_TLE_BY_CATNR =
            "https://celestrak.org/NORAD/elements/gp.php?CATNR=%d&FORMAT=TLE";

    /**
     * CelesTrak GP cache, one NORAD id per request (3-line TLE).
     * Tried first: celestrak.org often connect-times-out from this host, and
     * tle.ivanstanojevic.me frequently answers 508.
     */
    private static final String RETLECTOR_TLE_BY_CATNR = "https://retlector.eu/%d/tle";

    /** Public TLE JSON by NORAD id (browser UA required; covers Hubble / Sentinel / Landsat). */
    private static final String IVAN_TLE_BY_CATNR =
            "https://tle.ivanstanojevic.me/api/tle/%d";

    /** SatNOGS DB TLE JSON (subset of amateur / well-known sats). */
    private static final String SATNOGS_TLE_BY_CATNR =
            "https://db.satnogs.org/api/tle/?format=json&norad_cat_id=%d";

    /**
     * Some TLE hosts (mod_security) reject a short custom User-Agent with HTTP 406.
     * Identify as a normal browser; PATTOOL is still the server-side proxy.
     */
    private static final String TLE_CLIENT_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    /**
     * Allowlisted NORAD IDs for the multi-satellite TLE proxy (astro compass).
     * Keep in sync with the frontend {@code ASTRO_SATELLITES} catalog.
     */
    private static final Set<Integer> ALLOWED_SATELLITE_NORAD_IDS = Set.of(
            25544, // ISS
            48274, // Tiangong / CSS (Tianhe)
            20580, // Hubble
            50463, // James Webb
            25994, // Terra
            27424, // Aqua
            39084, // Landsat 8
            49260, // Landsat 9
            40697, // Sentinel-2A
            42063, // Sentinel-2B
            43013, // NOAA-20
            54226, // NOAA-21
            37849, // Suomi NPP
            28376, // Aura
            39634, // Sentinel-1A
            62261, // Sentinel-1C
            60989, // Sentinel-2C
            41335, // Sentinel-3A
            43437, // Sentinel-3B
            42969, // Sentinel-5P
            46984, // Sentinel-6 Michael Freilich
            38771, // MetOp-B
            43689, // MetOp-C
            39574, // GPM Core
            28485, // Swift
            33053, // Fermi
            43435, // TESS
            25867, // Chandra
            25989, // XMM-Newton
            57800, // XRISM
            33591, // NOAA-19
            41866, // GOES-16
            40732, // Meteosat-11
            54743, // MTG-I1 / Meteosat-12
            41836, // Himawari-9
            38012, // Pléiades 1A
            38755, // SPOT-6
            54754, // SWOT
            40376, // SMAP
            43613, // ICESat-2
            40059, // OCO-2
            53807, // BlueWalker 3
            44624, // Eutelsat 5 West B
            54048  // Hotbird 13F
            // Astra 19.2°E uses a fixed GEO slot (no TLE). Starlink uses the group endpoint.
            // Euclid / Gaia are Sun–Earth L2 (no useful TLE).
    );

    private static final String CELESTRAK_TLE_STARLINK =
            "https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=TLE";

    /**
     * Daily CelesTrak Starlink TLE mirror (GitHub). Used first because celestrak.org
     * often connect-times-out from this host.
     */
    private static final String STARLINK_TLE_GITHUB_MIRROR =
            "https://raw.githubusercontent.com/satvisorcom/satvisor-data/master/celestrak/tle/starlink.tle";

    private static final long ISS_NOW_MEMORY_CACHE_MS = 3_000L;
    /** Last good sample if every live source and the TLE propagator fail. */
    private static final long ISS_NOW_STALE_MAX_MS = 30 * 60_000L;
    /**
     * WhereTheISS.at and Open Notify often black-hole TCP from this host.
     * One timeout skips both JSON feeds so a globe refresh is not a 20 s stall.
     */
    private static final long ISS_JSON_CIRCUIT_MS = 10 * 60_000L;
    /** GM (km³/s²) for a circular-orbit speed when the propagator has no velocity vector. */
    private static final double EARTH_MU_KM3_S2 = 398600.4418;
    private static final double EARTH_RADIUS_KM = 6378.137;
    /** Observer is unused for the sub-satellite point; lat/lon come from the ECI state. */
    private static final GroundStationPosition ISS_PROPAGATION_OBSERVER =
            new GroundStationPosition(0.0, 0.0, 0.0);
    private static final long SAT_TLE_MEMORY_CACHE_MS = 3_600_000L; // 1 h
    /** SGP4 stays usable for many hours; serve this if live TLE hosts fail. */
    private static final long SAT_TLE_STALE_MAX_MS = 24 * 3_600_000L;
    /** Avoid repeating Ivan → SatNOGS → CelesTrak on every compass tick after a miss. */
    private static final long SAT_TLE_FAIL_BACKOFF_MS = 120_000L;
    /** celestrak.org/com often black-holes TCP; one timeout opens this skip window. */
    private static final long CELESTRAK_CIRCUIT_MS = 30 * 60_000L;
    /** ReTLEctor host failure (timeout / 5xx) — short skip so other sats don't each wait out the connect timeout. */
    private static final long RETLECTOR_CIRCUIT_MS = 2 * 60_000L;
    private static final long SAT_TLE_GROUP_CACHE_MS = 3_600_000L;
    private static final int MAX_BYTES_SAT_TLE = 16_384;
    private static final int MAX_BYTES_SAT_TLE_GROUP = 3 * 1024 * 1024;

    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;
    private final IssTraceService issTraceService;
    private volatile IssNowMemoryCache issNowMemoryCache;
    private volatile SatTleMemoryCache starlinkTleCache;
    private final ConcurrentHashMap<Integer, SatTleMemoryCache> satTleMemoryCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, Long> satTleFailUntilMs = new ConcurrentHashMap<>();
    private final AtomicLong celestrakSkipUntilMs = new AtomicLong(0);
    private final AtomicBoolean celestrakAttemptInFlight = new AtomicBoolean(false);
    private final AtomicLong retlectorSkipUntilMs = new AtomicLong(0);
    private final AtomicLong issJsonSkipUntilMs = new AtomicLong(0);
    private final Object issNowLock = new Object();
    /** Short timeouts: a dead ISS JSON host must not hold a Tomcat thread for the shared 10 s. */
    private final RestTemplate issPositionRestTemplate = buildIssPositionRestTemplate();
    private final AtomicLong nasaBmngSkipUntilMs = new AtomicLong(0);
    /** Short connect timeout: a dead NASA host must not block a Tomcat thread for the shared 10 s. */
    private final RestTemplate nasaBmngRestTemplate = buildNasaBmngRestTemplate();
    /** BMNG and Three.js planet maps are static; avoid re-downloading NASA / threejs.org on every page open. */
    private static final long STATIC_GLOBE_IMAGE_CACHE_MS = 12L * 60L * 60L * 1000L;
    private final ConcurrentHashMap<String, CachedGlobeImage> staticGlobeImageCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Object> staticGlobeImageLocks = new ConcurrentHashMap<>();

    public GlobeProxyService(
            @Qualifier(RestTemplateConfig.GLOBE_PROXY_REST_TEMPLATE) RestTemplate globeProxyRestTemplate,
            ObjectMapper objectMapper,
            IssTraceService issTraceService) {
        this.restTemplate = globeProxyRestTemplate;
        this.objectMapper = objectMapper;
        this.issTraceService = issTraceService;
    }

    private record IssNowMemoryCache(byte[] payload, long fetchedAtMs) {
        boolean isFresh(long maxAgeMs) {
            return fetchedAtMs > 0 && System.currentTimeMillis() - fetchedAtMs <= maxAgeMs;
        }
    }

    private record SatTleMemoryCache(byte[] payload, long fetchedAtMs) {
        boolean isFresh(long maxAgeMs) {
            return fetchedAtMs > 0 && System.currentTimeMillis() - fetchedAtMs <= maxAgeMs;
        }
    }

    public enum PlanetTextureAsset {
        ATMOS(MediaType.IMAGE_JPEG),
        SPECULAR(MediaType.IMAGE_JPEG),
        NORMAL(MediaType.IMAGE_JPEG),
        CLOUDS(MediaType.IMAGE_PNG);

        private final MediaType mediaType;

        PlanetTextureAsset(MediaType mediaType) {
            this.mediaType = mediaType;
        }

        public MediaType getMediaType() {
            return mediaType;
        }

        public static PlanetTextureAsset fromPath(String name) {
            if (name == null) {
                return null;
            }
            switch (name.trim().toLowerCase()) {
                case "atmos":
                    return ATMOS;
                case "specular":
                    return SPECULAR;
                case "normal":
                    return NORMAL;
                case "clouds":
                    return CLOUDS;
                default:
                    return null;
            }
        }
    }

    public record FetchedImage(byte[] body, MediaType contentType) {}

    private record CachedGlobeImage(byte[] body, MediaType contentType, long fetchedAtMs) {
        boolean isFresh(long maxAgeMs) {
            return fetchedAtMs > 0 && System.currentTimeMillis() - fetchedAtMs <= maxAgeMs;
        }
    }

    public FetchedImage fetchThreeJsPlanetTexture(PlanetTextureAsset asset) {
        String url = THREE_JS_PLANET_URLS.get(asset);
        if (url == null) {
            throw new IllegalArgumentException("Unknown planet texture asset");
        }
        return fetchStaticGlobeImage("planet:" + asset.name(), () -> {
            byte[] bytes = fetchBytes(url, MAX_BYTES_TEXTURE);
            return new FetchedImage(bytes, asset.getMediaType());
        });
    }

    /**
     * Satellite day map. Prefers the NASA Blue Marble JPEG, then public CDN mirrors.
     * A connect timeout to eoimages.gsfc.nasa.gov opens a skip window and does not fail the request.
     */
    public FetchedImage fetchSatelliteBasemap() {
        return fetchStaticGlobeImage("bmng", this::loadSatelliteBasemap);
    }

    private FetchedImage loadSatelliteBasemap() {
        byte[] nasa = tryNasaBmng();
        if (nasa != null) {
            return new FetchedImage(nasa, MediaType.IMAGE_JPEG);
        }
        Exception last = null;
        for (String url : SATELLITE_BASEMAP_MIRRORS) {
            try {
                byte[] bytes = fetchBytes(url, MAX_BYTES_TEXTURE, false);
                if (!isJpeg(bytes)) {
                    throw new IllegalStateException("Mirror payload is not a JPEG");
                }
                log.info("Globe satellite basemap served from mirror {}", url);
                return new FetchedImage(bytes, MediaType.IMAGE_JPEG);
            } catch (Exception e) {
                last = e;
                log.debug("Globe satellite basemap mirror failed for {}: {}", url, e.getMessage());
            }
        }
        throw new IllegalStateException(
                "Satellite basemap unavailable",
                last);
    }

    /**
     * NASA BMNG with a 3 s connect timeout. Any failure (timeout, HTTP, bad payload) opens the circuit
     * and returns null so the caller can use a mirror immediately.
     */
    private byte[] tryNasaBmng() {
        if (System.currentTimeMillis() < nasaBmngSkipUntilMs.get()) {
            return null;
        }
        try {
            byte[] bytes = fetchBytes(nasaBmngRestTemplate, NASA_BMNG_JPG, MAX_BYTES_TEXTURE, false, UA, "image/jpeg");
            if (!isJpeg(bytes)) {
                throw new IllegalStateException("NASA BMNG payload is not a JPEG");
            }
            return bytes;
        } catch (Exception e) {
            nasaBmngSkipUntilMs.set(System.currentTimeMillis() + NASA_BMNG_CIRCUIT_MS);
            log.warn(
                    "Globe BMNG NASA unreachable ({}), skipping for {} min and using a mirror",
                    e.getMessage(),
                    NASA_BMNG_CIRCUIT_MS / 60_000L);
            return null;
        }
    }

    private static RestTemplate buildNasaBmngRestTemplate() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(25));
        return new RestTemplate(factory);
    }

    private static RestTemplate buildIssPositionRestTemplate() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(4));
        return new RestTemplate(factory);
    }

    private static boolean isJpeg(byte[] body) {
        return body != null
                && body.length > 2
                && (body[0] & 0xFF) == 0xFF
                && (body[1] & 0xFF) == 0xD8;
    }

    private FetchedImage fetchStaticGlobeImage(String cacheKey, Supplier<FetchedImage> loader) {
        CachedGlobeImage cached = staticGlobeImageCache.get(cacheKey);
        if (cached != null && cached.isFresh(STATIC_GLOBE_IMAGE_CACHE_MS)) {
            return new FetchedImage(cached.body(), cached.contentType());
        }
        Object lock = staticGlobeImageLocks.computeIfAbsent(cacheKey, key -> new Object());
        synchronized (lock) {
            cached = staticGlobeImageCache.get(cacheKey);
            if (cached != null && cached.isFresh(STATIC_GLOBE_IMAGE_CACHE_MS)) {
                return new FetchedImage(cached.body(), cached.contentType());
            }
            try {
                FetchedImage fresh = loader.get();
                staticGlobeImageCache.put(
                        cacheKey,
                        new CachedGlobeImage(fresh.body(), fresh.contentType(), System.currentTimeMillis()));
                return fresh;
            } catch (RuntimeException e) {
                if (cached != null && cached.body() != null && cached.body().length > 0) {
                    log.info("Globe image {} upstream failed; serving stale cache.", cacheKey);
                    return new FetchedImage(cached.body(), cached.contentType());
                }
                throw e;
            }
        }
    }

    /**
     * NASA GIBS WMS true-colour composite (VIIRS SNPP), EPSG:4326 plate carrée.
     *
     * @param dateIso optional {@code yyyy-MM-dd} (UTC calendar day). If null or invalid, defaults to yesterday UTC.
     */
    public FetchedImage fetchGibsViirsOverlay(String dateIso) {
        LocalDate d = parseOrYesterday(dateIso);
        String time = d.format(DateTimeFormatter.ISO_LOCAL_DATE);
        String url = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi"
                + "?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap"
                + "&LAYERS=VIIRS_SNPP_CorrectedReflectance_TrueColor"
                + "&STYLES="
                + "&SRS=EPSG:4326"
                + "&BBOX=-180,-90,180,90"
                + "&WIDTH=2048&HEIGHT=1024"
                + "&FORMAT=image/jpeg"
                + "&TIME=" + time;
        byte[] bytes = fetchBytes(url, MAX_BYTES_TEXTURE);
        return new FetchedImage(bytes, MediaType.IMAGE_JPEG);
    }

    /** Natural Earth 110m administrative boundary lines (land), UTF-8 GeoJSON. */
    public byte[] fetchNaturalEarth110mLandBoundaryGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_BOUNDARIES_LAND_GEOJSON, MAX_BYTES_GEOJSON);
    }

    /** Natural Earth 110m coastline (land-ocean boundary), UTF-8 GeoJSON. */
    public byte[] fetchNaturalEarth110mCoastlineGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_COASTLINE_GEOJSON, MAX_BYTES_GEOJSON);
    }

    /** Natural Earth admin-0 countries polygons with label coordinates; UTF-8 GeoJSON (under proxy size cap). */
    public byte[] fetchNaturalEarth110mAdmin0CountriesGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_ADMIN_0_COUNTRIES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth110mGeographicLinesGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_GEOGRAPHIC_LINES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth110mRiversLakeCenterlinesGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_RIVERS_LAKE_CENTERLINES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    /** Hydrology linework at 1:50m scale (many more rivers than 110m). */
    public byte[] fetchNaturalEarth50mRiversLakeCenterlinesGeoJson() {
        return fetchBytes(NATURAL_EARTH_50M_RIVERS_LAKE_CENTERLINES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth110mLakesGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_LAKES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth10mLakesGeoJson() {
        return fetchBytes(NATURAL_EARTH_10M_LAKES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth110mGlaciatedAreasGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_GLACIATED_AREAS_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth110mPopulatedPlacesSimpleGeoJson() {
        return fetchBytes(NATURAL_EARTH_110M_POPULATED_PLACES_SIMPLE_GEOJSON, MAX_BYTES_GEOJSON);
    }

    public byte[] fetchNaturalEarth10mTimeZonesGeoJson() {
        return fetchBytes(NATURAL_EARTH_10M_TIME_ZONES_GEOJSON, MAX_BYTES_GEOJSON);
    }

    /**
     * ISS pass predictions in Open Notify shape ({@code message}, {@code request}, {@code response[]}).
     * Tries CDN Space first ; if it fails, Open Notify {@code iss-pass.json}.
     *
     * @param passCount number of passes requested (clamped 1–15)
     * @param altitudeMeters observer altitude in metres (0 if unknown)
     */
    public byte[] fetchOpenNotifyIssPasses(double lat, double lon, int passCount, double altitudeMeters) {
        if (!Double.isFinite(lat) || Math.abs(lat) > 90.0) {
            throw new IllegalArgumentException("Latitude out of range: " + lat);
        }
        if (!Double.isFinite(lon) || Math.abs(lon) > 180.0) {
            throw new IllegalArgumentException("Longitude out of range: " + lon);
        }
        int n = Math.max(1, Math.min(passCount, 15));
        double alt = altitudeMeters;
        if (!Double.isFinite(alt) || alt < 0.0 || alt > 10_000.0) {
            alt = 0.0;
        }
        try {
            int days = Math.min(30, Math.max(5, n * 3));
            String cdnUrl = CDN_SPACE_ISS_PASSES_JSON
                    + "?lat=" + String.format(Locale.US, "%.6f", lat)
                    + "&lon=" + String.format(Locale.US, "%.6f", lon)
                    + "&alt=" + String.format(Locale.US, "%.0f", alt)
                    + "&days=" + days;
            byte[] cdnPayload = fetchBytes(cdnUrl, MAX_BYTES_ISS_FEED);
            try {
                return mapCdnSpacePassesToOpenNotifyJson(cdnPayload, lat, lon, n, alt);
            } catch (IllegalStateException mapEx) {
                throw mapEx;
            } catch (Exception mapEx) {
                throw new IllegalStateException("CDN Space passes mapping failed: " + mapEx.getMessage(), mapEx);
            }
        } catch (IllegalStateException primary) {
            log.info("Globe ISS passes: cdnspace failed ({}); trying Open Notify.", primary.getMessage());
            try {
                String openNotifyUrl = OPEN_NOTIFY_ISS_PASS_JSON
                        + "?lat=" + String.format(Locale.US, "%.6f", lat)
                        + "&lon=" + String.format(Locale.US, "%.6f", lon)
                        + "&alt=" + String.format(Locale.US, "%.0f", alt)
                        + "&n=" + n;
                return fetchBytes(openNotifyUrl, MAX_BYTES_ISS_FEED, false);
            } catch (IllegalStateException secondary) {
                log.warn("Globe ISS passes: Open Notify fallback failed ({})", secondary.getMessage());
                throw primary;
            }
        }
    }

    /**
     * Raw CDN Space visible-pass predictions for a ground observer (array of passes).
     * Each entry carries {@code riseTime}/{@code maxTime}/{@code setTime} (epoch ms),
     * {@code riseAzimuth}/{@code maxElevation}/{@code setAzimuth} (degrees), {@code magnitude} and {@code quality}.
     * Unlike {@link #fetchOpenNotifyIssPasses}, the response is NOT reduced to risetime/duration, so callers
     * can read direction and elevation (used by the ISS visible-pass e-mail alert).
     *
     * @param days prediction window in days (clamped 1–30)
     */
    public byte[] fetchIssVisiblePassesRaw(double lat, double lon, int days) {
        if (!Double.isFinite(lat) || Math.abs(lat) > 90.0) {
            throw new IllegalArgumentException("Latitude out of range: " + lat);
        }
        if (!Double.isFinite(lon) || Math.abs(lon) > 180.0) {
            throw new IllegalArgumentException("Longitude out of range: " + lon);
        }
        int d = Math.min(30, Math.max(1, days));
        String url = CDN_SPACE_ISS_PASSES_JSON
                + "?lat=" + String.format(Locale.US, "%.6f", lat)
                + "&lon=" + String.format(Locale.US, "%.6f", lon)
                + "&alt=0"
                + "&days=" + d;
        return fetchBytes(url, MAX_BYTES_ISS_FEED);
    }

    private byte[] mapCdnSpacePassesToOpenNotifyJson(byte[] cdnPayload, double lat, double lon, int passCount, double alt)
            throws Exception { // Jackson parse
        JsonNode root = objectMapper.readTree(cdnPayload);
        if (!root.isArray() || root.isEmpty()) {
            throw new IllegalStateException("CDN Space passes JSON empty or not an array");
        }
        ObjectNode out = objectMapper.createObjectNode();
        out.put("message", "success");
        ObjectNode request = objectMapper.createObjectNode();
        request.put("latitude", lat);
        request.put("longitude", lon);
        request.put("altitude", alt);
        request.put("passes", passCount);
        request.put("datetime", Instant.now().getEpochSecond());
        out.set("request", request);
        ArrayNode response = objectMapper.createArrayNode();
        int added = 0;
        for (JsonNode pass : root) {
            if (added >= passCount) {
                break;
            }
            long riseSec = passInstantUnixSeconds(pass, "riseTime", "risetime");
            if (riseSec <= 0) {
                continue;
            }
            long durationSec = passDurationSeconds(pass, riseSec);
            if (durationSec <= 0) {
                durationSec = 300;
            }
            ObjectNode item = objectMapper.createObjectNode();
            item.put("risetime", riseSec);
            item.put("duration", durationSec);
            if (pass.has("riseAzimuth")) {
                item.put("riseAzimuth", pass.get("riseAzimuth").asDouble());
            }
            if (pass.has("maxElevation")) {
                item.put("maxElevation", pass.get("maxElevation").asDouble());
            }
            if (pass.has("setAzimuth")) {
                item.put("setAzimuth", pass.get("setAzimuth").asDouble());
            }
            response.add(item);
            added++;
        }
        if (added == 0) {
            throw new IllegalStateException("CDN Space passes: no usable pass entries");
        }
        out.set("response", response);
        return objectMapper.writeValueAsBytes(out);
    }

    private static long passInstantUnixSeconds(JsonNode pass, String... fieldNames) {
        for (String name : fieldNames) {
            if (!pass.has(name)) {
                continue;
            }
            long raw = pass.get(name).asLong(0);
            if (raw <= 0) {
                continue;
            }
            return raw > 1_000_000_000_000L ? raw / 1000L : raw;
        }
        return 0;
    }

    private static long passDurationSeconds(JsonNode pass, long riseSec) {
        if (pass.has("duration")) {
            long d = pass.get("duration").asLong(0);
            if (d > 0) {
                return d > 1_000_000_000_000L ? d / 1000L : d;
            }
        }
        long riseRaw = pass.has("riseTime") ? pass.get("riseTime").asLong(0) : 0;
        long setRaw = pass.has("setTime") ? pass.get("setTime").asLong(0) : 0;
        if (riseRaw > 0 && setRaw > riseRaw) {
            long delta = setRaw - riseRaw;
            return timestampsInMillis(riseRaw, setRaw) ? delta / 1000L : delta;
        }
        long maxRaw = pass.has("maxTime") ? pass.get("maxTime").asLong(0) : 0;
        if (riseRaw > 0 && maxRaw > riseRaw) {
            long span = maxRaw - riseRaw;
            long total = timestampsInMillis(riseRaw, maxRaw) ? (span / 1000L) * 2 : span * 2;
            return total > 0 ? total : 0;
        }
        return 0;
    }

    private static boolean timestampsInMillis(long... values) {
        for (long v : values) {
            if (v > 1_000_000_000_000L) {
                return true;
            }
        }
        return false;
    }

    public byte[] fetchOpenNotifyIssNow() {
        IssNowMemoryCache cached = issNowMemoryCache;
        if (cached != null && cached.isFresh(ISS_NOW_MEMORY_CACHE_MS)) {
            return cached.payload;
        }
        synchronized (issNowLock) {
            cached = issNowMemoryCache;
            if (cached != null && cached.isFresh(ISS_NOW_MEMORY_CACHE_MS)) {
                return cached.payload;
            }

            byte[] live = fetchOpenNotifyIssNowLive();
            if (live != null) {
                storeIssNowMemoryCache(live);
                return live;
            }

            if (cached != null && cached.isFresh(ISS_NOW_STALE_MAX_MS)) {
                log.info("Globe ISS: live feeds unavailable; serving stale in-memory sample.");
                return cached.payload;
            }

            Optional<IssTraceService.IssTracePointView> latest = issTraceService.findLatestPoint();
            if (latest.isPresent()) {
                byte[] fromTrace = buildOpenNotifyIssNowJsonFromCoordinates(latest.get());
                storeIssNowMemoryCache(fromTrace);
                log.info("Globe ISS: live feeds unavailable; serving latest Mongo trace sample.");
                return fromTrace;
            }

            log.warn("Globe ISS: all position sources failed (TLE, WhereTheISS.at, Open Notify, Mongo trace).");
            throw new IllegalStateException("ISS position unavailable");
        }
    }

    private void storeIssNowMemoryCache(byte[] payload) {
        issNowMemoryCache = new IssNowMemoryCache(payload, System.currentTimeMillis());
    }

    public int clearIssNowCache() {
        int n = issNowMemoryCache != null ? 1 : 0;
        issNowMemoryCache = null;
        return n;
    }

    public int issNowCacheEntryCount() {
        return issNowMemoryCache != null ? 1 : 0;
    }

    public int tleCacheEntryCount() {
        return (starlinkTleCache != null ? 1 : 0) + satTleMemoryCache.size();
    }

    public int clearTleCache() {
        int n = tleCacheEntryCount();
        starlinkTleCache = null;
        satTleMemoryCache.clear();
        satTleFailUntilMs.clear();
        return n;
    }

    public int staticImageCacheEntryCount() {
        return staticGlobeImageCache.size();
    }

    public int clearStaticImageCache() {
        int n = staticGlobeImageCache.size();
        staticGlobeImageCache.clear();
        return n;
    }

    public int cacheEntryCount() {
        return issNowCacheEntryCount() + tleCacheEntryCount() + staticImageCacheEntryCount();
    }

    /**
     * STARLINK group TLE (name + line1 + line2 repeating). Cached ~1 h.
     * GitHub CelesTrak mirror first; celestrak.org last (circuit-broken). Stale cache if both fail.
     */
    public byte[] fetchStarlinkTleGroup() {
        SatTleMemoryCache cached = starlinkTleCache;
        if (cached != null && cached.isFresh(SAT_TLE_GROUP_CACHE_MS)) {
            return cached.payload();
        }
        Exception last = null;
        try {
            return cacheStarlinkTle(fetchStarlinkTleFromUrl(STARLINK_TLE_GITHUB_MIRROR));
        } catch (Exception e) {
            last = e;
            log.debug("Starlink TLE GitHub mirror failed: {}", e.getMessage());
        }
        byte[] fromCelestrak = tryCelestrakStarlinkGroup();
        if (fromCelestrak != null) {
            return cacheStarlinkTle(fromCelestrak);
        }
        if (cached != null && cached.isFresh(SAT_TLE_STALE_MAX_MS)) {
            log.debug("Starlink TLE live sources failed; serving stale cache.");
            return cached.payload();
        }
        throw new IllegalStateException("Starlink TLE group unavailable", last);
    }

    private byte[] cacheStarlinkTle(byte[] payload) {
        starlinkTleCache = new SatTleMemoryCache(payload, System.currentTimeMillis());
        return payload;
    }

    private byte[] fetchStarlinkTleFromUrl(String url) {
        byte[] raw = fetchBytes(url, MAX_BYTES_SAT_TLE_GROUP, false, TLE_CLIENT_UA, "text/plain");
        String text = new String(raw, java.nio.charset.StandardCharsets.UTF_8);
        if (!text.contains("1 ") || !text.toUpperCase(Locale.ROOT).contains("STARLINK")) {
            throw new IllegalStateException("Unexpected Starlink TLE group payload");
        }
        return raw;
    }

    private byte[] tryCelestrakStarlinkGroup() {
        long now = System.currentTimeMillis();
        if (now < celestrakSkipUntilMs.get()) {
            return null;
        }
        if (!celestrakAttemptInFlight.compareAndSet(false, true)) {
            return null;
        }
        try {
            return fetchStarlinkTleFromUrl(CELESTRAK_TLE_STARLINK);
        } catch (Exception e) {
            celestrakSkipUntilMs.set(System.currentTimeMillis() + CELESTRAK_CIRCUIT_MS);
            log.warn(
                    "TLE CelesTrak Starlink unreachable ({}), skipping for {} min",
                    e.getMessage(),
                    CELESTRAK_CIRCUIT_MS / 60_000L);
            return null;
        } finally {
            celestrakAttemptInFlight.set(false);
        }
    }

    /** Allowlisted NORAD catalog IDs exposable via the TLE proxy. */
    public Set<Integer> allowedSatelliteNoradIds() {
        return ALLOWED_SATELLITE_NORAD_IDS;
    }

    /**
     * Classic 3-line TLE (name + line1 + line2) for an allowlisted NORAD id.
     * Cached ~1 h. Tries ReTLEctor → Ivan → SatNOGS, then stale cache. CelesTrak is last resort
     * and circuit-broken after a connect timeout (often unreachable).
     */
    public byte[] fetchSatelliteTle(int noradId) {
        if (!ALLOWED_SATELLITE_NORAD_IDS.contains(noradId)) {
            throw new IllegalArgumentException("NORAD id not allowlisted: " + noradId);
        }
        long now = System.currentTimeMillis();
        SatTleMemoryCache cached = satTleMemoryCache.get(noradId);
        if (cached != null && cached.isFresh(SAT_TLE_MEMORY_CACHE_MS)) {
            return cached.payload();
        }
        Long failUntil = satTleFailUntilMs.get(noradId);
        if (failUntil != null && now < failUntil) {
            if (cached != null && cached.isFresh(SAT_TLE_STALE_MAX_MS)) {
                return cached.payload();
            }
            throw new IllegalStateException("TLE unavailable for NORAD " + noradId);
        }
        Exception last = null;
        byte[] fromRetlector = tryRetlectorTle(noradId);
        if (fromRetlector != null) {
            satTleFailUntilMs.remove(noradId);
            return cacheSatelliteTle(noradId, fromRetlector);
        }
        try {
            byte[] fresh = cacheSatelliteTle(noradId, fetchSatelliteTleFromIvan(noradId));
            satTleFailUntilMs.remove(noradId);
            return fresh;
        } catch (Exception e) {
            last = e;
            log.debug("TLE Ivan failed for {}: {}", noradId, e.getMessage());
        }
        try {
            byte[] fresh = cacheSatelliteTle(noradId, fetchSatelliteTleFromSatnogs(noradId));
            satTleFailUntilMs.remove(noradId);
            return fresh;
        } catch (Exception e) {
            last = e;
            log.debug("TLE SatNOGS failed for {}: {}", noradId, e.getMessage());
        }
        if (cached != null && cached.isFresh(SAT_TLE_STALE_MAX_MS)) {
            log.debug("TLE live sources failed for {}; serving stale cache.", noradId);
            return cached.payload();
        }
        byte[] fromCelestrak = tryCelestrakTle(noradId);
        if (fromCelestrak != null) {
            satTleFailUntilMs.remove(noradId);
            return cacheSatelliteTle(noradId, fromCelestrak);
        }
        satTleFailUntilMs.put(noradId, now + SAT_TLE_FAIL_BACKOFF_MS);
        throw new IllegalStateException("TLE unavailable for NORAD " + noradId, last);
    }

    /**
     * Per-NORAD CelesTrak mirror. A timeout or 5xx opens a short skip window.
     * A bad payload for one catalog id does not block the host for other satellites.
     */
    private byte[] tryRetlectorTle(int noradId) {
        if (System.currentTimeMillis() < retlectorSkipUntilMs.get()) {
            return null;
        }
        try {
            String url = String.format(Locale.US, RETLECTOR_TLE_BY_CATNR, noradId);
            byte[] raw = fetchBytes(url, MAX_BYTES_SAT_TLE, false);
            String text = new String(raw, java.nio.charset.StandardCharsets.UTF_8).trim();
            if (text.isEmpty() || !text.contains("1 ") || !text.contains("2 ")) {
                throw new IllegalStateException("Unexpected ReTLEctor TLE payload for NORAD " + noradId);
            }
            return text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        } catch (Exception e) {
            if (isUpstreamHostFailure(e)) {
                retlectorSkipUntilMs.set(System.currentTimeMillis() + RETLECTOR_CIRCUIT_MS);
                log.warn(
                        "TLE ReTLEctor unreachable ({}), skipping for {} min",
                        e.getMessage(),
                        RETLECTOR_CIRCUIT_MS / 60_000L);
            } else {
                log.debug("TLE ReTLEctor failed for {}: {}", noradId, e.getMessage());
            }
            return null;
        }
    }

    private static boolean isUpstreamHostFailure(Throwable error) {
        Throwable current = error;
        while (current != null) {
            if (current instanceof ResourceAccessException || current instanceof HttpServerErrorException) {
                return true;
            }
            current = current.getCause();
        }
        return false;
    }

    /**
     * At most one CelesTrak attempt at a time. A timeout opens a skip window so
     * parallel compass prefetches do not each block a Tomcat thread for ~10 s.
     */
    private byte[] tryCelestrakTle(int noradId) {
        long now = System.currentTimeMillis();
        if (now < celestrakSkipUntilMs.get()) {
            return null;
        }
        if (!celestrakAttemptInFlight.compareAndSet(false, true)) {
            return null;
        }
        try {
            return fetchSatelliteTleFromCelestrak(noradId);
        } catch (Exception e) {
            celestrakSkipUntilMs.set(System.currentTimeMillis() + CELESTRAK_CIRCUIT_MS);
            log.warn(
                    "TLE CelesTrak unreachable ({}), skipping for {} min",
                    e.getMessage(),
                    CELESTRAK_CIRCUIT_MS / 60_000L);
            return null;
        } finally {
            celestrakAttemptInFlight.set(false);
        }
    }

    private byte[] cacheSatelliteTle(int noradId, byte[] payload) {
        satTleMemoryCache.put(noradId, new SatTleMemoryCache(payload, System.currentTimeMillis()));
        return payload;
    }

    private byte[] fetchSatelliteTleFromIvan(int noradId) {
        String url = String.format(Locale.US, IVAN_TLE_BY_CATNR, noradId);
        byte[] raw = fetchBytes(
                url, MAX_BYTES_SAT_TLE, false, TLE_CLIENT_UA, "application/json, application/ld+json, */*");
        JsonNode root = readJsonTree(raw);
        if (root == null || !root.hasNonNull("line1") || !root.hasNonNull("line2")) {
            throw new IllegalStateException("Ivan TLE missing lines for NORAD " + noradId);
        }
        String name = root.path("name").asText("NORAD " + noradId);
        return classicTlePayload(name, root.get("line1").asText(), root.get("line2").asText());
    }

    private byte[] fetchSatelliteTleFromSatnogs(int noradId) {
        String url = String.format(Locale.US, SATNOGS_TLE_BY_CATNR, noradId);
        byte[] raw = fetchBytes(url, MAX_BYTES_SAT_TLE, false, TLE_CLIENT_UA, MediaType.APPLICATION_JSON_VALUE);
        JsonNode root = readJsonTree(raw);
        if (root == null || !root.isArray() || root.isEmpty()) {
            throw new IllegalStateException("SatNOGS TLE empty for NORAD " + noradId);
        }
        JsonNode first = root.get(0);
        return classicTlePayload(
                first.path("tle0").asText("NORAD " + noradId),
                first.path("tle1").asText(null),
                first.path("tle2").asText(null));
    }

    private byte[] fetchSatelliteTleFromCelestrak(int noradId) {
        String url = String.format(Locale.US, CELESTRAK_TLE_BY_CATNR, noradId);
        byte[] raw = fetchBytes(url, MAX_BYTES_SAT_TLE, false);
        String text = new String(raw, java.nio.charset.StandardCharsets.UTF_8).trim();
        if (text.isEmpty() || !text.contains("1 ") || !text.contains("2 ")) {
            throw new IllegalStateException("Unexpected CelesTrak TLE payload for NORAD " + noradId);
        }
        return text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    private JsonNode readJsonTree(byte[] raw) {
        try {
            return objectMapper.readTree(raw);
        } catch (Exception e) {
            throw new IllegalStateException("Invalid TLE JSON: " + e.getMessage(), e);
        }
    }

    private static byte[] classicTlePayload(String name, String line1, String line2) {
        if (line1 == null || line2 == null) {
            throw new IllegalStateException("Missing TLE lines");
        }
        String l1 = line1.trim();
        String l2 = line2.trim();
        if (!l1.startsWith("1 ") || !l2.startsWith("2 ")) {
            throw new IllegalStateException("Invalid TLE lines");
        }
        String n = name == null || name.isBlank() ? "NORAD" : name.trim();
        if (n.startsWith("0 ")) {
            n = n.substring(2).trim();
        }
        String text = n + "\n" + l1 + "\n" + l2 + "\n";
        return text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    /**
     * Live ISS position. SGP4 from the TLE proxy first: WhereTheISS.at and Open Notify
     * often connect-time-out from this host. JSON feeds are the backup, then skipped
     * for {@link #ISS_JSON_CIRCUIT_MS} after a host failure.
     */
    private byte[] fetchOpenNotifyIssNowLive() {
        try {
            return fetchIssNowFromTle();
        } catch (Exception e) {
            log.debug("Globe ISS: TLE propagation unavailable ({}).", e.getMessage());
        }
        if (System.currentTimeMillis() < issJsonSkipUntilMs.get()) {
            return null;
        }
        try {
            byte[] raw = fetchIssJson(WHERE_THE_ISS_AT_ISS_JSON);
            return mapWhereTheIssAtToOpenNotifyCompatibleJson(raw);
        } catch (Exception e) {
            log.debug("Globe ISS: wheretheiss.at unavailable ({}).", e.getMessage());
            if (isUpstreamHostFailure(e)) {
                openIssJsonCircuit(e);
                return null;
            }
        }
        try {
            return fetchIssJson(OPEN_NOTIFY_ISS_NOW_JSON);
        } catch (Exception e) {
            log.debug("Globe ISS: Open Notify unavailable ({}).", e.getMessage());
            if (isUpstreamHostFailure(e)) {
                openIssJsonCircuit(e);
            }
        }
        return null;
    }

    private byte[] fetchIssJson(String url) {
        return fetchBytes(issPositionRestTemplate, url, MAX_BYTES_ISS_FEED, false, UA, "*/*");
    }

    private void openIssJsonCircuit(Exception error) {
        issJsonSkipUntilMs.set(System.currentTimeMillis() + ISS_JSON_CIRCUIT_MS);
        log.warn(
                "ISS JSON feeds unreachable ({}), skipping for {} min",
                error.getMessage(),
                ISS_JSON_CIRCUIT_MS / 60_000L);
    }

    /** Current ISS sub-point from NORAD 25544 TLE (ReTLEctor, then the other TLE mirrors). */
    private byte[] fetchIssNowFromTle() {
        Satellite satellite = issSatelliteFromTle();
        SatPos pos = satellite.getPosition(ISS_PROPAGATION_OBSERVER, new Date());
        double[] ll = geodeticDegrees(pos);
        double altKm = ll[2];
        double velKmh = circularVelocityKmh(altKm);
        return buildOpenNotifyIssNowJson(ll[0], ll[1], altKm, velKmh, Instant.now().getEpochSecond());
    }

    private Satellite issSatelliteFromTle() {
        byte[] raw = fetchSatelliteTle(ISS_NORAD_ID);
        String text = new String(raw, StandardCharsets.UTF_8);
        String name = "ISS (ZARYA)";
        String line1 = null;
        String line2 = null;
        String previous = null;
        for (String rawLine : text.split("\\R")) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }
            if (line.startsWith("1 ") && line2 == null) {
                line1 = line;
                if (previous != null && !previous.startsWith("1 ") && !previous.startsWith("2 ")) {
                    name = previous;
                }
            } else if (line.startsWith("2 ") && line1 != null) {
                line2 = line;
                break;
            }
            previous = line;
        }
        if (line1 == null || line2 == null) {
            throw new IllegalStateException("ISS TLE missing line 1/2");
        }
        return SatelliteFactory.createSatellite(new TLE(new String[]{name, line1, line2}));
    }

    /**
     * {@code latitude}/{@code longitude} in degrees (east-positive, −180..180),
     * {@code altitude} in kilometres. predict4java stores longitude as 0..2π east.
     */
    private static double[] geodeticDegrees(SatPos pos) {
        double lat = Math.toDegrees(pos.getLatitude());
        double lon = normalizeLongitudeDeg(Math.toDegrees(pos.getLongitude()));
        double altKm = pos.getAltitude();
        if (Double.isFinite(altKm) && altKm > 2000.0 && altKm < 2_000_000.0) {
            altKm = altKm / 1000.0;
        }
        if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90.0 || Math.abs(lon) > 180.0) {
            throw new IllegalStateException("SGP4 produced invalid ISS coordinates: " + lat + ", " + lon);
        }
        if (!Double.isFinite(altKm) || altKm < 0.0 || altKm > 2000.0) {
            altKm = Double.NaN;
        }
        return new double[]{lat, lon, altKm};
    }

    private static double normalizeLongitudeDeg(double lonDeg) {
        double wrapped = lonDeg % 360.0;
        if (wrapped < 0.0) {
            wrapped += 360.0;
        }
        if (wrapped > 180.0) {
            wrapped -= 360.0;
        }
        return wrapped;
    }

    private static double circularVelocityKmh(double altKm) {
        double height = Double.isFinite(altKm) && altKm >= 0.0 ? altKm : 420.0;
        double radius = EARTH_RADIUS_KM + height;
        return Math.sqrt(EARTH_MU_KM3_S2 / radius) * 3600.0;
    }

    private byte[] buildOpenNotifyIssNowJsonFromCoordinates(IssTraceService.IssTracePointView point) {
        Instant at = point.recordedAt();
        long timestamp = at != null ? at.getEpochSecond() : Instant.now().getEpochSecond();
        return buildOpenNotifyIssNowJson(point.latitude(), point.longitude(), Double.NaN, Double.NaN, timestamp);
    }

    private byte[] buildOpenNotifyIssNowJson(
            double lat, double lon, double altKm, double velKmh, long timestampSec) {
        try {
            ObjectNode out = objectMapper.createObjectNode();
            out.put("message", "success");
            ObjectNode pos = objectMapper.createObjectNode();
            pos.put("latitude", String.format(Locale.US, "%.6f", lat));
            pos.put("longitude", String.format(Locale.US, "%.6f", lon));
            if (Double.isFinite(altKm) && altKm >= 0.0 && altKm <= 2000.0) {
                pos.put("altitude_km", String.format(Locale.US, "%.2f", altKm));
            }
            if (Double.isFinite(velKmh) && velKmh >= 0.0 && velKmh <= 50000.0) {
                pos.put("velocity_kmh", String.format(Locale.US, "%.1f", velKmh));
            }
            out.set("iss_position", pos);
            out.put("timestamp", timestampSec);
            return objectMapper.writeValueAsBytes(out);
        } catch (Exception e) {
            throw new IllegalStateException("ISS position JSON failed: " + e.getMessage(), e);
        }
    }

    /**
     * Predicted ISS ground track from now through {@code minutesAhead}.
     * Prefers SGP4 on the NORAD 25544 TLE. WhereTheISS.at is next, then a spherical approximation.
     */
    public byte[] fetchIssForecastPositions(int minutesAhead, int stepSec) {
        int minutes = Math.min(1440, Math.max(5, minutesAhead));
        int step = Math.min(600, Math.max(30, stepSec));
        try {
            return fetchIssForecastFromTle(minutes, step);
        } catch (Exception e) {
            log.warn("ISS forecast TLE propagation unavailable ({}).", e.getMessage());
        }
        if (System.currentTimeMillis() >= issJsonSkipUntilMs.get()) {
            try {
                return fetchIssForecastFromWhereTheIssAt(minutes, step);
            } catch (Exception e) {
                if (isUpstreamHostFailure(e)) {
                    openIssJsonCircuit(e);
                }
                log.warn("ISS forecast upstream unavailable ({}), using approximate track.", e.getMessage());
            }
        } else {
            log.debug("ISS forecast: skipping WhereTheISS.at (JSON circuit open).");
        }
        return buildApproximateIssForecast(minutes, step);
    }

    /** Predicted ISS ground track from the same NORAD 25544 TLE used for the live marker. */
    private byte[] fetchIssForecastFromTle(int minutes, int step) {
        Satellite satellite = issSatelliteFromTle();
        long nowSec = Instant.now().getEpochSecond();
        int steps = Math.max(1, (minutes * 60) / step);
        ArrayNode points = objectMapper.createArrayNode();
        for (int i = 0; i <= steps; i++) {
            long ts = nowSec + (long) i * step;
            SatPos pos = satellite.getPosition(ISS_PROPAGATION_OBSERVER, Date.from(Instant.ofEpochSecond(ts)));
            double[] ll = geodeticDegrees(pos);
            ObjectNode pt = objectMapper.createObjectNode();
            pt.put("latitude", ll[0]);
            pt.put("longitude", ll[1]);
            pt.put("timestamp", ts);
            points.add(pt);
        }
        if (points.size() < 2) {
            throw new IllegalStateException("SGP4 returned no usable ISS forecast points");
        }
        ObjectNode out = objectMapper.createObjectNode();
        out.put("minutes", minutes);
        out.put("stepSec", step);
        out.put("approximate", false);
        out.set("points", points);
        try {
            return objectMapper.writeValueAsBytes(out);
        } catch (Exception e) {
            throw new IllegalStateException("ISS TLE forecast JSON encode failed: " + e.getMessage(), e);
        }
    }

    private byte[] fetchIssForecastFromWhereTheIssAt(int minutes, int step) {
        long nowSec = Instant.now().getEpochSecond();
        long endSec = nowSec + (long) minutes * 60L;
        List<Long> timestamps = new ArrayList<>();
        for (long t = nowSec; t <= endSec; t += step) {
            timestamps.add(t);
        }
        if (timestamps.isEmpty()) {
            timestamps.add(nowSec);
        }
        ArrayNode points = objectMapper.createArrayNode();
        try {
            for (int i = 0; i < timestamps.size(); i += 10) {
                int endIdx = Math.min(i + 10, timestamps.size());
                StringBuilder tsParam = new StringBuilder();
                for (int j = i; j < endIdx; j++) {
                    if (j > i) {
                        tsParam.append(',');
                    }
                    tsParam.append(timestamps.get(j));
                }
                String url = WHERE_THE_ISS_AT_ISS_POSITIONS
                        + "?timestamps=" + tsParam
                        + "&units=kilometers";
                byte[] raw = fetchBytes(issPositionRestTemplate, url, MAX_BYTES_ISS_FEED, false, UA, "*/*");
                JsonNode arr = objectMapper.readTree(raw);
                if (!arr.isArray()) {
                    throw new IllegalStateException("WhereTheISS.at positions response is not an array");
                }
                for (JsonNode node : arr) {
                    if (!node.has("latitude") || !node.has("longitude") || !node.has("timestamp")) {
                        continue;
                    }
                    double lat = node.get("latitude").asDouble(Double.NaN);
                    double lon = node.get("longitude").asDouble(Double.NaN);
                    long ts = node.get("timestamp").asLong(0);
                    if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90.0 || Math.abs(lon) > 180.0 || ts <= 0) {
                        continue;
                    }
                    ObjectNode pt = objectMapper.createObjectNode();
                    pt.put("latitude", lat);
                    pt.put("longitude", lon);
                    pt.put("timestamp", ts);
                    points.add(pt);
                }
            }
        } catch (IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("WhereTheISS.at forecast failed: " + e.getMessage(), e);
        }
        if (points.isEmpty()) {
            throw new IllegalStateException("WhereTheISS.at returned no usable forecast points");
        }
        ObjectNode out = objectMapper.createObjectNode();
        out.put("minutes", minutes);
        out.put("stepSec", step);
        out.put("approximate", false);
        out.set("points", points);
        try {
            return objectMapper.writeValueAsBytes(out);
        } catch (Exception e) {
            throw new IllegalStateException("ISS forecast JSON encode failed: " + e.getMessage(), e);
        }
    }

    /**
     * Rough ISS ground-track extrapolation (~7.66 km/s orbital / ~27 600 km/h ground speed,
     * ~92 min period, inclination-aware bearing turn). Good enough for the globe trail overlay.
     */
    private byte[] buildApproximateIssForecast(int minutes, int step) {
        double lat;
        double lon;
        try {
            byte[] nowJson = fetchOpenNotifyIssNow();
            JsonNode root = objectMapper.readTree(nowJson);
            JsonNode pos = root.path("iss_position");
            lat = Double.parseDouble(pos.path("latitude").asText("NaN"));
            lon = Double.parseDouble(pos.path("longitude").asText("NaN"));
        } catch (Exception e) {
            throw new IllegalStateException("ISS forecast fallback needs a current position: " + e.getMessage(), e);
        }
        if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90.0 || Math.abs(lon) > 180.0) {
            throw new IllegalStateException("ISS forecast fallback got invalid current coordinates");
        }

        final double speedKmh = 27600.0;
        final double orbitPeriodSec = 92.0 * 60.0;
        long nowSec = Instant.now().getEpochSecond();
        int steps = Math.max(1, (minutes * 60) / step);
        double orbitTurnDegPerStep = (360.0 / orbitPeriodSec) * step;
        double distKm = speedKmh * (step / 3600.0);
        // Seed an eastward heading; continuous turn approximates the 51.6° inclination band.
        double bearing = lat >= 0.0 ? 75.0 : 105.0;

        ArrayNode points = objectMapper.createArrayNode();
        ObjectNode nowPt = objectMapper.createObjectNode();
        nowPt.put("latitude", lat);
        nowPt.put("longitude", lon);
        nowPt.put("timestamp", nowSec);
        points.add(nowPt);

        double curLat = lat;
        double curLon = lon;
        double curBrng = bearing;
        for (int i = 0; i < steps; i++) {
            double[] next = destinationLatLon(curLat, curLon, curBrng, distKm);
            curLat = next[0];
            curLon = next[1];
            curBrng = (curBrng + orbitTurnDegPerStep + 360.0) % 360.0;
            ObjectNode pt = objectMapper.createObjectNode();
            pt.put("latitude", curLat);
            pt.put("longitude", curLon);
            pt.put("timestamp", nowSec + (long) (i + 1) * step);
            points.add(pt);
        }

        ObjectNode out = objectMapper.createObjectNode();
        out.put("minutes", minutes);
        out.put("stepSec", step);
        out.put("approximate", true);
        out.set("points", points);
        try {
            return objectMapper.writeValueAsBytes(out);
        } catch (Exception e) {
            throw new IllegalStateException("ISS approximate forecast JSON encode failed: " + e.getMessage(), e);
        }
    }

    /** Great-circle destination (WGS84 sphere, R=6371 km). Returns {@code [lat, lon]}. */
    private static double[] destinationLatLon(double latDeg, double lonDeg, double bearingDeg, double distKm) {
        final double R = 6371.0;
        double br = Math.toRadians(bearingDeg);
        double lat1 = Math.toRadians(latDeg);
        double lon1 = Math.toRadians(lonDeg);
        double angDist = distKm / R;
        double lat2 = Math.asin(
                Math.sin(lat1) * Math.cos(angDist) + Math.cos(lat1) * Math.sin(angDist) * Math.cos(br));
        double lon2 = lon1 + Math.atan2(
                Math.sin(br) * Math.sin(angDist) * Math.cos(lat1),
                Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2));
        double lonDegOut = Math.toDegrees(lon2);
        lonDegOut = ((lonDegOut + 540.0) % 360.0) - 180.0;
        return new double[]{Math.toDegrees(lat2), lonDegOut};
    }

    private byte[] mapWhereTheIssAtToOpenNotifyCompatibleJson(byte[] wtiaPayload) {
        try {
            JsonNode root = objectMapper.readTree(wtiaPayload);
            if (!root.has("latitude") || !root.has("longitude")) {
                throw new IllegalStateException("WhereTheISS.at JSON missing latitude/longitude");
            }
            double lat = root.get("latitude").asDouble(Double.NaN);
            double lon = root.get("longitude").asDouble(Double.NaN);
            if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90.0 || Math.abs(lon) > 180.0) {
                throw new IllegalStateException("WhereTheISS.at invalid coordinates: " + lat + ", " + lon);
            }
            ObjectNode out = objectMapper.createObjectNode();
            out.put("message", "success");
            ObjectNode pos = objectMapper.createObjectNode();
            pos.put("latitude", String.format(Locale.US, "%.6f", lat));
            pos.put("longitude", String.format(Locale.US, "%.6f", lon));
            if (root.has("altitude")) {
                double altKm = root.get("altitude").asDouble(Double.NaN);
                if (Double.isFinite(altKm) && altKm >= 0.0 && altKm <= 2000.0) {
                    pos.put("altitude_km", String.format(Locale.US, "%.2f", altKm));
                }
            }
            if (root.has("velocity")) {
                double velKmh = root.get("velocity").asDouble(Double.NaN);
                if (Double.isFinite(velKmh) && velKmh >= 0.0 && velKmh <= 50000.0) {
                    pos.put("velocity_kmh", String.format(Locale.US, "%.1f", velKmh));
                }
            }
            out.set("iss_position", pos);
            out.put("timestamp", Instant.now().getEpochSecond());
            return objectMapper.writeValueAsBytes(out);
        } catch (IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("ISS fallback JSON mapping failed: " + e.getMessage(), e);
        }
    }

    private static LocalDate parseOrYesterday(String dateIso) {
        if (dateIso == null || dateIso.isBlank()) {
            return LocalDate.now(java.time.ZoneOffset.UTC).minusDays(1);
        }
        try {
            LocalDate parsed = LocalDate.parse(dateIso.trim(), DateTimeFormatter.ISO_LOCAL_DATE);
            LocalDate earliest = LocalDate.now(java.time.ZoneOffset.UTC).minusDays(14);
            LocalDate latest = LocalDate.now(java.time.ZoneOffset.UTC);
            if (parsed.isBefore(earliest)) {
                return earliest;
            }
            if (parsed.isAfter(latest)) {
                return latest.minusDays(1);
            }
            return parsed;
        } catch (DateTimeParseException e) {
            return LocalDate.now(java.time.ZoneOffset.UTC).minusDays(1);
        }
    }

    private byte[] fetchBytes(String url, int maxBytes) {
        return fetchBytes(url, maxBytes, true);
    }

    private byte[] fetchBytes(String url, int maxBytes, boolean warnOnFailure) {
        return fetchBytes(url, maxBytes, warnOnFailure, UA, "*/*");
    }

    private byte[] fetchBytes(
            String url, int maxBytes, boolean warnOnFailure, String userAgent, String accept) {
        return fetchBytes(this.restTemplate, url, maxBytes, warnOnFailure, userAgent, accept);
    }

    private byte[] fetchBytes(
            RestTemplate client,
            String url,
            int maxBytes,
            boolean warnOnFailure,
            String userAgent,
            String accept) {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.USER_AGENT, userAgent != null && !userAgent.isBlank() ? userAgent : UA);
        headers.set(HttpHeaders.ACCEPT, accept != null && !accept.isBlank() ? accept : "*/*");
        try {
            ResponseEntity<byte[]> response = client.exchange(
                    url,
                    HttpMethod.GET,
                    new HttpEntity<>(headers),
                    byte[].class
            );
            if (!response.getStatusCode().is2xxSuccessful()) {
                throw new IllegalStateException("Upstream HTTP " + response.getStatusCode());
            }
            byte[] body = response.getBody();
            if (body == null || body.length == 0) {
                throw new IllegalStateException("Empty upstream body");
            }
            if (body.length > maxBytes) {
                throw new IllegalStateException("Upstream payload too large: " + body.length);
            }
            return body;
        } catch (RestClientException e) {
            if (warnOnFailure) {
                log.warn("Globe proxy fetch failed for {}: {}", url, e.getMessage());
            } else {
                log.debug("Globe proxy fetch failed for {}: {}", url, e.getMessage());
            }
            throw new IllegalStateException("Upstream fetch failed: " + e.getMessage(), e);
        }
    }
}
