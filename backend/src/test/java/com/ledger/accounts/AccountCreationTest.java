package com.ledger.accounts;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.auth.*;
import com.ledger.common.ApiException;
import jakarta.validation.Validator;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Verify creation defaults, strict HTTP input and collisions against actual PostgreSQL. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AccountCreationTest {
    @Autowired AccountService accounts;
    @Autowired AccountRepository repository;
    @Autowired RegistrationService registration;
    @Autowired AuthService auth;
    @Autowired Validator validator;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired PlatformTransactionManager manager;
    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    private static final String PASSWORD = "CreationTest!2026";

    /** Register unique real identities without resetting shared fixtures. */
    private UserResponse user() {
        return registration.register(new RegistrationRequest("Account customer", UUID.randomUUID() + "@example.com", PASSWORD));
    }
    /** Authenticate through the same password/session service used by HTTP. */
    private String bearer(UserResponse user) {
        return "Bearer " + auth.login(new LoginRequest(user.email(), PASSWORD)).token();
    }
    /** Prove direct service creation persists trimmed labels and server-chosen defaults. */
    @Test void serviceCreatesDefaultsAndReadbackWithBoundaryLabels() {
        var owner = user();
        for (String label : List.of("  Everyday savings  ", "x", "x".repeat(40))) {
            var created = accounts.create(owner, new CreateAccountRequest(label));
            assertThat(created.id()).matches("ACC-[0-9a-f-]{36}").hasSize(40);
            assertThat(created.label()).isEqualTo(label.strip());
            assertThat(created.customerName()).isEqualTo(owner.name());
            assertThat(created.status()).isEqualTo("ACTIVE");
            assertThat(created.openingCents()).isZero();
            assertThat(created.balanceCents()).isZero();
            assertThat(accounts.detail(owner.id(), created.id())).isEqualTo(created);
            assertThat(repository.findById(created.id()).orElseThrow().getOwnerId()).isEqualTo(owner.id());
            assertThat(jdbc.queryForObject("select customer_id from accounts where id=?", String.class, created.id())).isEqualTo(owner.id().toString());
            assertThat(jdbc.queryForObject("select count(*) from journal where account_id=?", Integer.class, created.id())).isZero();
        }
        assertThat(accounts.list(owner.id(), "", "").items()).hasSize(3);
        assertThat(accounts.list(owner.id(), "", "").totalBalanceCents()).isZero();
    }
    /** Reject invalid direct calls before any row is written. */
    @Test void serviceRejectsMissingIdentityAndInvalidLabelsWithoutWrites() {
        var owner = user();
        for (String label : Arrays.asList(null, "", "  \t\n", "\u2003", "x".repeat(41))) {
            assertThatThrownBy(() -> accounts.create(owner, new CreateAccountRequest(label)))
                    .isInstanceOfSatisfying(ApiException.class, error -> {
                        assertThat(error.getStatus().value()).isEqualTo(400);
                        assertThat(error.getFields()).containsKey("label");
                    });
        }
        assertThatThrownBy(() -> accounts.create(owner, null)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> accounts.create(null, new CreateAccountRequest("Savings")))
                .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.getStatus().value()).isEqualTo(401));
        assertThat(accounts.list(owner.id(), "", "").items()).isEmpty();
    }
    /** Assert the exact public response and ownership isolation through real bearer HTTP. */
    @Test void httpCreates201AndReadsBackOnlyForAuthenticatedOwner() throws Exception {
        var owner = user();
        var other = user();
        String token = bearer(owner);
        var result = mvc.perform(post("/api/v1/accounts").header("Authorization", token)
                .header("X-User-Id", other.id()).param("ownerId", other.id().toString())
                .contentType("application/json").content("{\"label\":\"  My savings  \"}"))
                .andExpect(status().isCreated()).andReturn();
        var created = json.readTree(result.getResponse().getContentAsString());
        assertThat(created.size()).isEqualTo(6);
        assertThat(created.get("label").asText()).isEqualTo("My savings");
        assertThat(created.get("customerName").asText()).isEqualTo(owner.name());
        assertThat(created.get("status").asText()).isEqualTo("ACTIVE");
        assertThat(created.get("openingCents").asLong()).isZero();
        assertThat(created.get("balanceCents").asLong()).isZero();
        String id = created.get("id").asText();
        mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", token))
                .andExpect(status().isOk()).andExpect(content().json(created.toString(), true));
        mvc.perform(get("/api/v1/accounts").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(id))
                .andExpect(jsonPath("$.totalBalanceCents").value(0));
        String foreign = mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", bearer(other)))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        String missing = mvc.perform(get("/api/v1/accounts/not-found").header("Authorization", bearer(other)))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        assertThat(foreign).isEqualTo(missing);
        assertThat(accounts.list(other.id(), "", "").items()).isEmpty();
    }
    /** Accept both label length boundaries after trimming through the actual HTTP controller. */
    @Test void httpAcceptsOneAndFortyCharacterLabelsAfterTrimming() throws Exception {
        var owner = user();
        String token = bearer(owner);
        for (String label : List.of("x", "x".repeat(40))) {
            mvc.perform(post("/api/v1/accounts").header("Authorization", token).contentType("application/json")
                    .content(json.writeValueAsString(Map.of("label", "  " + label + "  "))))
                    .andExpect(status().isCreated()).andExpect(jsonPath("$.label").value(label));
        }
        assertThat(accounts.list(owner.id(), "", "").items()).hasSize(2);
    }
    /** Persist SQL expressions and markup as bound display text without changing existing rows or ownership. */
    @Test void httpPersistsSqlAndMarkupLabelsAsInertOwnedText() throws Exception {
        var owner = user();
        var other = user();
        accounts.create(owner, new CreateAccountRequest("Owner sentinel"));
        accounts.create(other, new CreateAccountRequest("Other sentinel"));
        String token = bearer(owner);
        String otherToken = bearer(other);
        var usersBefore = jdbc.queryForList("select * from users order by id");
        var otherAccountsBefore = jdbc.queryForList("select * from accounts where owner_id=? order by id", other.id());
        for (String label : List.of("' OR '1'='1", "x'); DROP TABLE users;--", "' || (SELECT current_user) || '",
                "<script>alert(1)</script>", "<img src=x onerror=alert(1)>")) {
            assertThat(label.length()).isBetween(1, 40);
            var accountsBefore = jdbc.queryForList("select * from accounts order by id");
            var result = mvc.perform(post("/api/v1/accounts").header("Authorization", token)
                    .header("X-User-Id", other.id()).param("ownerId", other.id().toString())
                    .contentType("application/json").content(json.writeValueAsString(Map.of("label", label))))
                    .andExpect(status().isCreated()).andExpect(jsonPath("$.label").value(label)).andReturn();
            var created = json.readTree(result.getResponse().getContentAsString());
            String id = created.get("id").asText();
            assertThat(jdbc.queryForObject("select label from accounts where id=?", String.class, id)).isEqualTo(label);
            assertThat(jdbc.queryForObject("select owner_id from accounts where id=?", UUID.class, id)).isEqualTo(owner.id());
            assertThat(jdbc.queryForObject("select customer_id from accounts where id=?", String.class, id)).isEqualTo(owner.id().toString());
            assertThat(jdbc.queryForList("select * from accounts where id<>? order by id", id)).isEqualTo(accountsBefore);
            assertThat(jdbc.queryForList("select * from users order by id")).isEqualTo(usersBefore);
            assertThat(jdbc.queryForList("select * from accounts where owner_id=? order by id", other.id())).isEqualTo(otherAccountsBefore);
            mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", token))
                    .andExpect(status().isOk()).andExpect(content().json(created.toString(), true));
            mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", otherToken))
                    .andExpect(status().isNotFound());
            String foreignList = mvc.perform(get("/api/v1/accounts").header("Authorization", otherToken))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
            assertThat(json.readTree(foreignList).get("items").size()).isEqualTo(1);
            assertThat(json.readTree(foreignList).get("items").get(0).get("label").asText()).isEqualTo("Other sentinel");
        }
    }
    /** Reject overlength SQL and markup labels before any account, user or journal row changes. */
    @Test void httpRejectsOverlengthSqlAndMarkupLabelsWithoutWrites() throws Exception {
        var owner = user();
        var other = user();
        accounts.create(owner, new CreateAccountRequest("Owner sentinel"));
        accounts.create(other, new CreateAccountRequest("Other sentinel"));
        String token = bearer(owner);
        var accountsBefore = jdbc.queryForList("select * from accounts order by id");
        var usersBefore = jdbc.queryForList("select * from users order by id");
        var journalBefore = jdbc.queryForList("select * from journal order by id");
        var operationsBefore = jdbc.queryForList("select * from operations order by id");
        for (String prefix : List.of("' OR '1'='1", "x'); DROP TABLE users;--", "' || (SELECT current_user) || '",
                "<script>alert(1)</script>", "<img src=x onerror=alert(1)>")) {
            String label = prefix + "x".repeat(41 - prefix.length());
            assertThat(label).hasSize(41);
            mvc.perform(post("/api/v1/accounts").header("Authorization", token).contentType("application/json")
                    .content(json.writeValueAsString(Map.of("label", label))))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.fields.label").exists());
            assertThat(jdbc.queryForList("select * from accounts order by id")).isEqualTo(accountsBefore);
            assertThat(jdbc.queryForList("select * from users order by id")).isEqualTo(usersBefore);
            assertThat(jdbc.queryForList("select * from journal order by id")).isEqualTo(journalBefore);
            assertThat(jdbc.queryForList("select * from operations order by id")).isEqualTo(operationsBefore);
        }
    }
    /** Reject missing, unknown, malformed and mistyped JSON without accepting ownership overrides. */
    @Test void httpRejectsInvalidBodiesAndUnauthenticatedCreation() throws Exception {
        var owner = user();
        String token = bearer(owner);
        for (String body : List.of("{}", "null", "[]", "{", "{\"label\":null}", "{\"label\":true}",
                "{\"label\":123}", "{\"label\":[]}", "{\"label\":{}}", "{\"label\":\" \"}",
                "{\"label\":\"" + "x".repeat(41) + "\"}", "{\"label\":\"Savings\",\"ownerId\":\"forged\"}",
                "{\"label\":\"Savings\",\"balanceCents\":100}", "{\"label\":\"Savings\"} {}")) {
            mvc.perform(post("/api/v1/accounts").header("Authorization", token).contentType("application/json").content(body))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/v1/accounts").header("Authorization", token).contentType("application/json"))
                .andExpect(status().isBadRequest());
        for (String tokenValue : List.of("", "Bearer forged")) {
            mvc.perform(post("/api/v1/accounts").header("Authorization", tokenValue).contentType("application/json").content("{\"label\":\"Savings\"}"))
                    .andExpect(status().isUnauthorized());
        }
        assertThat(accounts.list(owner.id(), "", "").items()).isEmpty();
    }
    /** Force collisions with all reserved legacy IDs and prove no existing row is overwritten. */
    @Test void collisionsRetryWithoutOverwritingAndExhaustionFailsSafely() {
        var owner = user();
        var tx = new TransactionTemplate(manager);
        tx.executeWithoutResult(status -> {
            var reserved = List.of("A1001", "A1002", "A1003", "A1004", "A1005", "ASHA-SAVINGS");
            for (String id : reserved) repository.insertNew(id, owner.id(), owner.id().toString(), owner.name(), "Reserved");
            var before = jdbc.queryForList("select * from accounts where id in ('A1001','A1002','A1003','A1004','A1005','ASHA-SAVINGS') order by id");
            String fresh = "ACC-" + UUID.randomUUID();
            var candidates = new ArrayDeque<>(reserved);
            candidates.add(fresh);
            var service = new AccountService(repository, validator, candidates::removeFirst);
            assertThat(service.create(owner, new CreateAccountRequest("New savings")).id()).isEqualTo(fresh);
            assertThat(jdbc.queryForList("select * from accounts where id in ('A1001','A1002','A1003','A1004','A1005','ASHA-SAVINGS') order by id")).isEqualTo(before);
            var exhausted = new AccountService(repository, validator, () -> "A1001");
            assertThatThrownBy(() -> exhausted.create(owner, new CreateAccountRequest("Never inserted")))
                    .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.getStatus().value()).isEqualTo(503));
            status.setRollbackOnly();
        });
    }
    /** Race real transactional services through the same candidate ID and preserve every creation. */
    @Test void concurrentCreationsWithSharedCandidateRemainUnique() throws Exception {
        var owner = user();
        String shared = "ACC-" + UUID.randomUUID();
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(6)) {
            List<Future<AccountService.AccountResponse>> futures = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                futures.add(executor.submit(() -> {
                    start.await(10, TimeUnit.SECONDS);
                    var candidates = new ArrayDeque<>(List.of(shared, "ACC-" + UUID.randomUUID()));
                    return new TransactionTemplate(manager).execute(status ->
                            new AccountService(repository, validator, candidates::removeFirst).create(owner, new CreateAccountRequest("Concurrent")));
                }));
            }
            start.countDown();
            Set<String> ids = new HashSet<>();
            for (var future : futures) ids.add(future.get(20, TimeUnit.SECONDS).id());
            assertThat(ids).hasSize(6).contains(shared);
            assertThat(accounts.list(owner.id(), "", "").items()).hasSize(6)
                    .allSatisfy(account -> {
                        assertThat(account.status()).isEqualTo("ACTIVE");
                        assertThat(account.balanceCents()).isZero();
                    });
        }
    }
}
