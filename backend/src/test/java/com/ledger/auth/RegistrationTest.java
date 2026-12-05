package com.ledger.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.common.ApiException;
import jakarta.validation.Validator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Verify registration behavior and HTTP boundaries against isolated PostgreSQL. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class RegistrationTest {
    @Autowired MockMvc mvc;
    @Autowired RegistrationService registration;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired Validator validator;
    @Autowired PlatformTransactionManager transactions;

    /** Reject a null direct request safely without changing any identity or session row. */
    @Test void serviceRejectsNullRequestWithoutWrites() {
        var identities = jdbc.queryForList("select * from users order by id");
        var sessions = jdbc.queryForList("select * from sessions order by id");
        assertThatThrownBy(() -> registration.register(null)).isExactlyInstanceOf(ApiException.class)
                .hasMessage("Check the highlighted fields.")
                .isInstanceOfSatisfying(ApiException.class, failure -> {
                    assertThat(failure.getStatus().value()).isEqualTo(400);
                    assertThat(failure.getCode()).isEqualTo("VALIDATION_ERROR");
                    assertThat(failure.getFields()).isEmpty();
                    assertThat(failure.getCause()).isNull();
                });
        assertThat(jdbc.queryForList("select * from users order by id")).isEqualTo(identities);
        assertThat(jdbc.queryForList("select * from sessions order by id")).isEqualTo(sessions);
    }

    /** Force both normalized requests past the real precheck before either real unique insert. */
    @Test void concurrentNormalizedRegistrationReturnsOneIdentityAndSafeConflict() throws Exception {
        String email = email();
        var readyToHash = new CyclicBarrier(2);
        // Encoding is reached only after existsByEmail returned false. No database method is mocked.
        PasswordEncoder coordinatedPasswords = new PasswordEncoder() {
            /** Wait for both prechecks, then use the application's real salted hash. */
            @Override public String encode(CharSequence raw) {
                try {
                    readyToHash.await(15, TimeUnit.SECONDS);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException("Registration coordination interrupted.", ex);
                } catch (BrokenBarrierException | TimeoutException ex) {
                    throw new IllegalStateException("Both registration prechecks must finish.", ex);
                }
                return passwords.encode(raw);
            }
            /** Retain the real verification policy. */
            @Override public boolean matches(CharSequence raw, String encoded) {
                return passwords.matches(raw, encoded);
            }
        };
        var racingService = new RegistrationService(users, coordinatedPasswords, validator);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var requests = List.of(
                    new RegistrationRequest("Asha", "  " + email.toUpperCase(java.util.Locale.ROOT) + "  ", "safe-password-123"),
                    new RegistrationRequest("Ben", email, "other-password-123"));
            var futures = requests.stream().map(request -> pool.submit(() -> {
                try {
                    return (Object) new TransactionTemplate(transactions).execute(status -> racingService.register(request));
                } catch (ApiException failure) {
                    return failure;
                }
            })).toList();
            var outcomes = List.of(futures.get(0).get(30, TimeUnit.SECONDS), futures.get(1).get(30, TimeUnit.SECONDS));
            var successes = outcomes.stream().filter(UserResponse.class::isInstance).map(UserResponse.class::cast).toList();
            var failures = outcomes.stream().filter(ApiException.class::isInstance).map(ApiException.class::cast).toList();
            assertThat(successes).hasSize(1);
            assertThat(failures).hasSize(1);
            var winner = successes.getFirst();
            var failure = failures.getFirst();
            assertThat(failure).isExactlyInstanceOf(ApiException.class).hasMessage("This email is already registered.");
            assertThat(failure.getStatus().value()).isEqualTo(409);
            assertThat(failure.getCode()).isEqualTo("EMAIL_EXISTS");
            assertThat(failure.getFields()).containsExactlyEntriesOf(Map.of("email", "This email is already registered."));
            assertThat(failure.getCause()).isNull();
            assertThat(winner.email()).isEqualTo(email);
            var stored = users.findByEmail(email).orElseThrow();
            assertThat(stored.getId()).isEqualTo(winner.id());
            assertThat(stored.getName()).isEqualTo(winner.name());
            String winningPassword = winner.name().equals("Asha") ? "safe-password-123" : "other-password-123";
            assertThat(stored.getPasswordHash()).hasSize(60).isNotEqualTo(winningPassword);
            assertThat(passwords.matches(winningPassword, stored.getPasswordHash())).isTrue();
            assertThat(jdbc.queryForObject("select count(*) from users where email=?", Integer.class, email)).isEqualTo(1);
            assertThat(jdbc.queryForList("select s.* from sessions s join users u on u.id=s.user_id where u.email=?", email)).isEmpty();
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }
    }

    /** Allocate a unique natural key without clearing unrelated test data. */
    private String email() { return UUID.randomUUID() + "@example.com"; }
    /** Exercise the real controller and preserve the exact request shape. */
    private org.springframework.test.web.servlet.ResultActions submit(Object body) throws Exception {
        return mvc.perform(post("/api/v1/auth/register").contentType("application/json")
                .content(json.writeValueAsString(body)));
    }
    /** Prove direct service calls commit normalized identity and salted hashes. */
    @Test void servicePersistsNormalizedIdentityAndHash() {
        String email = email();
        var response = registration.register(new RegistrationRequest("  Asha  ", "  " + email.toUpperCase() + "  ", "safe-password-123"));
        var stored = users.findByEmail(email).orElseThrow();
        assertThat(response.id()).isEqualTo(stored.getId());
        assertThat(response.name()).isEqualTo("Asha");
        assertThat(stored.getPasswordHash()).isNotEqualTo("safe-password-123").hasSize(60);
        assertThat(passwords.matches("safe-password-123", stored.getPasswordHash())).isTrue();
        assertThat(jdbc.queryForObject("select email from users where id = ?", String.class, response.id())).isEqualTo(email);
    }
    /** Reject normalized duplicates through the service without another identity. */
    @Test void serviceRejectsDuplicateEmail() {
        String email = email();
        var original = registration.register(new RegistrationRequest("Asha", email, "safe-password-123"));
        assertThatThrownBy(() -> registration.register(new RegistrationRequest("Ben", email.toUpperCase(), "other-password-123")))
                .isInstanceOf(ApiException.class).hasMessage("This email is already registered.");
        assertThat(users.findByEmail(email).orElseThrow().getId()).isEqualTo(original.id());
        assertThat(jdbc.queryForObject("select count(*) from users where email = ?", Integer.class, email)).isEqualTo(1);
    }
    /** Reject invalid service input before any persistence or hashing. */
    @Test void serviceRejectsInvalidFieldsAndUnicodeByteOverflow() {
        String email = email();
        assertThatThrownBy(() -> registration.register(new RegistrationRequest(" ", email, "short"))).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> registration.register(new RegistrationRequest("Asha", email, "é".repeat(37)))).isInstanceOf(ApiException.class);
        assertThat(users.findByEmail(email)).isEmpty();
    }
    /** Prove HTTP creation exposes only public fields and stores the actual hash. */
    @Test void httpReturns201WithPublicIdentityAndDatabaseReadback() throws Exception {
        String email = email();
        String body = submit(Map.of("name", "Asha", "email", email.toUpperCase(), "password", "safe-password-123"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.email").value(email))
                .andExpect(jsonPath("$.name").value("Asha")).andExpect(jsonPath("$.id").isString())
                .andExpect(jsonPath("$.password").doesNotExist()).andExpect(jsonPath("$.passwordHash").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        var result = json.readTree(body);
        assertThat(result.size()).isEqualTo(3);
        String hash = jdbc.queryForObject("select password_hash from users where id = ?", String.class, UUID.fromString(result.get("id").asText()));
        assertThat(passwords.matches("safe-password-123", hash)).isTrue();
    }
    /** Return conflict for case and surrounding-space variants of an existing email. */
    @Test void httpDuplicateNormalizedEmailReturns409() throws Exception {
        String email = email();
        submit(Map.of("name", "Asha", "email", email, "password", "safe-password-123")).andExpect(status().isCreated());
        submit(Map.of("name", "Ben", "email", " " + email.toUpperCase() + " ", "password", "other-password-123"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("EMAIL_EXISTS"))
                .andExpect(jsonPath("$.fields.email").isString());
        assertThat(jdbc.queryForObject("select count(*) from users where email = ?", Integer.class, email)).isEqualTo(1);
    }
    /** Validate missing and malformed fields without leaking parser details. */
    @ParameterizedTest
    @ValueSource(strings = {"{}", "null", "[]", "{", "{\"name\":12,\"email\":false,\"password\":[]}",
        "{\"name\":\"Asha\",\"email\":\"asha@example.com\"}",
        "{\"email\":\"asha@example.com\",\"password\":\"safe-password-123\"}",
        "{\"name\":\"Asha\",\"password\":\"safe-password-123\"}",
        "{\"name\":null,\"email\":null,\"password\":null}",
        "{\"name\":\"Asha\",\"email\":\"asha@example.com\",\"password\":\"safe-password-123\",\"role\":\"ADMIN\"}"})
    void invalidJsonAndMissingFieldsReturn400(String body) throws Exception {
        mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(body))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").isString())
                .andExpect(jsonPath("$.message").isString()).andExpect(jsonPath("$.fields").isMap());
    }
    /** Cover exact boundaries and ensure invalid requests cannot write identities. */
    @Test void fieldValidationAndPasswordBoundaries() throws Exception {
        for (var invalid : java.util.List.of(
                Map.of("name", " ", "email", email(), "password", "safe-password-123"),
                Map.of("name", "a".repeat(41), "email", email(), "password", "safe-password-123"),
                Map.of("name", "Asha", "email", "not-email", "password", "safe-password-123"),
                Map.of("name", "Asha", "email", "a".repeat(255) + "@example.com", "password", "safe-password-123"),
                Map.of("name", "Asha", "email", email(), "password", "a".repeat(11)),
                Map.of("name", "Asha", "email", email(), "password", "a".repeat(73)),
                Map.of("name", "Asha", "email", email(), "password", "é".repeat(37)))) {
            submit(invalid).andExpect(status().isBadRequest()).andExpect(jsonPath("$.fields").isMap());
            assertThat(users.findByEmail(invalid.get("email"))).isEmpty();
        }
        submit(Map.of("name", "A", "email", email(), "password", "a".repeat(12))).andExpect(status().isCreated());
        submit(Map.of("name", "a".repeat(40), "email", email(), "password", "a".repeat(72))).andExpect(status().isCreated());
    }
    /** Keep injection-like names inert data and reject injected email expressions. */
    @Test void securityInputsAreBoundAsData() throws Exception {
        String email = email();
        String name = "<script>alert(1)</script>";
        submit(Map.of("name", name, "email", email, "password", "safe-password-123"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.name").value(name));
        assertThat(jdbc.queryForObject("select name from users where email = ?", String.class, email)).isEqualTo(name);
        submit(Map.of("name", "Asha", "email", "' OR 1=1;--", "password", "safe-password-123"))
                .andExpect(status().isBadRequest());
    }
    /** Enforce the database uniqueness constraint even when bypassing the service. */
    @Test void databaseEnforcesNormalizedUniqueEmail() {
        String email = email();
        registration.register(new RegistrationRequest("Asha", email, "safe-password-123"));
        assertThatThrownBy(() -> jdbc.update("insert into users(id,name,email,password_hash) values(?,?,?,?)",
                UUID.randomUUID(), "Ben", email, passwords.encode("safe-password-123")))
                .isInstanceOf(org.springframework.dao.DuplicateKeyException.class);
        assertThatThrownBy(() -> jdbc.update("insert into users(id,name,email,password_hash) values(?,?,?,?)",
                UUID.randomUUID(), "Ben", email.toUpperCase(), passwords.encode("safe-password-123")))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    /** Allow liveness and registration only; never trust a forged bearer header. */
    @Test void publicHealthAndProtectedBoundaries() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
        mvc.perform(get("/api/v1/accounts")).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer forged"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/register")).andExpect(status().isUnauthorized());
        mvc.perform(options("/api/v1/auth/register").header("Origin", "http://localhost:5173")
                .header("Access-Control-Request-Method", "POST")).andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
        mvc.perform(options("/api/v1/auth/register").header("Origin", "https://hostile.example")
                .header("Access-Control-Request-Method", "POST")).andExpect(status().isForbidden());
    }
}
