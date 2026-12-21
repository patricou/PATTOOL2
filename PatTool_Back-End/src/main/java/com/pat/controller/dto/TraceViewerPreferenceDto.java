package com.pat.controller.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/**
 * Per-user trace viewer UI switches and basemap choice (Leaflet modal).
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record TraceViewerPreferenceDto(
        Boolean showAddress,
        Boolean showWeather,
        Boolean showWeatherStations,
        Boolean autoRefreshRadar,
        Boolean showHikingTrailsOverlay,
        Boolean showCyclingTrailsOverlay,
        Boolean showMtbTrailsOverlay,
        Boolean showRailwayOverlay,
        Boolean showSlopesOverlay,
        Boolean showRidingOverlay,
        Boolean showSkatingOverlay,
        Boolean showPlacesOverlay,
        Boolean showMapPhotos,
        Boolean followDeviceLocation,
        Boolean keepScreenAwake,
        Boolean showGpsCoordinates,
        String baseLayerId,
        /** Empty when the viewer shows a single basemap. */
        String secondaryBaseLayerId,
        /** 0 = first basemap only, 100 = second basemap only. */
        Integer basemapBlend,
        /** When true, the 3D camera realigns its altitude when movement stops. */
        Boolean reliefAltitudeAuto,
        /** Photo sites the user turned off. Missing or empty means every site is searched. */
        List<String> disabledPoiPhotoSources,
        /** Thumbnails of geotagged photos drawn on the map. */
        Boolean showPoiPhotoPins,
        /** Vector 3D names and texts stay above a second basemap. */
        Boolean reliefLabelsOnTop,
        /** Building volumes on every 3D basemap. */
        Boolean reliefBuildings,
        /** Contours, paths, lifts, pistes, cycle routes and protected areas on every basemap. */
        Boolean reliefMapLines,
        /** Green direction arrows and their distance. */
        Boolean showDirectionArrows,
        /** Last 2D / 3D choice. Default true: relief maps open in 3D. */
        Boolean relief3d,
        /** Altitude rainbow on the 3D relief. */
        Boolean elevationColors,
        /** Use the tile pack stored on this device. */
        Boolean offlineUseDevice,
        /** Last 3D camera tilt, degrees. */
        Integer reliefPitch,
        /** north, heading or fixed. */
        String mapOrientation,
        /** Mobile: phone tilt drives the 3D camera while Nord is on. */
        Boolean reliefTiltFollow,
        /** Photo search radius in metres. */
        Integer poiPhotoRadiusM,
        /** Last cartes.gouv.fr embed layer. */
        String cartesGouvLayerId,
        /** Custom photo card position. A zero-size box means the default corner. */
        PoiPhotoBoxPref poiPhotoBox,
        /** Last map center. Null until the viewer has been closed once. */
        Double mapCenterLat,
        Double mapCenterLng,
        /** Last Leaflet zoom. */
        Double mapZoom,
        /** Last map direction, degrees, same frame as the flat map. */
        Double mapBearing,
        Boolean persisted
) {
    public record PoiPhotoBoxPref(Integer left, Integer top, Integer width, Integer height) {}
}
