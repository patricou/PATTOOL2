package com.pat.controller.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

public final class GaiaDtos {

    private GaiaDtos() {}

    public record GaiaQueryRequest(String adql, Integer maxrec) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record GaiaTable(
            List<String> columns,
            List<List<String>> rows,
            int rowCount,
            boolean truncated,
            String source
    ) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record GaiaJob(String jobId, String phase, String message) {}

    public record GaiaAvailability(boolean available, String note) {}

    public record GaiaCapabilities(List<String> accessUrls) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record GaiaLink(
            String id,
            String semantics,
            String description,
            String contentType,
            String contentLength,
            String retrievalType,
            String accessUrl
    ) {}

    public record GaiaDataLink(String id, String release, List<GaiaLink> links) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ApiError(String code, String message) {}
}
