package com.pat.controller.dto;

/** Artist and release pages for one Deezer selection. Either side may be absent. */
public record MusicBrainzDossierDto(
        MusicBrainzArtistDto artist,
        MusicBrainzReleaseDto release
) {
}
