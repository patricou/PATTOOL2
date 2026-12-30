package com.pat.controller;

import com.pat.controller.dto.MusicBrainzDossierDto;
import com.pat.service.MusicBrainzCatalogService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Map;

/**
 * MusicBrainz artist and release dossier (read-only).
 * {@code GET /api/external/musicbrainz/dossier?artist=Daft%20Punk&album=Discovery}
 */
@RestController
@RequestMapping("/api/external/musicbrainz")
public class MusicBrainzRestController {

    private final MusicBrainzCatalogService musicBrainzCatalogService;

    public MusicBrainzRestController(MusicBrainzCatalogService musicBrainzCatalogService) {
        this.musicBrainzCatalogService = musicBrainzCatalogService;
    }

    @GetMapping("/dossier")
    public ResponseEntity<?> dossier(
            @RequestParam("artist") String artist,
            @RequestParam(value = "album", required = false) String album) {
        if (MusicBrainzCatalogService.cleanQuery(artist).isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Invalid artist"));
        }
        try {
            MusicBrainzDossierDto body = musicBrainzCatalogService.dossier(artist, album);
            boolean albumAsked = album != null && !album.isBlank();
            boolean complete = body.artist() != null && (!albumAsked || body.release() != null);
            CacheControl cache = complete
                    ? CacheControl.maxAge(Duration.ofHours(1)).cachePublic()
                    : CacheControl.maxAge(Duration.ofSeconds(15)).cachePublic();
            return ResponseEntity.ok()
                    .cacheControl(cache)
                    .body(body);
        } catch (MusicBrainzCatalogService.UpstreamException e) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(Map.of("error", "MusicBrainz indisponible"));
        }
    }
}
