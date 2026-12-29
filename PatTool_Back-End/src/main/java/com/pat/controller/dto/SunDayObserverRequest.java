package com.pat.controller.dto;

public record SunDayObserverRequest(
        Double latitude,
        Double longitude,
        Double altitudeM,
        String timeZone
) {
}
