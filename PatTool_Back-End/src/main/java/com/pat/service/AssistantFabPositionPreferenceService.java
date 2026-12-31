package com.pat.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.AssistantFabPositionDto;
import com.pat.repo.domain.AppParameter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.Optional;

/**
 * Position du bouton Assistant PatTool par utilisateur, stockée dans
 * {@code appParameters} sous la clé {@code assistant.fab-position.&lt;username&gt;}.
 */
@Service
public class AssistantFabPositionPreferenceService {

    private static final Logger log = LoggerFactory.getLogger(AssistantFabPositionPreferenceService.class);

    static final String PARAM_KEY_PREFIX = "assistant.fab-position.";

    private final AppParameterService appParameterService;
    private final ObjectMapper objectMapper;
    private final UserOwnerService userOwnerService;

    public AssistantFabPositionPreferenceService(
            AppParameterService appParameterService,
            ObjectMapper objectMapper,
            UserOwnerService userOwnerService) {
        this.appParameterService = appParameterService;
        this.objectMapper = objectMapper;
        this.userOwnerService = userOwnerService;
    }

    public Optional<AssistantFabPositionDto> findForSubject(String jwtSubject) {
        Optional<AppParameter> row = userOwnerService.findParam(PARAM_KEY_PREFIX, jwtSubject);
        if (row.isEmpty()) {
            return Optional.empty();
        }
        String raw = row.get().getParamValue();
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        try {
            AssistantFabPositionDto dto = objectMapper.readValue(raw, AssistantFabPositionDto.class);
            AssistantFabPositionDto normalized = normalize(dto);
            return normalized == null ? Optional.empty() : Optional.of(normalized);
        } catch (JsonProcessingException e) {
            log.debug("assistant.fab-position JSON illisible: {}", e.getMessage());
            return Optional.empty();
        }
    }

    public AssistantFabPositionDto saveForSubject(String jwtSubject, AssistantFabPositionDto dto) {
        AssistantFabPositionDto normalized = normalize(dto);
        if (normalized == null) {
            throw new IllegalArgumentException("invalid assistant fab position");
        }
        String key = userOwnerService.writeKey(PARAM_KEY_PREFIX, jwtSubject);
        try {
            String json = objectMapper.writeValueAsString(normalized);
            appParameterService.setJson(
                    key,
                    json,
                    "Assistant: position du bouton flottant choisie par l'utilisateur (JSON).");
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Serialization assistant fab position", e);
        }
        userOwnerService.dropAliasKeys(PARAM_KEY_PREFIX, jwtSubject);
        return normalized;
    }

    static AssistantFabPositionDto normalize(AssistantFabPositionDto dto) {
        if (dto == null || dto.xRatio() == null || dto.yRatio() == null) {
            return null;
        }
        double x = dto.xRatio();
        double y = dto.yRatio();
        if (!Double.isFinite(x) || !Double.isFinite(y)) {
            return null;
        }
        return new AssistantFabPositionDto(clamp01(x), clamp01(y));
    }

    private static double clamp01(double value) {
        if (value < 0d) {
            return 0d;
        }
        if (value > 1d) {
            return 1d;
        }
        return value;
    }
}
