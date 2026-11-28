package com.pat.controller;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Last lines of the three PATTOOL server logs. Administrators only.
 */
@RestController
@RequestMapping("/api/system/logs")
public class ServerLogsController {

    private static final int MAX_LINES = 500;
    private static final int MAX_BYTES = 1_500_000;

    @Value("${pattool.logs.dir:}")
    private String logsDir;

    private static final List<LogFile> LOG_FILES = List.of(
            new LogFile("startup", "pat-desktop-startup.log"),
            new LogFile("restart", "pattool-restart.log"),
            new LogFile("spring", "spring.log")
    );

    @GetMapping
    public ResponseEntity<Map<String, Object>> logs() {
        if (!hasAdminRole()) {
            Map<String, Object> denied = new LinkedHashMap<>();
            denied.put("success", false);
            denied.put("message", "Admin role required");
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(denied);
        }

        Path dir = logsDirectory();
        List<Map<String, Object>> logs = new ArrayList<>();
        for (LogFile logFile : LOG_FILES) {
            Path path = dir.resolve(logFile.fileName).normalize();
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", logFile.id);
            item.put("fileName", logFile.fileName);
            if (!path.startsWith(dir) || !Files.isRegularFile(path)) {
                item.put("missing", true);
                item.put("lines", List.of());
                item.put("modifiedAt", null);
                logs.add(item);
                continue;
            }
            try {
                item.put("missing", false);
                item.put("lines", tail(path));
                item.put("modifiedAt", Instant.ofEpochMilli(Files.getLastModifiedTime(path).toMillis()).toString());
            } catch (IOException e) {
                item.put("missing", false);
                item.put("error", e.getMessage());
                item.put("lines", List.of());
                item.put("modifiedAt", null);
            }
            logs.add(item);
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("startedAt", Instant.ofEpochMilli(ManagementFactory.getRuntimeMXBean().getStartTime()).toString());
        body.put("directory", dir.toString());
        body.put("logs", logs);
        return ResponseEntity.ok(body);
    }

    private Path logsDirectory() {
        String configured = logsDir == null ? "" : logsDir.trim();
        Path dir = configured.isEmpty()
                ? Paths.get(System.getProperty("user.dir", "."), "logs")
                : Paths.get(configured);
        return dir.toAbsolutePath().normalize();
    }

    private static List<String> tail(Path path) throws IOException {
        long size = Files.size(path);
        try (RandomAccessFile file = new RandomAccessFile(path.toFile(), "r")) {
            long start = Math.max(0, size - MAX_BYTES);
            file.seek(start);
            byte[] buffer = new byte[(int) (size - start)];
            file.readFully(buffer);
            String text = new String(buffer, StandardCharsets.UTF_8);
            if (start > 0) {
                int newline = text.indexOf('\n');
                if (newline >= 0 && newline + 1 < text.length()) {
                    text = text.substring(newline + 1);
                }
            }
            String[] lines = text.split("\\R", -1);
            int from = Math.max(0, lines.length - MAX_LINES);
            return new ArrayList<>(Arrays.asList(lines).subList(from, lines.length));
        }
    }

    private static boolean hasAdminRole() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null) {
            return false;
        }
        if (isAdminAuthority(authentication.getAuthorities())) {
            return true;
        }
        if (authentication.getPrincipal() instanceof Jwt jwt) {
            return jwtHasAdmin(jwt);
        }
        return false;
    }

    private static boolean isAdminAuthority(Collection<? extends GrantedAuthority> authorities) {
        if (authorities == null) {
            return false;
        }
        for (GrantedAuthority authority : authorities) {
            if (authority == null || authority.getAuthority() == null) {
                continue;
            }
            String name = authority.getAuthority().toLowerCase(Locale.ROOT);
            if (name.equals("role_admin") || name.equals("admin")) {
                return true;
            }
        }
        return false;
    }

    /** Same places as the Angular KeycloakService.hasAdminRole check. */
    private static boolean jwtHasAdmin(Jwt jwt) {
        if (rolesContainAdmin(jwt.getClaimAsMap("realm_access"))) {
            return true;
        }
        Map<String, Object> resourceAccess = jwt.getClaimAsMap("resource_access");
        if (resourceAccess == null) {
            return false;
        }
        for (Object client : resourceAccess.values()) {
            if (client instanceof Map<?, ?> clientMap && rolesContainAdmin(clientMap)) {
                return true;
            }
        }
        return false;
    }

    private static boolean rolesContainAdmin(Map<?, ?> access) {
        if (access == null) {
            return false;
        }
        Object roles = access.get("roles");
        if (!(roles instanceof List<?> list)) {
            return false;
        }
        for (Object role : list) {
            if (role instanceof String name && name.equalsIgnoreCase("admin")) {
                return true;
            }
        }
        return false;
    }

    private record LogFile(String id, String fileName) {
    }
}
