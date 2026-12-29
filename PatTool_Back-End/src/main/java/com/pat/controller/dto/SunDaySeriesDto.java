package com.pat.controller.dto;

import java.util.List;

public record SunDaySeriesDto(
        Double latitude,
        Double longitude,
        Double altitudeM,
        String timeZone,
        String today,
        List<SunDayPointDto> points
) {
}
