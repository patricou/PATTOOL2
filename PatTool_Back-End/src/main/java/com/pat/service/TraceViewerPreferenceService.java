package com.pat.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.TraceViewerPreferenceDto;
import com.pat.controller.dto.TraceViewerPreferenceDto.PoiPhotoBoxPref;
import com.pat.repo.domain.AppParameter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Per-user trace viewer switches, stored in {@code appParameters} under
 * {@code trace.viewer.<JWT sub>} (JSON).
 */
@Service
public class TraceViewerPreferenceService {

    private static final Logger log = LoggerFactory.getLogger(TraceViewerPreferenceService.class);

    static final String PARAM_KEY_PREFIX = "trace.viewer.";
    private static final Pattern BASE_LAYER_ID = Pattern.compile("^[a-z0-9][a-z0-9-]{0,63}$");
    private static final Set<String> KNOWN_BASE_LAYERS = Set.of(
            "osm-standard",
            "osm-fr",
            "esri-imagery",
            "google-satellite",
            "esri-topo",
            "osm-swiss-style",
            "opentopomap",
            "opentopomap-r",
            "openhikingmap",
            "maptoolkit-hiking",
            "maptoolkit-winter",
            "maptoolkit-summer",
            "maptoolkit-cycling",
            "maptoolkit-street",
            "maptoolkit-light",
            "maptoolkit-dark",
            "cartes-gouv",
            "ign-classic",
            "ign-plan",
            "ign-ortho",
            "ign-cadastre",
            "ign-topo",
            "cyclosm",
            "swisstopo-pixelkarte",
            "swisstopo-swissimage",
            "opencyclemap",
            "thunderforest-outdoors",
            "thunderforest-landscape"
    );
    private static final Set<String> POI_PHOTO_SOURCES = Set.of(
            "wikidata",
            "wikipedia",
            "commons",
            "panoramio",
            "camptocamp",
            "inaturalist",
            "openverse",
            "unsplash",
            "google",
            "mapillary",
            "panoramax",
            "kartaview",
            "mapilio",
            "ortho"
    );
    private static final Set<String> MAP_ORIENTATIONS = Set.of("north", "heading", "fixed");
    private static final Set<String> CARTES_GOUV_LAYERS = Set.of(
            "ign-maps",
            "ign-plan",
            "ign-scan-regional",
            "ign-ortho",
            "ign-cadastre",
            "ign-limites",
            "ign-relief"
    );

    private final AppParameterService appParameterService;
    private final ObjectMapper objectMapper;
    private final UserOwnerService userOwnerService;

    public TraceViewerPreferenceService(
            AppParameterService appParameterService,
            ObjectMapper objectMapper,
            UserOwnerService userOwnerService) {
        this.appParameterService = appParameterService;
        this.objectMapper = objectMapper;
        this.userOwnerService = userOwnerService;
    }

    public TraceViewerPreferenceDto readForSubject(String jwtSubject) {
        Optional<TraceViewerPreferenceDto> stored = findForSubject(jwtSubject);
        if (stored.isEmpty()) {
            return defaults(false);
        }
        return withPersisted(stored.get(), true);
    }

    public TraceViewerPreferenceDto saveForSubject(String jwtSubject, TraceViewerPreferenceDto body) {
        if (body == null) {
            throw new IllegalArgumentException("body required");
        }
        Optional<TraceViewerPreferenceDto> existing = findForSubject(jwtSubject);
        TraceViewerPreferenceDto merged = merge(existing.orElse(defaults(false)), body);
        TraceViewerPreferenceDto normalized = validate(merged)
                .orElseThrow(() -> new IllegalArgumentException("invalid trace viewer preference payload"));
        String key = userOwnerService.writeKey(PARAM_KEY_PREFIX, jwtSubject);
        try {
            String json = objectMapper.writeValueAsString(normalized);
            appParameterService.setJson(
                    key,
                    json,
                    "Trace viewer: UI switches and basemap for user (JSON).");
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Serialization trace viewer preference", e);
        }
        userOwnerService.dropAliasKeys(PARAM_KEY_PREFIX, jwtSubject);
        return withPersisted(normalized, true);
    }

    private Optional<TraceViewerPreferenceDto> findForSubject(String jwtSubject) {
        Optional<AppParameter> row = userOwnerService.findParam(PARAM_KEY_PREFIX, jwtSubject);
        if (row.isEmpty()) {
            return Optional.empty();
        }
        String raw = row.get().getParamValue();
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        try {
            TraceViewerPreferenceDto dto = objectMapper.readValue(raw, TraceViewerPreferenceDto.class);
            return validate(dto);
        } catch (JsonProcessingException e) {
            log.debug("trace.viewer unreadable JSON: {}", e.getMessage());
            return Optional.empty();
        }
    }

    private static TraceViewerPreferenceDto defaults(boolean persisted) {
        return new TraceViewerPreferenceDto(
                false,
                false,
                false,
                true,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                "opentopomap",
                "",
                50,
                true,
                List.of(),
                false,
                true,
                false,
                false,
                true,
                true,
                false,
                false,
                0,
                "fixed",
                false,
                300,
                "ign-maps",
                null,
                null,
                null,
                null,
                null,
                persisted
        );
    }

    private static TraceViewerPreferenceDto merge(TraceViewerPreferenceDto base, TraceViewerPreferenceDto patch) {
        return new TraceViewerPreferenceDto(
                patch.showAddress() != null ? patch.showAddress() : base.showAddress(),
                patch.showWeather() != null ? patch.showWeather() : base.showWeather(),
                patch.showWeatherStations() != null ? patch.showWeatherStations() : base.showWeatherStations(),
                patch.autoRefreshRadar() != null ? patch.autoRefreshRadar() : base.autoRefreshRadar(),
                patch.showHikingTrailsOverlay() != null
                        ? patch.showHikingTrailsOverlay() : base.showHikingTrailsOverlay(),
                patch.showCyclingTrailsOverlay() != null
                        ? patch.showCyclingTrailsOverlay() : base.showCyclingTrailsOverlay(),
                patch.showMtbTrailsOverlay() != null
                        ? patch.showMtbTrailsOverlay() : base.showMtbTrailsOverlay(),
                patch.showRailwayOverlay() != null
                        ? patch.showRailwayOverlay() : base.showRailwayOverlay(),
                patch.showSlopesOverlay() != null
                        ? patch.showSlopesOverlay() : base.showSlopesOverlay(),
                patch.showRidingOverlay() != null
                        ? patch.showRidingOverlay() : base.showRidingOverlay(),
                patch.showSkatingOverlay() != null
                        ? patch.showSkatingOverlay() : base.showSkatingOverlay(),
                patch.showPlacesOverlay() != null
                        ? patch.showPlacesOverlay() : base.showPlacesOverlay(),
                patch.showMapPhotos() != null ? patch.showMapPhotos() : base.showMapPhotos(),
                patch.followDeviceLocation() != null ? patch.followDeviceLocation() : base.followDeviceLocation(),
                patch.keepScreenAwake() != null ? patch.keepScreenAwake() : base.keepScreenAwake(),
                patch.showGpsCoordinates() != null ? patch.showGpsCoordinates() : base.showGpsCoordinates(),
                patch.baseLayerId() != null ? patch.baseLayerId() : base.baseLayerId(),
                patch.secondaryBaseLayerId() != null ? patch.secondaryBaseLayerId() : base.secondaryBaseLayerId(),
                patch.basemapBlend() != null ? patch.basemapBlend() : base.basemapBlend(),
                patch.reliefAltitudeAuto() != null ? patch.reliefAltitudeAuto() : base.reliefAltitudeAuto(),
                patch.disabledPoiPhotoSources() != null
                        ? patch.disabledPoiPhotoSources() : base.disabledPoiPhotoSources(),
                patch.showPoiPhotoPins() != null ? patch.showPoiPhotoPins() : base.showPoiPhotoPins(),
                patch.reliefLabelsOnTop() != null ? patch.reliefLabelsOnTop() : base.reliefLabelsOnTop(),
                patch.reliefBuildings() != null ? patch.reliefBuildings() : base.reliefBuildings(),
                patch.reliefMapLines() != null ? patch.reliefMapLines() : base.reliefMapLines(),
                patch.showDirectionArrows() != null ? patch.showDirectionArrows() : base.showDirectionArrows(),
                patch.relief3d() != null ? patch.relief3d() : base.relief3d(),
                patch.elevationColors() != null ? patch.elevationColors() : base.elevationColors(),
                patch.offlineUseDevice() != null ? patch.offlineUseDevice() : base.offlineUseDevice(),
                patch.reliefPitch() != null ? patch.reliefPitch() : base.reliefPitch(),
                patch.mapOrientation() != null ? patch.mapOrientation() : base.mapOrientation(),
                patch.reliefTiltFollow() != null ? patch.reliefTiltFollow() : base.reliefTiltFollow(),
                patch.poiPhotoRadiusM() != null ? patch.poiPhotoRadiusM() : base.poiPhotoRadiusM(),
                patch.cartesGouvLayerId() != null ? patch.cartesGouvLayerId() : base.cartesGouvLayerId(),
                patch.poiPhotoBox() != null ? patch.poiPhotoBox() : base.poiPhotoBox(),
                patch.mapCenterLat() != null ? patch.mapCenterLat() : base.mapCenterLat(),
                patch.mapCenterLng() != null ? patch.mapCenterLng() : base.mapCenterLng(),
                patch.mapZoom() != null ? patch.mapZoom() : base.mapZoom(),
                patch.mapBearing() != null ? patch.mapBearing() : base.mapBearing(),
                null
        );
    }

    private Optional<TraceViewerPreferenceDto> validate(TraceViewerPreferenceDto dto) {
        if (dto == null) {
            return Optional.empty();
        }
        String baseLayerId = normalizeBaseLayerId(dto.baseLayerId());
        return Optional.of(new TraceViewerPreferenceDto(
                boolOrDefault(dto.showAddress(), false),
                boolOrDefault(dto.showWeather(), false),
                boolOrDefault(dto.showWeatherStations(), false),
                boolOrDefault(dto.autoRefreshRadar(), true),
                boolOrDefault(dto.showHikingTrailsOverlay(), false),
                boolOrDefault(dto.showCyclingTrailsOverlay(), false),
                boolOrDefault(dto.showMtbTrailsOverlay(), false),
                boolOrDefault(dto.showRailwayOverlay(), false),
                boolOrDefault(dto.showSlopesOverlay(), false),
                boolOrDefault(dto.showRidingOverlay(), false),
                boolOrDefault(dto.showSkatingOverlay(), false),
                boolOrDefault(dto.showPlacesOverlay(), false),
                boolOrDefault(dto.showMapPhotos(), false),
                boolOrDefault(dto.followDeviceLocation(), false),
                boolOrDefault(dto.keepScreenAwake(), false),
                boolOrDefault(dto.showGpsCoordinates(), false),
                baseLayerId,
                normalizeSecondaryBaseLayerId(dto.secondaryBaseLayerId()),
                normalizeBasemapBlend(dto.basemapBlend()),
                boolOrDefault(dto.reliefAltitudeAuto(), true),
                normalizeDisabledPoiPhotoSources(dto.disabledPoiPhotoSources()),
                boolOrDefault(dto.showPoiPhotoPins(), false),
                boolOrDefault(dto.reliefLabelsOnTop(), true),
                boolOrDefault(dto.reliefBuildings(), false),
                boolOrDefault(dto.reliefMapLines(), false),
                boolOrDefault(dto.showDirectionArrows(), true),
                boolOrDefault(dto.relief3d(), true),
                boolOrDefault(dto.elevationColors(), false),
                boolOrDefault(dto.offlineUseDevice(), false),
                normalizeReliefPitch(dto.reliefPitch()),
                normalizeMapOrientation(dto.mapOrientation()),
                boolOrDefault(dto.reliefTiltFollow(), false),
                normalizePoiPhotoRadius(dto.poiPhotoRadiusM()),
                normalizeCartesGouvLayerId(dto.cartesGouvLayerId()),
                normalizePoiPhotoBox(dto.poiPhotoBox()),
                normalizeMapLatitude(dto.mapCenterLat()),
                normalizeMapLongitude(dto.mapCenterLng()),
                normalizeMapZoom(dto.mapZoom()),
                normalizeMapBearing(dto.mapBearing()),
                null
        ));
    }

    private static TraceViewerPreferenceDto withPersisted(TraceViewerPreferenceDto dto, boolean persisted) {
        return new TraceViewerPreferenceDto(
                dto.showAddress(),
                dto.showWeather(),
                dto.showWeatherStations(),
                dto.autoRefreshRadar(),
                dto.showHikingTrailsOverlay(),
                dto.showCyclingTrailsOverlay(),
                dto.showMtbTrailsOverlay(),
                dto.showRailwayOverlay(),
                dto.showSlopesOverlay(),
                dto.showRidingOverlay(),
                dto.showSkatingOverlay(),
                dto.showPlacesOverlay(),
                dto.showMapPhotos(),
                dto.followDeviceLocation(),
                dto.keepScreenAwake(),
                dto.showGpsCoordinates(),
                dto.baseLayerId(),
                dto.secondaryBaseLayerId(),
                dto.basemapBlend(),
                dto.reliefAltitudeAuto(),
                dto.disabledPoiPhotoSources(),
                dto.showPoiPhotoPins(),
                dto.reliefLabelsOnTop(),
                dto.reliefBuildings(),
                dto.reliefMapLines(),
                dto.showDirectionArrows(),
                dto.relief3d(),
                dto.elevationColors(),
                dto.offlineUseDevice(),
                dto.reliefPitch(),
                dto.mapOrientation(),
                dto.reliefTiltFollow(),
                dto.poiPhotoRadiusM(),
                dto.cartesGouvLayerId(),
                dto.poiPhotoBox(),
                dto.mapCenterLat(),
                dto.mapCenterLng(),
                dto.mapZoom(),
                dto.mapBearing(),
                persisted
        );
    }

    /** Unknown site ids are dropped. An empty list leaves every site enabled. */
    private static List<String> normalizeDisabledPoiPhotoSources(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        LinkedHashSet<String> kept = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null || item.isBlank()) {
                continue;
            }
            String id = item.trim().toLowerCase(Locale.ROOT);
            if (POI_PHOTO_SOURCES.contains(id)) {
                kept.add(id);
            }
        }
        return kept.isEmpty() ? List.of() : new ArrayList<>(kept);
    }

    private static boolean boolOrDefault(Boolean value, boolean fallback) {
        return value != null ? value : fallback;
    }

    private static String normalizeBaseLayerId(String raw) {
        if (raw == null || raw.isBlank()) {
            return "opentopomap";
        }
        String id = raw.trim().toLowerCase(Locale.ROOT);
        if (!BASE_LAYER_ID.matcher(id).matches()) {
            return "opentopomap";
        }
        if ("cartes-gouv".equals(id)) {
            return "opentopomap";
        }
        if (KNOWN_BASE_LAYERS.contains(id)) {
            return id;
        }
        return "opentopomap";
    }

    /** Blank clears the second basemap. Unknown ids are dropped. */
    private static String normalizeSecondaryBaseLayerId(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String id = raw.trim().toLowerCase(Locale.ROOT);
        if (!BASE_LAYER_ID.matcher(id).matches() || "cartes-gouv".equals(id)) {
            return "";
        }
        if (KNOWN_BASE_LAYERS.contains(id)) {
            return id;
        }
        return "";
    }

    /** 0 shows only the first basemap, 100 only the second. */
    private static int normalizeBasemapBlend(Integer raw) {
        if (raw == null) {
            return 50;
        }
        return Math.max(0, Math.min(100, raw));
    }

    /** Incomplete camera snapshots are dropped so the next open keeps the previous view. */
    private static Double normalizeMapLatitude(Double raw) {
        if (raw == null || !Double.isFinite(raw) || raw < -90 || raw > 90) {
            return null;
        }
        return raw;
    }

    private static Double normalizeMapLongitude(Double raw) {
        if (raw == null || !Double.isFinite(raw) || raw < -180 || raw > 180) {
            return null;
        }
        return raw;
    }

    private static Double normalizeMapZoom(Double raw) {
        if (raw == null || !Double.isFinite(raw)) {
            return null;
        }
        return Math.max(2, Math.min(20, raw));
    }

    private static Double normalizeMapBearing(Double raw) {
        if (raw == null || !Double.isFinite(raw)) {
            return null;
        }
        double wrapped = raw % 360;
        return wrapped < 0 ? wrapped + 360 : wrapped;
    }

    private static int normalizeReliefPitch(Integer raw) {
        if (raw == null) {
            return 0;
        }
        return Math.max(0, Math.min(180, raw));
    }

    private static String normalizeMapOrientation(String raw) {
        if (raw == null || raw.isBlank()) {
            return "fixed";
        }
        String id = raw.trim().toLowerCase(Locale.ROOT);
        return MAP_ORIENTATIONS.contains(id) ? id : "fixed";
    }

    private static int normalizePoiPhotoRadius(Integer raw) {
        if (raw == null) {
            return 300;
        }
        int stepped = Math.round(raw / 25f) * 25;
        return Math.max(50, Math.min(1000, stepped));
    }

    private static String normalizeCartesGouvLayerId(String raw) {
        if (raw == null || raw.isBlank()) {
            return "ign-maps";
        }
        String id = raw.trim().toLowerCase(Locale.ROOT);
        return CARTES_GOUV_LAYERS.contains(id) ? id : "ign-maps";
    }

    /** A missing or zero-size box restores the default photo corner. */
    private static PoiPhotoBoxPref normalizePoiPhotoBox(PoiPhotoBoxPref raw) {
        if (raw == null) {
            return null;
        }
        Integer width = raw.width();
        Integer height = raw.height();
        if (width == null || height == null || width < 80 || height < 80) {
            return null;
        }
        int left = raw.left() != null ? raw.left() : 0;
        int top = raw.top() != null ? raw.top() : 0;
        return new PoiPhotoBoxPref(left, top, width, height);
    }
}
