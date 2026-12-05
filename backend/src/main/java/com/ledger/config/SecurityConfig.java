package com.ledger.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.auth.AuthService;
import com.ledger.auth.SessionFilter;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import com.ledger.common.ErrorHandler.ErrorResponse;
import java.util.Arrays;
import java.util.Map;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/** Apply opaque-session authentication with explicit public credential routes. */
@Configuration
public class SecurityConfig {
    /** Hash registration passwords with BCrypt and a fresh salt. */
    @Bean public PasswordEncoder passwordEncoder() { return new BCryptPasswordEncoder(12); }
    /** Apply stateless, fail-closed HTTP authorization with safe JSON errors. */
    @Bean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication
    public SecurityFilterChain securityFilterChain(HttpSecurity http, ObjectMapper json, Environment env, AuthService auth) throws Exception {
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(Arrays.stream(env.getProperty("ledger.cors-origins", "").split(","))
                .map(String::trim).filter(s -> !s.isEmpty()).toList());
        cors.setAllowedMethods(java.util.List.of("GET", "POST", "OPTIONS"));
        cors.setAllowedHeaders(java.util.List.of("Content-Type", "Authorization", "Idempotency-Key"));
        cors.setAllowCredentials(false);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        http.addFilterBefore(new SessionFilter(auth, json), UsernamePasswordAuthenticationFilter.class)
            .cors(c -> c.configurationSource(source))
            .csrf(c -> c.disable())
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .requestCache(c -> c.disable())
            .formLogin(c -> c.disable()).httpBasic(c -> c.disable()).logout(c -> c.disable())
            .authorizeHttpRequests(a -> a
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/register", "/api/v1/auth/login").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/health").permitAll()
                .anyRequest().authenticated())
            .exceptionHandling(e -> e.authenticationEntryPoint((request, response, ex) -> {
                response.setStatus(401);
                response.setContentType("application/json");
                json.writeValue(response.getOutputStream(), new ErrorResponse("UNAUTHENTICATED", "Sign in to continue.", Map.of()));
            }).accessDeniedHandler((request, response, ex) -> {
                response.setStatus(403);
                response.setContentType("application/json");
                json.writeValue(response.getOutputStream(), new ErrorResponse("FORBIDDEN", "Access denied.", Map.of()));
            }));
        return http.build();
    }
}
