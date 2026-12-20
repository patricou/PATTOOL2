package com.pat.controller.dto;

/** One streaming, rental or purchase offer for a TMDB title. */
public record TmdbWatchProviderDto(
        int id,
        String name,
        String logoUrl
) {
}
