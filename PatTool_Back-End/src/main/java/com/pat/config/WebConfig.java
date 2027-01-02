package com.pat.config;

import com.pat.converter.StringToMemberConverter;
import org.springframework.boot.web.server.MimeMappings;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.server.servlet.ConfigurableServletWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.format.FormatterRegistry;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.concurrent.TimeUnit;

/**
 * Web configuration to register custom converters
 */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    /** Root files whose name contains the 16-hex-digit content hash added by the Angular build. */
    static final String HASHED_BUILD_FILES =
            "/{file:.+\\.[0-9a-f]{16}\\.(?:js|css|woff2?|ttf|eot|svg|png|jpe?g|gif|webp)}";

    @Override
    public void addFormatters(FormatterRegistry registry) {
        registry.addConverter(new StringToMemberConverter());
    }

    /**
     * MapLibre worker modules (.mjs) must be served as JavaScript for module workers.
     */
    @Bean
    public WebServerFactoryCustomizer<ConfigurableServletWebServerFactory> mjsMimeTypeCustomizer() {
        return factory -> {
            MimeMappings mappings = new MimeMappings(MimeMappings.DEFAULT);
            mappings.add("mjs", "text/javascript");
            factory.setMimeMappings(mappings);
        };
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        // Large background clips: long cache so refresh reuses disk cache (URL is stable under assets/video/).
        registry.addResourceHandler("/assets/video/**")
                .addResourceLocations("classpath:/static/assets/video/")
                .setCacheControl(CacheControl.maxAge(30, TimeUnit.DAYS).cachePublic());

        registry.addResourceHandler("/assets/i18n/**")
                .addResourceLocations("classpath:/static/assets/i18n/")
                .setCacheControl(CacheControl.maxAge(14, TimeUnit.DAYS).cachePublic());

        registry.addResourceHandler("/assets/images/**")
                .addResourceLocations("classpath:/static/assets/images/")
                .setCacheControl(CacheControl.maxAge(30, TimeUnit.DAYS).cachePublic());

        // Depth model (26 MB): the file name carries its version, so the browser can keep it.
        registry.addResourceHandler("/assets/models/**")
                .addResourceLocations("classpath:/static/assets/models/")
                .setCacheControl(CacheControl.maxAge(30, TimeUnit.DAYS).cachePublic());

        // Angular build output (main.<hash>.js, 2537.<hash>.js, styles.<hash>.css, fonts...).
        // The hash changes with the content, so these never need to be downloaded twice.
        // index.html has no hash and stays no-store: a new deployment is picked up at once.
        registry.addResourceHandler(HASHED_BUILD_FILES)
                .addResourceLocations("classpath:/static/")
                .setCacheControl(CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable());

        // Register static resource handlers for Angular app
        // Note: We use specific patterns to avoid interfering with API endpoints
        // API endpoints (/api/**) are handled by controllers and should not be intercepted here
        registry.addResourceHandler("/assets/**", "/*.js", "/*.js.map", "/*.mjs", "/*.css", "/*.css.map",
                                    "/favicon.ico", "/robots.txt", "/i18n/**")
                .addResourceLocations("classpath:/static/assets/", "classpath:/static/")
                .resourceChain(false);

        // .well-known needs its own handler: the path prefix is stripped when resolving,
        // so /.well-known/security.txt must map to classpath:/static/.well-known/
        registry.addResourceHandler("/.well-known/**")
                .addResourceLocations("classpath:/static/.well-known/")
                .resourceChain(false);
        
        // Note: We don't add a catch-all /** handler here because:
        // 1. It would interfere with API endpoints (/api/**)
        // 2. Angular routing is handled by addViewControllers below
        // 3. Controllers have higher priority than resource handlers by default
    }

    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        // Forward all non-API routes to Angular's index.html
        registry.addViewController("/{path:[^\\.]*}")
                .setViewName("forward:/index.html");
    }
}
