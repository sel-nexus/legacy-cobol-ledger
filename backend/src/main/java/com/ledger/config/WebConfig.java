package com.ledger.config;

import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.type.LogicalType;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import java.util.Arrays;

/** Configure browser origins and reject JSON scalar coercion at the HTTP boundary. */
@Configuration
public class WebConfig implements WebMvcConfigurer {
    private final String[] origins;

    /** Read the explicit, comma-separated frontend origin allowlist. */
    public WebConfig(@Value("${ledger.cors-origins}") String origins) {
        this.origins = Arrays.stream(origins.split(",")).map(String::strip)
            .filter(value -> !value.isEmpty()).toArray(String[]::new);
    }

    /** Permit browser API requests only from configured origins. */
    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**").allowedOrigins(origins)
            .allowedMethods("GET", "POST", "OPTIONS").allowedHeaders("Content-Type", "Authorization");
    }

    /** Reject numeric and boolean JSON values where a string is required. */
    @Bean
    public Jackson2ObjectMapperBuilderCustomizer strictStrings() {
        return builder -> builder.postConfigurer(mapper -> {
            var coercion = mapper.coercionConfigFor(LogicalType.Textual);
            coercion.setCoercion(CoercionInputShape.Integer, CoercionAction.Fail);
            coercion.setCoercion(CoercionInputShape.Float, CoercionAction.Fail);
            coercion.setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail);
        });
    }
}
