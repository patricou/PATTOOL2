package com.pat.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.TraceViewerPreferenceDto;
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
        TraceViewerPreferenceDto dto = stored.get();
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
                true
        );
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
        return new TraceViewerPreferenceDto(
                normalized.showAddress(),
                normalized.showWeather(),
                normalized.showWeatherStations(),
                normalized.autoRefreshRadar(),
                normalized.showHikingTrailsOverlay(),
                normalized.showCyclingTrailsOverlay(),
                normalized.showMtbTrailsOverlay(),
                normalized.showRailwayOverlay(),
                normalized.showSlopesOverlay(),
                normalized.showRidingOverlay(),
                normalized.showSkatingOverlay(),
                normalized.showPlacesOverlay(),
                normalized.showMapPhotos(),
                normalized.followDeviceLocation(),
                normalized.keepScreenAwake(),
                normalized.showGpsCoordinates(),
                normalized.baseLayerId(),
                normalized.secondaryBaseLayerId(),
                normalized.basemapBlend(),
                normalized.reliefAltitudeAuto(),
                normalized.disabledPoiPhotoSources(),
                normalized.showPoiPhotoPins(),
                normalized.reliefLabelsOnTop(),
                normalized.reliefBuildings(),
                normalized.reliefMapLines(),
                normalized.showDirectionArrows(),
                true
        );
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
                null
        ));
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
}
