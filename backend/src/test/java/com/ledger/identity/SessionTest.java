package com.ledger.identity;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.test.annotation.DirtiesContext;
import java.util.*;
import java.time.Instant;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise session service and HTTP security on a fresh real PostgreSQL schema per test. */
@SpringBootTest
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class SessionTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired IdentityService identity;
    @Autowired SessionRepository sessions;
    @Autowired UserRepository users;

    /** Isolate all session tests from production and registration data. */
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        String schema = "session_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_session_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.session-ttl-seconds", () -> 120);
    }
    /** Register an independent credential fixture. */
    private User customer(String password) {
        return identity.register(new RegistrationRequest("Ada Customer", "ada-" + UUID.randomUUID() + "@example.com", password));
    }
    /** Send a login through the HTTP boundary and return its issued token. */
    private String login(User user, String password) throws Exception {
        String result = mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content(json.writeValueAsString(Map.of("email", "  " + user.email().toUpperCase(Locale.ROOT) + "  ", "password", password))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.user.id").value(user.id().toString()))
            .andExpect(jsonPath("$.user.email").value(user.email())).andExpect(jsonPath("$.user.passwordHash").doesNotExist())
            .andReturn().getResponse().getContentAsString();
        return json.readTree(result).get("token").asText();
    }
    /** Verify opaque entropy length, digest-only storage, configured expiry and owner attribution. */
    @Test
    void loginPersistsDigestAndAuthenticatesOwner() throws Exception {
        User user = customer("correct password 123");
        String token = login(user, "correct password 123");
        assertThat(Base64.getUrlDecoder().decode(token)).hasSize(32);
        String hash = jdbc.queryForObject("SELECT token_hash FROM sessions", String.class);
        assertThat(hash).isEqualTo(IdentityService.tokenHash(token)).hasSize(64).isNotEqualTo(token);
        assertThat(jdbc.queryForObject("SELECT user_id FROM sessions", UUID.class)).isEqualTo(user.id());
        Instant expires = jdbc.queryForObject("SELECT expires_at FROM sessions", java.sql.Timestamp.class).toInstant();
        assertThat(expires).isAfter(Instant.now().plusSeconds(110)).isBefore(Instant.now().plusSeconds(125));
        var result = mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(content().json(json.writeValueAsString(user), true)).andReturn();
        assertThat(result.getRequest().getAttribute(AuthFilter.OWNER_ATTRIBUTE)).isEqualTo(user.id());
        assertThat(identity.authenticate(token)).isEqualTo(user);
    }
    /** Ensure long Unicode and final whitespace use the registration prehash contract. */
    @Test
    void longUnicodePasswordAuthenticatesWithoutTruncation() throws Exception {
        String password = "é".repeat(127) + " ";
        User user = customer(password);
        login(user, password);
        mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content(json.writeValueAsString(Map.of("email", user.email(), "password", "é".repeat(127) + "x"))))
            .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.message").value("Email or password is incorrect"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isEqualTo(1L);
    }
    /** Return identical generic feedback for wrong passwords and unknown users, without writes. */
    @Test
    void wrongAndUnknownCredentialsAreIndistinguishable() throws Exception {
        User user = customer("correct password 123");
        String first = mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content(json.writeValueAsString(Map.of("email", user.email(), "password", "incorrect password 123"))))
            .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.errors").isEmpty()).andReturn().getResponse().getContentAsString();
        String second = mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content(json.writeValueAsString(Map.of("email", "unknown@example.com", "password", "incorrect password 123"))))
            .andExpect(status().isUnauthorized()).andReturn().getResponse().getContentAsString();
        assertThat(second).isEqualTo(first).doesNotContain("password_hash", "incorrect password 123");
        assertThat(users.credentials("unknown@example.com")).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isZero();
    }
    /** Missing email and password each yield field feedback without creating users or sessions. */
    @ParameterizedTest @ValueSource(strings = {"email", "password"})
    void individuallyMissingCredentialsHaveSafeFeedbackAndNoWrites(String missing) throws Exception {
        User user = customer("correct password 123");
        var payload = new HashMap<>(Map.of("email", user.email(), "password", "correct password 123"));
        payload.remove(missing);
        long usersBefore = jdbc.queryForObject("SELECT count(*) FROM users", Long.class);
        long sessionsBefore = jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class);
        String result = mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content(json.writeValueAsString(payload))).andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Check your registration details"))
            .andExpect(jsonPath("$.errors." + missing).value(Character.toUpperCase(missing.charAt(0)) + missing.substring(1) + " is required"))
            .andReturn().getResponse().getContentAsString();
        assertThat(result).doesNotContain("correct password 123", "password_hash", "org.postgresql", "java.lang");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(usersBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isEqualTo(sessionsBefore);
    }

    /** Supply absent, invalid, coerced, oversized and malformed credential payloads. */
    static java.util.stream.Stream<String> invalidBodies() {
        return java.util.stream.Stream.of("null", "{}", "[]", "{", "{\"email\":null,\"password\":\"correct password 123\"}",
            "{\"email\":\"bad\",\"password\":\"correct password 123\"}",
            "{\"email\":\"ada@example.com\",\"password\":null}", "{\"email\":\"ada@example.com\",\"password\":\"short\"}",
            "{\"email\":true,\"password\":\"correct password 123\"}", "{\"email\":\"ada@example.com\",\"password\":123456789012}",
            "{\"email\":\"ada@example.com\",\"password\":\"" + "a".repeat(129) + "\"}",
            "{\"email\":\"" + "a".repeat(255) + "@example.com\",\"password\":\"correct password 123\"}",
            "{\"email\":\"ada@example.com\",\"password\":\"            \"}",
            "{\"email\":\"ada@example.com\",\"password\":\"correct password 123\",\"admin\":true}");
    }
    /** Reject invalid HTTP input without any session insert or sensitive reflection. */
    @ParameterizedTest @MethodSource("invalidBodies")
    void invalidCredentialsDoNotPersist(String payload) throws Exception {
        String result = mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(payload))
            .andExpect(status().isBadRequest()).andReturn().getResponse().getContentAsString();
        assertThat(result).doesNotContain("correct password 123", "password_hash");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isZero();
    }
    /** Enforce validation for direct service callers too. */
    @Test
    void serviceRejectsNullAndInvalidRequests() {
        assertThatThrownBy(() -> identity.login(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> identity.login(new LoginRequest(null, null))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> identity.login(new LoginRequest("bad", "short"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> identity.authenticate(null)).isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isZero();
    }
    /** Reject ambiguous, noncanonical, malformed and unknown authorization. */
    @ParameterizedTest
    @ValueSource(strings = {"", "Basic abc", "Bearer short", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa extra"})
    void malformedOrUnknownTokensReturn401(String header) throws Exception {
        mvc.perform(get("/api/v1/auth/me").header("Authorization", header)).andExpect(status().isUnauthorized());
    }
    /** Expire persisted sessions and reject both reads and logout. */
    @Test
    void expiredTokenIsRejected() throws Exception {
        User user = customer("correct password 123");
        String token = login(user, "correct password 123");
        jdbc.update("UPDATE sessions SET expires_at = now() - interval '1 second'");
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + token)).andExpect(status().isUnauthorized());
    }
    /** Prove logout persists revocation and leaves a second session usable. */
    @Test
    void logoutRevokesOnlyCurrentTokenAndRequeryRejectsIt() throws Exception {
        User user = customer("correct password 123");
        String token = login(user, "correct password 123");
        String other = login(user, "correct password 123");
        assertThat(other).isNotEqualTo(token);
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + token))
            .andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(jdbc.queryForObject("SELECT revoked_at FROM sessions WHERE token_hash = ?", java.sql.Timestamp.class,
            IdentityService.tokenHash(token))).isNotNull();
        assertThat(sessions.findActive(IdentityService.tokenHash(token))).isEmpty();
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + token)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + other)).andExpect(status().isOk());
        identity.logout(token);
        sessions.revoke("0".repeat(64));
    }
    /** Fail closed on unknown private routes and nonpublic methods, without blocking health or valid CORS. */
    @Test
    void privateBoundaryAndExactPublicRoutes() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(content().json("{\"status\":\"UP\"}", true));
        for (String path : List.of("/api/v1/private", "/api/v1/auth/me", "/api/v1/auth/login", "/api/v1/auth/register", "/api/health/")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/health")).andExpect(status().isUnauthorized());
        mvc.perform(options("/api/v1/auth/me")).andExpect(status().isUnauthorized());
        mvc.perform(options("/api/v1/auth/me").header("Origin", "http://localhost:5173")
            .header("Access-Control-Request-Method", "GET").header("Access-Control-Request-Headers", "Authorization"))
            .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
        mvc.perform(options("/api/v1/auth/me").header("Origin", "https://untrusted.example")
            .header("Access-Control-Request-Method", "GET")).andExpect(status().isForbidden());
        mvc.perform(options("/api/v1/auth/me").header("Origin", "http://localhost:5173")
            .header("Access-Control-Request-Method", "DELETE")).andExpect(status().isForbidden());
        User user = customer("correct password 123");
        String token = login(user, "correct password 123");
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token, "Bearer " + token))
            .andExpect(status().isUnauthorized());
    }
    /** Enforce digest uniqueness, owner foreign keys and cascade deletion in PostgreSQL. */
    @Test
    void databaseConstraintsAndDeletedOwnerInvalidateSessions() {
        User user = customer("correct password 123");
        var response = identity.login(new LoginRequest(user.email(), "correct password 123"));
        assertThatThrownBy(() -> sessions.create(IdentityService.tokenHash(response.token()), user.id(), Instant.now().plusSeconds(30)))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sessions.create("b".repeat(64), UUID.randomUUID(), Instant.now().plusSeconds(30)))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> sessions.create("invalid", user.id(), Instant.now().plusSeconds(30)))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        jdbc.update("DELETE FROM users WHERE id = ?", user.id());
        assertThat(sessions.findActive(IdentityService.tokenHash(response.token()))).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isZero();
    }
}
