package com.pat.controller.dto;

/** Release facts returned by the public MusicBrainz catalog. */
public record MusicBrainzReleaseDto(
        String id,
        String title,
        String date,
        String country,
        String label,
        Integer trackCount,
        String musicbrainzUrl,
        String coverUrl
) {
}
