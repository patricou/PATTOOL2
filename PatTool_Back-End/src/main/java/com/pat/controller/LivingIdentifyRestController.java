package com.pat.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.pat.service.LivingIdentifyService;
import com.pat.service.LivingIdentifyService.IdentifyOptions;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * Photo identification for the Monde → Vivant page.
 * {@code POST /api/external/living/identify}
 * {@code GET /api/external/living/taxon/{id}}
 */
@RestController
@RequestMapping("/api/external/living")
public class LivingIdentifyRestController {

    private final LivingIdentifyService livingIdentifyService;

    public LivingIdentifyRestController(LivingIdentifyService livingIdentifyService) {
        this.livingIdentifyService = livingIdentifyService;
    }

    @PostMapping(value = "/identify", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<JsonNode> identify(
            @RequestParam("image") MultipartFile image,
            @RequestParam(value = "useGps", defaultValue = "false") boolean useGps,
            @RequestParam(value = "lat", required = false) Double lat,
            @RequestParam(value = "lng", required = false) Double lng,
            @RequestParam(value = "useDate", defaultValue = "false") boolean useDate,
            @RequestParam(value = "observedOn", required = false) String observedOn,
            @RequestParam(value = "lang", required = false) String lang,
            @RequestParam(value = "group", required = false) String group,
            @RequestParam(value = "limit", required = false) Integer limit,
            @RequestParam(value = "wikipedia", defaultValue = "true") boolean wikipedia,
            @RequestParam(value = "nearby", defaultValue = "false") boolean nearby,
            @RequestParam(value = "radiusKm", required = false) Integer radiusKm,
            @RequestParam(value = "inatToken", required = false) String inatToken) throws Exception {
        if (image == null || image.isEmpty()) {
            return ResponseEntity.badRequest().build();
        }
        IdentifyOptions options = new IdentifyOptions(
                useGps, lat, lng, useDate, observedOn, lang, group,
                limit == null ? 5 : limit, wikipedia, nearby,
                radiusKm == null ? 25 : radiusKm, inatToken);
        return ResponseEntity.ok(livingIdentifyService.identify(image.getBytes(), image.getContentType(), options));
    }

    @GetMapping("/taxon/{id}")
    public ResponseEntity<JsonNode> taxon(
            @PathVariable("id") int id,
            @RequestParam(value = "useGps", defaultValue = "false") boolean useGps,
            @RequestParam(value = "lat", required = false) Double lat,
            @RequestParam(value = "lng", required = false) Double lng,
            @RequestParam(value = "lang", required = false) String lang,
            @RequestParam(value = "wikipedia", defaultValue = "true") boolean wikipedia,
            @RequestParam(value = "nearby", defaultValue = "false") boolean nearby,
            @RequestParam(value = "radiusKm", required = false) Integer radiusKm) {
        IdentifyOptions options = new IdentifyOptions(
                useGps, lat, lng, false, "", lang, "all",
                5, wikipedia, nearby, radiusKm == null ? 25 : radiusKm, "");
        return ResponseEntity.ok(livingIdentifyService.taxon(id, options));
    }
}
