package com.pat.controller.dto;

/** One hourly air-quality sample. */
public record AirQualityHourDto(
        String time,
        Integer europeanAqi,
        Double pm25,
        Double uvIndex
) {
}
