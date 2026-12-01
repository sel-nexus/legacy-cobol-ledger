package com.ledger.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.common.ApiException;
import com.ledger.common.ErrorHandler.ErrorResponse;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/** Authenticate bearer headers exclusively against durable sessions. */
public class SessionFilter extends OncePerRequestFilter {
    private final AuthService auth;
    private final ObjectMapper json;
    /** Bind this filter only to the Spring security chain. */
    public SessionFilter(AuthService auth, ObjectMapper json) { this.auth = auth; this.json = json; }
    /** Keep public credential routes usable even with a stale client token. */
    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return (request.getMethod().equals("POST") && (path.equals("/api/v1/auth/login") || path.equals("/api/v1/auth/register")))
                || (request.getMethod().equals("GET") && path.equals("/api/health"));
    }
    /** Reject ambiguous or forged headers and install only server-derived identity. */
    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var headers = Collections.list(request.getHeaders("Authorization"));
        if (headers.isEmpty()) { chain.doFilter(request, response); return; }
        try {
            if (headers.size() != 1 || !headers.getFirst().matches("Bearer [A-Za-z0-9_-]{43}")) throw AuthService.unauthenticated();
            var identity = auth.authenticate(headers.getFirst().substring(7));
            var context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(new UsernamePasswordAuthenticationToken(identity, null, List.of()));
            SecurityContextHolder.setContext(context);
        } catch (ApiException ex) {
            SecurityContextHolder.clearContext();
            response.setStatus(401);
            response.setContentType("application/json");
            json.writeValue(response.getOutputStream(), new ErrorResponse(ex.getCode(), ex.getMessage(), ex.getFields()));
            return;
        }
        chain.doFilter(request, response);
    }
}
