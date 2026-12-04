package com.ledger.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.common.ApiException;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise real authentication services and HTTP boundaries against PostgreSQL. */
@SpringBootTest(classes = com.ledger.Application.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AuthenticationTest {
    @Autowired MockMvc mvc;
    @Autowired AuthService auth;
    @Autowired RegistrationService registration;
    @Autowired SessionRepository sessions;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    private static final String PASSWORD = "safe-password-123";

    /** Allocate a durable identity without deleting another test's data. */
    private UserResponse user() {
        return registration.register(new RegistrationRequest("Asha", UUID.randomUUID() + "@example.com", PASSWORD));
    }
    /** Send credentials through the actual JSON controller boundary. */
    private org.springframework.test.web.servlet.ResultActions login(Object body) throws Exception {
        return mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(json.writeValueAsString(body)));
    }
    /** Prove independent committed sessions contain digests only and survive service recreation. */
    @Test void servicePersistsOpaqueSessionsAndRevokesOnlyItsOwner() {
        var owner = user();
        var first = auth.login(new LoginRequest(" " + owner.email().toUpperCase() + " ", PASSWORD));
        var second = auth.login(new LoginRequest(owner.email(), PASSWORD));
        var foreign = auth.login(new LoginRequest(user().email(), PASSWORD));
        assertThat(first.token()).matches("[A-Za-z0-9_-]{43}").isNotEqualTo(second.token());
        assertThat(first.expiresAt()).isAfter(Instant.now()).isBefore(Instant.now().plusSeconds(28801));
        var stored = sessions.findByTokenHash(AuthService.hash(first.token())).orElseThrow();
        assertThat(stored.getTokenHash()).hasSize(64).isNotEqualTo(first.token());
        assertThat(jdbc.queryForObject("select token_hash from sessions where id=?", String.class, stored.getId()))
                .isEqualTo(AuthService.hash(first.token()));
        assertThat(jdbc.queryForObject("select user_id from sessions where id=?", UUID.class, stored.getId())).isEqualTo(owner.id());
        // A new service instance cannot authenticate from an old process-local session cache.
        var restored = new AuthService(null, sessions, new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder(), null);
        assertThat(restored.authenticate(first.token()).user()).isEqualTo(owner);
        var identity = auth.authenticate(first.token());
        assertThat(auth.me(identity)).isEqualTo(owner);
        assertThatThrownBy(() -> auth.logout(new AuthService.Identity(identity.sessionId(), foreign.user())))
                .isInstanceOf(ApiException.class);
        assertThat(auth.authenticate(first.token()).user()).isEqualTo(owner);
        auth.logout(identity);
        assertThat(jdbc.queryForObject("select revoked_at is not null from sessions where id=?", Boolean.class, identity.sessionId())).isTrue();
        assertThatThrownBy(() -> auth.authenticate(first.token())).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> auth.me(identity)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> auth.logout(identity)).isInstanceOf(ApiException.class);
        assertThat(auth.authenticate(second.token()).user()).isEqualTo(owner);
        assertThat(auth.authenticate(foreign.token()).user()).isEqualTo(foreign.user());
    }
    /** Deny a foreign identity paired with an active session without leaking or changing either user. */
    @Test void meRejectsMismatchedOwnerWithoutStateChanges() {
        var owner = user();
        var foreign = user();
        var ownerLogin = auth.login(new LoginRequest(owner.email(), PASSWORD));
        var foreignLogin = auth.login(new LoginRequest(foreign.email(), PASSWORD));
        var ownerIdentity = auth.authenticate(ownerLogin.token());
        var foreignIdentity = auth.authenticate(foreignLogin.token());
        var usersBefore = jdbc.queryForList("select * from users where id in (?, ?) order by id", owner.id(), foreign.id());
        var sessionsBefore = jdbc.queryForList("select * from sessions where user_id in (?, ?) order by id", owner.id(), foreign.id());

        assertThatExceptionOfType(ApiException.class)
                .isThrownBy(() -> auth.me(new AuthService.Identity(ownerIdentity.sessionId(), foreign)))
                .withMessage("Sign in to continue.")
                .satisfies(error -> {
                    assertThat(error.getStatus().value()).isEqualTo(401);
                    assertThat(error.getCode()).isEqualTo("UNAUTHENTICATED");
                    assertThat(error.getFields()).isEmpty();
                });

        assertThat(jdbc.queryForList("select * from users where id in (?, ?) order by id", owner.id(), foreign.id()))
                .isEqualTo(usersBefore);
        assertThat(jdbc.queryForList("select * from sessions where user_id in (?, ?) order by id", owner.id(), foreign.id()))
                .isEqualTo(sessionsBefore);
        assertThat(auth.authenticate(ownerLogin.token())).isEqualTo(ownerIdentity);
        assertThat(auth.authenticate(foreignLogin.token())).isEqualTo(foreignIdentity);
        assertThat(auth.me(ownerIdentity)).isEqualTo(owner);
        assertThat(auth.me(foreignIdentity)).isEqualTo(foreign);
    }
    /** Recheck removed and unknown session keys without recreating state or exposing a user. */
    @Test void meRejectsRemovedAndMissingSessionsWithoutStateChanges() {
        var owner = user();
        var foreign = user();
        var removedLogin = auth.login(new LoginRequest(owner.email(), PASSWORD));
        var survivingLogin = auth.login(new LoginRequest(owner.email(), PASSWORD));
        var foreignLogin = auth.login(new LoginRequest(foreign.email(), PASSWORD));
        var removedIdentity = auth.authenticate(removedLogin.token());
        var survivingIdentity = auth.authenticate(survivingLogin.token());
        var foreignIdentity = auth.authenticate(foreignLogin.token());
        assertThat(auth.me(removedIdentity)).isEqualTo(owner);
        assertThat(jdbc.update("delete from sessions where id=?", removedIdentity.sessionId())).isEqualTo(1);
        var missingSessionId = UUID.randomUUID();
        assertThat(sessions.findById(missingSessionId)).isEmpty();
        var usersBefore = jdbc.queryForList("select * from users where id in (?, ?) order by id", owner.id(), foreign.id());
        var sessionsBefore = jdbc.queryForList("select * from sessions where user_id in (?, ?) order by id", owner.id(), foreign.id());

        for (var identity : List.of(removedIdentity, new AuthService.Identity(missingSessionId, owner))) {
            assertThatExceptionOfType(ApiException.class).isThrownBy(() -> auth.me(identity))
                    .withMessage("Sign in to continue.")
                    .satisfies(error -> {
                        assertThat(error.getStatus().value()).isEqualTo(401);
                        assertThat(error.getCode()).isEqualTo("UNAUTHENTICATED");
                        assertThat(error.getFields()).isEmpty();
                    });
            assertThat(sessions.findById(identity.sessionId())).isEmpty();
            assertThat(jdbc.queryForList("select * from users where id in (?, ?) order by id", owner.id(), foreign.id()))
                    .isEqualTo(usersBefore);
            assertThat(jdbc.queryForList("select * from sessions where user_id in (?, ?) order by id", owner.id(), foreign.id()))
                    .isEqualTo(sessionsBefore);
        }
        assertThat(auth.authenticate(survivingLogin.token())).isEqualTo(survivingIdentity);
        assertThat(auth.authenticate(foreignLogin.token())).isEqualTo(foreignIdentity);
        assertThat(auth.me(survivingIdentity)).isEqualTo(owner);
        assertThat(auth.me(foreignIdentity)).isEqualTo(foreign);
    }
    /** Keep bad known and unknown credentials indistinguishable and avoid session writes. */
    @Test void badCredentialsAreGenericAndDoNotPersist() throws Exception {
        var owner = user();
        for (String email : List.of(owner.email(), UUID.randomUUID() + "@example.com")) {
            login(Map.of("email", email, "password", "wrong-password-123"))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"))
                    .andExpect(jsonPath("$.message").value("Email or password is incorrect."))
                    .andExpect(jsonPath("$.fields").isMap());
            assertThatThrownBy(() -> auth.login(new LoginRequest(email, "wrong-password-123")))
                    .isInstanceOf(ApiException.class).hasMessage("Email or password is incorrect.");
        }
        assertThat(jdbc.queryForObject("select count(*) from sessions where user_id=?", Integer.class, owner.id())).isZero();
    }
    /** Prove the exact public login response, me ownership and server-side logout readback. */
    @Test void httpHappyPathMeAndLogout() throws Exception {
        var owner = user();
        var result = login(Map.of("email", owner.email(), "password", PASSWORD))
                .andExpect(status().isOk()).andExpect(jsonPath("$.user.id").value(owner.id().toString()))
                .andExpect(jsonPath("$.user.email").value(owner.email())).andReturn();
        var body = json.readTree(result.getResponse().getContentAsString());
        assertThat(body.size()).isEqualTo(3);
        assertThat(body.get("user").size()).isEqualTo(3);
        String token = body.get("token").asText();
        assertThat(Instant.parse(body.get("expiresAt").asText())).isAfter(Instant.now());
        var other = user();
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token)
                .header("X-User-Id", other.id()).header("X-Email", other.email()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(owner.id().toString()))
                .andExpect(jsonPath("$.passwordHash").doesNotExist());
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + token))
                .andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(jdbc.queryForObject("select revoked_at is not null from sessions where token_hash=?", Boolean.class, AuthService.hash(token))).isTrue();
        for (String path : List.of("/api/v1/auth/me", "/api/v1/auth/logout")) {
            mvc.perform((path.endsWith("me") ? get(path) : post(path)).header("Authorization", "Bearer " + token))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.fields").isMap());
        }
    }
    /** Reject missing, mistyped, unknown and malformed JSON fields with the shared shape. */
    @ParameterizedTest
    @ValueSource(strings = {"{}", "null", "[]", "{", "{\"email\":false,\"password\":12}",
        "{\"email\":\"a@example.com\"}", "{\"password\":\"safe-password-123\"}",
        "{\"email\":null,\"password\":null}",
        "{\"email\":\"a@example.com\",\"password\":\"safe-password-123\",\"role\":\"ADMIN\"}"})
    void malformedFieldsReturn400(String body) throws Exception {
        mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(body))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").isString())
                .andExpect(jsonPath("$.message").isString()).andExpect(jsonPath("$.fields").isMap());
    }
    /** Enforce character and UTF-8 limits in direct service and HTTP calls. */
    @Test void validationBoundaries() throws Exception {
        var owner = user();
        for (var request : List.of(new LoginRequest("bad", PASSWORD), new LoginRequest("a".repeat(255)+"@example.com", PASSWORD),
                new LoginRequest(owner.email(), " ".repeat(12)), new LoginRequest(owner.email(), "a".repeat(11)),
                new LoginRequest(owner.email(), "a".repeat(73)), new LoginRequest(owner.email(), "é".repeat(37)))) {
            login(request).andExpect(status().isBadRequest()).andExpect(jsonPath("$.fields").isMap());
            assertThatThrownBy(() -> auth.login(request)).isInstanceOf(ApiException.class);
        }
        assertThatThrownBy(() -> auth.login(null)).isInstanceOf(ApiException.class);
        for (String password : List.of("a".repeat(12), "a".repeat(72), "é".repeat(36))) {
            var boundary = registration.register(new RegistrationRequest("A", UUID.randomUUID()+"@example.com", password));
            login(Map.of("email", boundary.email(), "password", password)).andExpect(status().isOk());
        }
    }
    /** Deny expired sessions using persisted expiry and recheck a formerly valid identity. */
    @Test void expiredSessionsDenyMeAndLogout() throws Exception {
        var response = auth.login(new LoginRequest(user().email(), PASSWORD));
        var identity = auth.authenticate(response.token());
        jdbc.update("update sessions set created_at=now()-interval '2 days', expires_at=now()-interval '1 day' where id=?", identity.sessionId());
        assertThatThrownBy(() -> auth.authenticate(response.token())).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> auth.me(identity)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> auth.logout(identity)).isInstanceOf(ApiException.class);
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + response.token())).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + response.token())).andExpect(status().isUnauthorized());
    }
    /** Reject forged identity, malformed bearer syntax and plausible but unknown tokens. */
    @ParameterizedTest
    @ValueSource(strings = {"", "Bearer forged", "Basic abc", "Bearer ", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, Bearer b"})
    void invalidTokensReturn401(String header) throws Exception {
        for (String path : List.of("/api/v1/auth/me", "/api/v1/auth/logout")) {
            mvc.perform((path.endsWith("me") ? get(path) : post(path)).header("Authorization", header).header("X-User-Id", UUID.randomUUID()))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        }
        assertThatThrownBy(() -> auth.authenticate(header)).isInstanceOf(ApiException.class);
    }
    /** Never accept missing or duplicate headers; keep public login usable with stale tokens. */
    @Test void ambiguousHeadersAndPublicRoutes() throws Exception {
        var owner = user();
        var valid = auth.login(new LoginRequest(owner.email(), PASSWORD));
        mvc.perform(get("/api/v1/auth/me").header("X-User-Id", owner.id())).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/logout")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + valid.token(), "Bearer " + valid.token())).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/login").header("Authorization", "Bearer stale").contentType("application/json")
                .content(json.writeValueAsString(Map.of("email", owner.email(), "password", PASSWORD)))).andExpect(status().isOk());
        mvc.perform(get("/api/health").header("Authorization", "Bearer stale"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
        mvc.perform(post("/api/v1/auth/register").header("Authorization", "Bearer stale").contentType("application/json")
                .content(json.writeValueAsString(Map.of("name", "Public", "email", UUID.randomUUID()+"@example.com", "password", PASSWORD))))
                .andExpect(status().isCreated());
        mvc.perform(post("/ledger/api/v1/auth/login").contextPath("/ledger").servletPath("/api/v1/auth/login")
                .header("Authorization", "Bearer stale").contentType("application/json")
                .content(json.writeValueAsString(Map.of("email", owner.email(), "password", PASSWORD)))).andExpect(status().isOk());
    }
}
