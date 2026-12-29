package com.pat.controller;

import com.pat.controller.dto.SunDayObserverRequest;
import com.pat.controller.dto.SunDaySeriesDto;
import com.pat.repo.domain.SunDayRecord;
import com.pat.service.CurrentMemberService;
import com.pat.service.SunDayService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * Sunrise / sunset archive. Rows are keyed by position and day, not by user.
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

    @PostMapping("/record")
    public ResponseEntity<SunDayRecord> record(@RequestBody SunDayObserverRequest request) {
        if (currentMemberService.currentMember() == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            return ResponseEntity.ok(sunDayService.rememberObserverAndRecordToday(request));
        } catch (IllegalArgumentException ex) {
            return ResponseEntity.badRequest().build();
        }
    }

    @GetMapping
    public ResponseEntity<List<SunDayRecord>> history(
            @RequestParam("lat") Double lat,
            @RequestParam("lon") Double lon,
            @RequestParam(value = "alt", required = false) Double alt,
            @RequestParam(value = "tz", required = false) String tz) {
        if (currentMemberService.currentMember() == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            return ResponseEntity.ok(sunDayService.history(new SunDayObserverRequest(lat, lon, alt, tz)));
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
