package com.pat.controller.dto;

import java.util.List;

/** OpenAgenda events overlapping a calendar range. */
public record OpenAgendaPageDto(
        String error,
        String city,
        List<OpenAgendaEventDto> events
) {
    public static OpenAgendaPageDto failure(String error) {
        return new OpenAgendaPageDto(error, null, List.of());
    }
}
