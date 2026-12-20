package com.pat.controller.dto;

import java.util.List;

/** One public OpenAgenda occurrence shown on the PatTool calendar. */
public record OpenAgendaEventDto(
        String uid,
        String title,
        String start,
        String end,
        boolean allDay,
        String city,
        String venue,
        String address,
        String url,
        String imageUrl,
        String conditions,
        List<String> keywords
) {
}
