package com.pat.controller;

import com.pat.controller.dto.AirQualityDto;
import com.pat.service.OpenMeteoAirQualityService;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Open-Meteo air quality for the weather pages.
 * {@code GET /api/external/weather/air-quality?lat=48.85&lon=2.35}
 */
@RestController
@RequestMapping("/api/external/weather")
public class AirQualityRestController {

    private final OpenMeteoAirQualityService openMeteoAirQualityService;

    public AirQualityRestController(OpenMeteoAirQualityService openMeteoAirQualityService) {
        this.openMeteoAirQualityService = openMeteoAirQualityService;
    }

    @GetMapping(value = "/air-quality", produces = MediaType.APPLICATION_JSON_VALUE)
    public AirQualityDto airQuality(
            @RequestParam("lat") Double lat,
            @RequestParam("lon") Double lon) {
        return openMeteoAirQualityService.current(lat, lon);
    }
}
