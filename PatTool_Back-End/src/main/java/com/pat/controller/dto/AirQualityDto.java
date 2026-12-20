package com.pat.controller.dto;

import java.util.List;

/** Current air quality and a short hourly outlook from Open-Meteo. */
public record AirQualityDto(
        String error,
        Double latitude,
        Double longitude,
        String time,
        Integer europeanAqi,
        Double pm25,
        Double pm10,
        Double uvIndex,
        Double ozone,
        Double nitrogenDioxide,
        Double alderPollen,
        Double birchPollen,
        Double grassPollen,
        Double mugwortPollen,
        Double olivePollen,
        Double ragweedPollen,
        List<AirQualityHourDto> hours
) {
    public static AirQualityDto failure(String error) {
        return new AirQualityDto(
                error, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, List.of());
    }
}
