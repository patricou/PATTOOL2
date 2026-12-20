package com.pat.controller.dto;

import java.util.List;

/** Artist facts returned by the public MusicBrainz catalog. */
public record MusicBrainzArtistDto(
        String id,
        String name,
        String type,
        String country,
        String area,
        String begin,
        String end,
        boolean ended,
        String disambiguation,
        List<String> tags,
        String website,
        String wikipediaUrl,
        String musicbrainzUrl
) {
}
