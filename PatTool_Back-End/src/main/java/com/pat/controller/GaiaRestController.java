package com.pat.controller;

import com.pat.controller.dto.GaiaDtos.ApiError;
import com.pat.controller.dto.GaiaDtos.GaiaAvailability;
import com.pat.controller.dto.GaiaDtos.GaiaCapabilities;
import com.pat.controller.dto.GaiaDtos.GaiaDataLink;
import com.pat.controller.dto.GaiaDtos.GaiaJob;
import com.pat.controller.dto.GaiaDtos.GaiaQueryRequest;
import com.pat.controller.dto.GaiaDtos.GaiaTable;
import com.pat.service.GaiaProxyException;
import com.pat.service.GaiaProxyService;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Proxy lecture seule de l'archive ESA Gaia.
 * <ul>
 *   <li>{@code GET /api/external/gaia/availability}</li>
 *   <li>{@code GET /api/external/gaia/capabilities}</li>
 *   <li>{@code POST /api/external/gaia/query}</li>
 *   <li>{@code GET /api/external/gaia/glots}</li>
 *   <li>{@code POST /api/external/gaia/jobs}</li>
 *   <li>{@code GET /api/external/gaia/jobs/{jobId}}</li>
 *   <li>{@code GET /api/external/gaia/jobs/{jobId}/results}</li>
 *   <li>{@code DELETE /api/external/gaia/jobs/{jobId}}</li>
 *   <li>{@code GET /api/external/gaia/datalink}</li>
 *   <li>{@code GET /api/external/gaia/datalink/product}</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/external/gaia")
public class GaiaRestController {

    private final GaiaProxyService gaiaProxyService;

    public GaiaRestController(GaiaProxyService gaiaProxyService) {
        this.gaiaProxyService = gaiaProxyService;
    }

    @GetMapping("/availability")
    public GaiaAvailability availability() {
        return gaiaProxyService.availability();
    }

    @GetMapping("/capabilities")
    public GaiaCapabilities capabilities() {
        return gaiaProxyService.capabilities();
    }

    @PostMapping("/query")
    public GaiaTable query(@RequestBody GaiaQueryRequest request) {
        return gaiaProxyService.query(request == null ? null : request.adql(), rows(request));
    }

    @GetMapping("/glots")
    public GaiaTable glots(@RequestParam String keyword, @RequestParam(defaultValue = "50") int maxrec) {
        return gaiaProxyService.glots(keyword, maxrec);
    }

    @PostMapping("/jobs")
    public GaiaJob startJob(@RequestBody GaiaQueryRequest request) {
        return gaiaProxyService.startJob(request == null ? null : request.adql(), rows(request));
    }

    @GetMapping("/jobs/{jobId}")
    public GaiaJob job(@PathVariable String jobId) {
        return gaiaProxyService.job(jobId);
    }

    @GetMapping("/jobs/{jobId}/results")
    public GaiaTable jobResults(@PathVariable String jobId, @RequestParam(defaultValue = "50") int maxrec) {
        return gaiaProxyService.jobResults(jobId, maxrec);
    }

    @DeleteMapping("/jobs/{jobId}")
    public ResponseEntity<Void> deleteJob(@PathVariable String jobId) {
        gaiaProxyService.deleteJob(jobId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/datalink")
    public GaiaDataLink datalink(
            @RequestParam String id,
            @RequestParam(defaultValue = "Gaia DR4") String release) {
        return gaiaProxyService.datalink(id, release);
    }

    @GetMapping("/datalink/product")
    public ResponseEntity<String> product(
            @RequestParam String id,
            @RequestParam(defaultValue = "Gaia DR4") String release,
            @RequestParam String retrievalType,
            @RequestParam(defaultValue = "CSV") String format) {
        String body = gaiaProxyService.product(id, release, retrievalType, format);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("text/plain;charset=UTF-8"))
                .body(body);
    }

    @ExceptionHandler(GaiaProxyException.class)
    public ResponseEntity<ApiError> gaiaError(GaiaProxyException ex) {
        HttpStatus status = switch (ex.code()) {
            case "bad_request", "rejected" -> HttpStatus.BAD_REQUEST;
            case "query" -> HttpStatus.UNPROCESSABLE_ENTITY;
            case "too_large" -> HttpStatus.PAYLOAD_TOO_LARGE;
            case "not_found" -> HttpStatus.NOT_FOUND;
            case "timeout" -> HttpStatus.GATEWAY_TIMEOUT;
            case "overloaded" -> HttpStatus.SERVICE_UNAVAILABLE;
            default -> HttpStatus.BAD_GATEWAY;
        };
        return ResponseEntity.status(status).body(new ApiError(ex.code(), ex.detail()));
    }

    private static int rows(GaiaQueryRequest request) {
        if (request == null || request.maxrec() == null) {
            return 50;
        }
        return request.maxrec();
    }
}
