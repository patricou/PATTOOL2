package com.pat.controller;

import com.pat.controller.dto.OpenAgendaPageDto;
import com.pat.service.OpenAgendaCatalogService;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Public OpenAgenda events for the calendar.
 * {@code GET /api/calendar/openagenda?city=Paris&from=2026-12-01T00:00:00Z&to=2026-12-31T23:59:59Z}
 */
@RestController
@RequestMapping("/api/calendar/openagenda")
public class CalendarOpenAgendaRestController {

    private final OpenAgendaCatalogService openAgendaCatalogService;

    public CalendarOpenAgendaRestController(OpenAgendaCatalogService openAgendaCatalogService) {
        this.openAgendaCatalogService = openAgendaCatalogService;
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public OpenAgendaPageDto events(
            @RequestParam("city") String city,
            @RequestParam("from") String from,
            @RequestParam("to") String to) {
        return openAgendaCatalogService.events(city, from, to);
    }
}
