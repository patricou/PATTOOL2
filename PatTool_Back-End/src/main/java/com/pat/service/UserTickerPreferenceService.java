package com.pat.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.UserTickerDto;
import com.pat.repo.domain.AppParameter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.Optional;

/**
 * Interrupteurs de bandeaux défilants, par username, dans {@code appParameters}.
 * Les pages déjà persistées ailleurs (actualités, viseur, Deezer) gardent leur clé.
 */
@Service
public class UserTickerPreferenceService {

    private static final Logger log = LoggerFactory.getLogger(UserTickerPreferenceService.class);

    private static final Map<String, String> PREFIX_BY_PAGE = Map.of(
            "radio", "radio.ticker.",
            "tv", "tv.ticker.",
            "youtube", "youtube.ticker.",
            "currency", "currency.ticker.",
            "stock", "stock.ticker.",
            "globe", "globe.iss.ticker."
    );

    private final AppParameterService appParameterService;
    private final ObjectMapper objectMapper;
    private final UserOwnerService userOwnerService;

    public UserTickerPreferenceService(
            AppParameterService appParameterService,
            ObjectMapper objectMapper,
            UserOwnerService userOwnerService) {
        this.appParameterService = appParameterService;
        this.objectMapper = objectMapper;
        this.userOwnerService = userOwnerService;
    }

    public boolean isKnownPage(String page) {
        return page != null && PREFIX_BY_PAGE.containsKey(page);
    }

    public Optional<Boolean> findForSubject(String page, String jwtSubject) {
        String prefix = PREFIX_BY_PAGE.get(page);
        if (prefix == null) {
            return Optional.empty();
        }
        Optional<AppParameter> row = userOwnerService.findParam(prefix, jwtSubject);
        if (row.isEmpty()) {
            return Optional.empty();
        }
        String raw = row.get().getParamValue();
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        try {
            UserTickerDto dto = objectMapper.readValue(raw, UserTickerDto.class);
            return dto != null && dto.enabled() != null ? Optional.of(dto.enabled()) : Optional.empty();
        } catch (JsonProcessingException e) {
            String v = raw.trim();
            if ("true".equalsIgnoreCase(v) || "1".equals(v)) {
                return Optional.of(true);
            }
            if ("false".equalsIgnoreCase(v) || "0".equals(v)) {
                return Optional.of(false);
            }
            log.debug("{} ticker illisible: {}", page, e.getMessage());
            return Optional.empty();
        }
    }

    public boolean saveForSubject(String page, String jwtSubject, boolean enabled) {
        String prefix = PREFIX_BY_PAGE.get(page);
        if (prefix == null) {
            throw new IllegalArgumentException("Unknown ticker page");
        }
        String key = userOwnerService.writeKey(prefix, jwtSubject);
        try {
            String json = objectMapper.writeValueAsString(new UserTickerDto(enabled));
            appParameterService.setJson(
                    key,
                    json,
                    "Bandeau défilant " + page + " choisi par l'utilisateur (JSON).");
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Serialization ticker " + page, e);
        }
        userOwnerService.dropAliasKeys(prefix, jwtSubject);
        return enabled;
    }
}
