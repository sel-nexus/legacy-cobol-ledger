package com.ledger.identity;

import com.ledger.config.DatabaseConfig;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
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
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise registration HTTP and service branches against an isolated real PostgreSQL schema. */
@SpringBootTest
@AutoConfigureMockMvc
class RegistrationTest {
    private static final String SCHEMA = "registration_" + UUID.randomUUID().toString().replace("-", "");
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired UserRepository users;
    @Autowired IdentityService identity;
    @Autowired PasswordHasher passwords;

    /** Keep all test writes in the named test database and a per-run Flyway schema. */
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("ledger.database-name", () -> "ledger_registration_test");
        registry.add("ledger.database-schema", () -> SCHEMA);
        registry.add("spring.flyway.schemas", () -> SCHEMA);
        registry.add("spring.flyway.default-schema", () -> SCHEMA);
    }

    /** Generate independent identities so cases never need to truncate shared state. */
    private String email() { return "customer-" + UUID.randomUUID() + "@example.com"; }

    /** Serialize a valid registration without string-building user-controlled JSON. */
    private String body(String name, String email, String password) throws Exception {
        return json.writeValueAsString(Map.of("name", name, "email", email, "password", password));
    }

    /** Prove created responses are safe, normalized and persisted with a matching BCrypt hash. */
    @Test
    void createsNormalizedPersistedSafeUser() throws Exception {
        String address = email();
        String result = mvc.perform(post("/api/v1/auth/register").contentType("application/json")
            .content(body("  Ada Customer  ", "  " + address.toUpperCase() + "  ", "correct password 123")))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.name").value("Ada Customer"))
            .andExpect(jsonPath("$.email").value(address)).andExpect(jsonPath("$.password").doesNotExist())
            .andExpect(jsonPath("$.passwordHash").doesNotExist()).andReturn().getResponse().getContentAsString();
        User readback = users.findByEmail(address).orElseThrow();
        assertThat(readback.id().toString()).isEqualTo(json.readTree(result).get("id").asText());
        String hash = jdbc.queryForObject("SELECT password_hash FROM users WHERE email = ?", String.class, address);
        assertThat(hash).startsWith("$2a$12$").isNotEqualTo("correct password 123");
        assertThat(passwords.matches("correct password 123", hash)).isTrue();
        assertThat(passwords.matches("incorrect password", hash)).isFalse();
    }

    /** Prove case and surrounding whitespace cannot create a duplicate customer. */
    @Test
    void duplicateNormalizedEmailReturnsConflictAndRetainsOriginal() throws Exception {
        String address = email();
        identity.register(new RegistrationRequest("Original", address, "correct password 123"));
        mvc.perform(post("/api/v1/auth/register").contentType("application/json")
            .content(body("Duplicate", " " + address.toUpperCase() + " ", "other password 123")))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.message").value("This email is already registered"));
        assertThat(users.findByEmail(address).orElseThrow().name()).isEqualTo("Original");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Long.class, address)).isEqualTo(1L);
    }

    /** Reject each omitted required field independently with useful, nonreflective feedback and no writes. */
    @ParameterizedTest @ValueSource(strings = {"name", "email", "password"})
    void individuallyMissingFieldsHaveSafeFeedbackAndNoWrites(String missing) throws Exception {
        var payload = new java.util.HashMap<>(Map.of("name", "Ada", "email", email(), "password", "correct password 123"));
        payload.remove(missing);
        long usersBefore = jdbc.queryForObject("SELECT count(*) FROM users", Long.class);
        long sessionsBefore = jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class);
        String result = mvc.perform(post("/api/v1/auth/register").contentType("application/json")
            .content(json.writeValueAsString(payload))).andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Check your registration details"))
            .andExpect(jsonPath("$.errors." + missing).value(Character.toUpperCase(missing.charAt(0)) + missing.substring(1) + " is required"))
            .andReturn().getResponse().getContentAsString();
        assertThat(result).doesNotContain("correct password 123", "password_hash", "org.postgresql", "java.lang");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(usersBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isEqualTo(sessionsBefore);
    }

    /** Preserve markup-looking names as JSON text and bound database values, not a sanitizer contract. */
    @ParameterizedTest @ValueSource(strings = {"<script>alert(1)</script>", "<img src=x onerror=alert(1)>"})
    void markupNameRoundTripsThroughRegistration(String name) throws Exception {
        String address = email();
        long sessionsBefore = jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class);
        mvc.perform(post("/api/v1/auth/register").contentType("application/json")
            .content(body(name, address, "correct password 123"))).andExpect(status().isCreated())
            .andExpect(content().contentTypeCompatibleWith("application/json"))
            .andExpect(jsonPath("$.name").value(name)).andExpect(jsonPath("$.passwordHash").doesNotExist());
        assertThat(jdbc.queryForObject("SELECT name FROM users WHERE email = ?", String.class, address)).isEqualTo(name);
        assertThat(users.findByEmail(address).orElseThrow().name()).isEqualTo(name);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions", Long.class)).isEqualTo(sessionsBefore);
    }

    /** Supply missing, null, blank, malformed, oversized and wrong-type HTTP payloads. */
    static java.util.stream.Stream<String> invalidBodies() {
        return java.util.stream.Stream.of(
            "{}", "null", "[]", "{", 
            "{\"name\":null,\"email\":\"valid@example.com\",\"password\":\"correct password 123\"}",
            "{\"name\":\"   \",\"email\":\"valid@example.com\",\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":null,\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":\"bad\",\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":\"x@y\",\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":\"valid@example.com\",\"password\":null}",
            "{\"name\":\"Ada\",\"email\":\"valid@example.com\",\"password\":\"short\"}",
            "{\"name\":42,\"email\":\"valid@example.com\",\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":true,\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":\"valid@example.com\",\"password\":123456789012}",
            "{\"name\":{},\"email\":\"valid@example.com\",\"password\":\"correct password 123\"}",
            "{\"name\":\"" + "a".repeat(101) + "\",\"email\":\"valid@example.com\",\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":\"" + "a".repeat(250) + "@example.com\",\"password\":\"correct password 123\"}",
            "{\"name\":\"Ada\",\"email\":\"valid@example.com\",\"password\":\"" + "a".repeat(129) + "\"}",
            "{\"name\":\"Ada\",\"email\":\"valid@example.com\",\"password\":\"correct password 123\",\"role\":\"ADMIN\"}"
        );
    }

    /** Assert every invalid payload returns 400 without inserting any identity or reflecting credentials. */
    @ParameterizedTest
    @MethodSource("invalidBodies")
    void invalidPayloadDoesNotPersist(String payload) throws Exception {
        long before = jdbc.queryForObject("SELECT count(*) FROM users", Long.class);
        String result = mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(payload))
            .andExpect(status().isBadRequest()).andReturn().getResponse().getContentAsString();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(before);
        assertThat(result).doesNotContain("correct password 123", "password_hash", "org.postgresql");
    }

    /** Prove direct service callers receive the same normalization and validation guarantees. */
    @Test
    void serviceNormalizesAndRejectsDuplicate() {
        String address = email();
        User created = identity.register(new RegistrationRequest(" Service ", address.toUpperCase(), "service password 123"));
        assertThat(created.email()).isEqualTo(address);
        assertThatThrownBy(() -> identity.register(new RegistrationRequest("Other", address, "service password 123")))
            .isInstanceOf(ResponseStatusException.class);
    }

    /** Reject invalid and null direct service requests before any write. */
    @Test
    void serviceRejectsInvalidAndNullRequests() {
        long before = jdbc.queryForObject("SELECT count(*) FROM users", Long.class);
        assertThatThrownBy(() -> identity.register(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> identity.register(new RegistrationRequest("", email(), "short")))
            .isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(before);
    }

    /** Retain every character beyond BCrypt's byte limit, including Unicode and trailing spaces. */
    @Test
    void longUnicodePasswordRoundTripsWithoutTruncation() {
        String password = "é".repeat(127) + " ";
        String address = email();
        identity.register(new RegistrationRequest("Long password", address, password));
        String hash = jdbc.queryForObject("SELECT password_hash FROM users WHERE email = ?", String.class, address);
        assertThat(passwords.matches(password, hash)).isTrue();
        assertThat(passwords.matches("é".repeat(127) + "x", hash)).isFalse();
    }

    /** Preserve SQL-looking names as literal values and return empty for unknown email lookups. */
    @Test
    void repositoryBindsInputAndHandlesMissingIdentity() {
        String name = "Robert'); DROP TABLE users;--";
        String address = email();
        identity.register(new RegistrationRequest(name, address, "literal password 123"));
        assertThat(users.findByEmail(address).orElseThrow().name()).isEqualTo(name);
        assertThat(users.findByEmail(email())).isEmpty();
    }

    /** Verify public health needs no session and never includes customer information. */
    @Test
    void healthIsPublicAndMinimal() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk())
            .andExpect(content().json("{\"status\":\"UP\"}", true));
    }

    /** Enforce uniqueness in PostgreSQL independently of service prechecks. */
    @Test
    void databaseRejectsDuplicateEmail() {
        String address = email();
        users.create("First", address, passwords.hash("first password 123"));
        assertThatThrownBy(() -> users.create("Second", address, passwords.hash("second password 123")))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Long.class, address)).isEqualTo(1L);
    }

    /** Preserve JDBC query options and reject identifiers that could alter provisioning SQL. */
    @Test
    void databaseUrlUsesNamedTargetAndRejectsUnsafeNames() {
        assertThat(DatabaseConfig.targetUrl("jdbc:postgresql://localhost:5432/postgres?sslmode=require", "ledger_registration_test"))
            .isEqualTo("jdbc:postgresql://localhost:5432/ledger_registration_test?sslmode=require");
        assertThatThrownBy(() -> DatabaseConfig.targetUrl("jdbc:postgresql://localhost/postgres", "x\"; DROP DATABASE postgres"))
            .isInstanceOf(IllegalArgumentException.class);
    }

    /** Permit the configured frontend origin but reject an unrelated browser origin. */
    @Test
    void corsUsesExplicitAllowlist() throws Exception {
        mvc.perform(options("/api/v1/auth/register").header("Origin", "http://localhost:5173")
            .header("Access-Control-Request-Method", "POST"))
            .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
        mvc.perform(options("/api/v1/auth/register").header("Origin", "https://untrusted.example")
            .header("Access-Control-Request-Method", "POST")).andExpect(status().isForbidden());
    }
}
