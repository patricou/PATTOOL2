package com.pat.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.server.PathContainer;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Only content-hashed files may be cached for a year: a wrong match would freeze a file in browsers. */
class WebConfigHashedFilesTest {

    private final PathPattern pattern = new PathPatternParser().parse(WebConfig.HASHED_BUILD_FILES);

    @ParameterizedTest
    @ValueSource(strings = {
            "/main.85d2624d927bd30f.js",
            "/2537.53ac2509f2e05918.js",
            "/styles.1a9218e0343dfd3c.css",
            "/fontawesome-webfont.da909aa098b0ee2d.svg"
    })
    void matchesHashedBuildFiles(String path) {
        assertTrue(pattern.matches(PathContainer.parsePath(path)));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "/",
            "/index.html",
            "/favicon.ico",
            "/manifest.webmanifest",
            "/main.js",
            "/assets/i18n/fr.json",
            "/assets/main.85d2624d927bd30f.js",
            "/api/members"
    })
    void ignoresEverythingElse(String path) {
        assertFalse(pattern.matches(PathContainer.parsePath(path)));
    }

    @Test
    void resolvesToTheFileName() {
        PathContainer path = PathContainer.parsePath("/main.85d2624d927bd30f.js");
        assertEquals("main.85d2624d927bd30f.js", pattern.extractPathWithinPattern(path).value());
    }
}
