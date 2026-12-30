package com.pat.controller;

import com.pat.controller.dto.UserTickerDto;
import com.pat.service.UserTickerPreferenceService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Bandeaux défilants mémorisés pour l'utilisateur courant.
 * {@code GET} renvoie 204 tant que l'utilisateur n'a pas encore de choix enregistré.
 */
@RestController
@RequestMapping("/api/external/tickers")
public class UserTickerController {

    private static final Logger log = LoggerFactory.getLogger(UserTickerController.class);

    private final UserTickerPreferenceService userTickerPreferenceService;

    public UserTickerController(UserTickerPreferenceService userTickerPreferenceService) {
        this.userTickerPreferenceService = userTickerPreferenceService;
    }

    @GetMapping("/{page}")
    public ResponseEntity<UserTickerDto> getTicker(@PathVariable String page) {
        if (!userTickerPreferenceService.isKnownPage(page)) {
            return ResponseEntity.badRequest().build();
        }
        String sub = currentJwtSubject();
        if (sub == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        return userTickerPreferenceService.findForSubject(page, sub)
                .map(enabled -> ResponseEntity.ok(new UserTickerDto(enabled)))
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @PutMapping("/{page}")
    public ResponseEntity<UserTickerDto> setTicker(@PathVariable String page, @RequestBody UserTickerDto body) {
        if (!userTickerPreferenceService.isKnownPage(page)) {
            return ResponseEntity.badRequest().build();
        }
        String sub = currentJwtSubject();
        if (sub == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        if (body == null || body.enabled() == null) {
            return ResponseEntity.badRequest().build();
        }
        try {
            boolean saved = userTickerPreferenceService.saveForSubject(page, sub, body.enabled());
            return ResponseEntity.ok(new UserTickerDto(saved));
        } catch (Exception e) {
            log.warn("Ticker save failed for {}: {}", page, e.getMessage());
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build();
        }
    }

    private String currentJwtSubject() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof Jwt jwt)) {
            return null;
        }
        String sub = jwt.getSubject();
        return StringUtils.hasText(sub) ? sub.trim() : null;
    }
}
