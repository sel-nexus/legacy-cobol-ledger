package com.ledger.identity;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.cors.CorsUtils;
import org.springframework.web.server.ResponseStatusException;

/** Fail closed for API routes and attach the verified owner for future use cases. */
@Component
public class AuthFilter extends OncePerRequestFilter {
    public static final String OWNER_ATTRIBUTE = "ledger.ownerId";
    public static final String USER_ATTRIBUTE = "ledger.user";
    public static final String TOKEN_ATTRIBUTE = "ledger.token";
    private final IdentityService identity;
    private final ObjectMapper json;
    /** Bind authentication and safe JSON error serialization. */
    public AuthFilter(IdentityService identity, ObjectMapper json) { this.identity = identity; this.json = json; }
    /** Permit only exact public method/path pairs and CORS preflight handled by MVC. */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getServletPath();
        if (path.isEmpty()) path = request.getRequestURI().substring(request.getContextPath().length());
        return !(path.equals("/api") || path.startsWith("/api/"))
            || (request.getMethod().equals("GET") && path.equals("/api/health"))
            || (request.getMethod().equals("POST") && (path.equals("/api/v1/auth/register") || path.equals("/api/v1/auth/login")))
            || CorsUtils.isPreFlightRequest(request);
    }
    /** Reject absent, ambiguous or invalid authorization without leaking credential details. */
    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        var headers = Collections.list(request.getHeaders("Authorization"));
        String header = headers.size() == 1 ? headers.getFirst() : null;
        try {
            String token = header != null && header.matches("(?i)Bearer [A-Za-z0-9_-]{43}") ? header.substring(7) : null;
            User owner = identity.authenticate(token);
            request.setAttribute(OWNER_ATTRIBUTE, owner.id());
            request.setAttribute(USER_ATTRIBUTE, owner);
            request.setAttribute(TOKEN_ATTRIBUTE, token);
        } catch (ResponseStatusException exception) {
            response.setStatus(401);
            response.setContentType("application/json");
            response.setHeader("Cache-Control", "no-store");
            json.writeValue(response.getWriter(), Map.of("message", "Sign in to continue", "errors", Map.of()));
            return;
        }
        response.setHeader("Cache-Control", "no-store");
        chain.doFilter(request, response);
    }
}
