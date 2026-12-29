package com.pat.controller;

import com.pat.controller.dto.SunDayObserverRequest;
import com.pat.controller.dto.SunDayPointDto;
import com.pat.controller.dto.SunDaySeriesDto;
import com.pat.service.CurrentMemberService;
import com.pat.service.SunDayService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Computed sunrise / sunset series. Nothing is stored.
 */
@RestController
@RequestMapping("/api/sun-days")
public class SunDayRestController {

    private final SunDayService sunDayService;
    private final CurrentMemberService currentMemberService;

    public SunDayRestController(SunDayService sunDayService, CurrentMemberService currentMemberService) {
        this.sunDayService = sunDayService;
        this.currentMemberService = currentMemberService;
    }

    @GetMapping("/day")
    public ResponseEntity<SunDayPointDto> day(
            @RequestParam("lat") Double lat,
            @RequestParam("lon") Double lon,
            @RequestParam(value = "alt", required = false) Double alt,
            @RequestParam(value = "tz", required = false) String tz) {
        if (currentMemberService.currentMember() == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            return ResponseEntity.ok(sunDayService.today(new SunDayObserverRequest(lat, lon, alt, tz)));
        } catch (IllegalArgumentException ex) {
            return ResponseEntity.badRequest().build();
        }
    }

    @GetMapping("/series")
    public ResponseEntity<SunDaySeriesDto> series(
            @RequestParam("lat") Double lat,
            @RequestParam("lon") Double lon,
            @RequestParam(value = "alt", required = false) Double alt,
            @RequestParam(value = "tz", required = false) String tz) {
        if (currentMemberService.currentMember() == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            return ResponseEntity.ok(sunDayService.series(new SunDayObserverRequest(lat, lon, alt, tz)));
        } catch (IllegalArgumentException ex) {
            return ResponseEntity.badRequest().build();
        }
    }
}
