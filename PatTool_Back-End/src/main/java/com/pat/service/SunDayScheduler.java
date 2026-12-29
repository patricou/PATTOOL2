package com.pat.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Writes today's sunrise / sunset row for each known position.
 * The hourly tick only inserts when that position has no row yet for the civil day.
 */
@Component
public class SunDayScheduler {

    private static final Logger log = LoggerFactory.getLogger(SunDayScheduler.class);

    private final SunDayService sunDayService;

    public SunDayScheduler(SunDayService sunDayService) {
        this.sunDayService = sunDayService;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recordOnStartup() {
        try {
            sunDayService.recordTodayForKnownPositions();
        } catch (Exception ex) {
            log.warn("Sun day startup record failed: {}", ex.getMessage());
        }
    }

    @Scheduled(cron = "0 20 * * * *")
    public void recordHourly() {
        try {
            sunDayService.recordTodayForKnownPositions();
        } catch (Exception ex) {
            log.warn("Sun day daily record failed: {}", ex.getMessage());
        }
    }
}
