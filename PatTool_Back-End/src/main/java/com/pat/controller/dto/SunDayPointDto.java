package com.pat.controller.dto;

public record SunDayPointDto(
        String date,
        String sunriseLocal,
        String sunsetLocal,
        Double sunriseMinute,
        Double sunsetMinute,
        Integer sunriseDeltaSec,
        Integer sunsetDeltaSec,
        Integer dayLengthSec,
        Integer dayLengthDeltaSec,
        boolean forecast
) {
}
