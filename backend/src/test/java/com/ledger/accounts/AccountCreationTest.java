package com.ledger.accounts;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.identity.*;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise service validation and HTTP creation against isolated real PostgreSQL state. */
@SpringBootTest
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class AccountCreationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired IdentityService identity;
    @Autowired AccountService accounts;
    User owner;
    String token;

    /** Keep tests isolated without substituting an in-memory database or mocked repository. */
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        String schema = "creation_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_creation_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
    }
    /** Register and authenticate through real identity services. */
    @BeforeEach void customer() {
        owner = identity.register(new RegistrationRequest("Creation Customer", "creation@example.com", "Creation password 123!"));
        token = identity.login(new LoginRequest(owner.email(), "Creation password 123!")).token();
    }
    /** Create through HTTP and compare every safe response field with a subsequent private GET. */
    @Test void createsActiveZeroAccountAndRequeriesPersistedState() throws Exception {
        var result = mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token)
            .contentType("application/json").content("{\"name\":\"  Rainy day  \"}"))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.name").value("Rainy day"))
            .andExpect(jsonPath("$.balance").value("0.00")).andExpect(jsonPath("$.status").value("ACTIVE"))
            .andExpect(jsonPath("$.customerId").value(owner.id().toString()))
            .andExpect(jsonPath("$.customerName").value(owner.name()))
            .andExpect(jsonPath("$.ownerId").doesNotExist()).andExpect(jsonPath("$.openingBalance").doesNotExist())
            .andExpect(header().string("Cache-Control", "no-store")).andReturn();
        String body = result.getResponse().getContentAsString();
        String id = json.readTree(body).get("id").asText();
        assertThat(id).matches("ACC-[0-9a-f-]{36}").hasSize(40);
        assertThat(result.getResponse().getHeader("Location")).isEqualTo("/api/v1/accounts/" + id);
        mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(content().json(body, true));
        assertThat(jdbc.queryForObject("SELECT owner_id FROM accounts WHERE id = ?", UUID.class, id)).isEqualTo(owner.id());
        assertThat(jdbc.queryForObject("SELECT opening_balance FROM accounts WHERE id = ?", BigDecimal.class, id)).isEqualByComparingTo("0.00");
        assertThat(jdbc.queryForObject("SELECT balance FROM accounts WHERE id = ?", BigDecimal.class, id)).isEqualByComparingTo("0.00");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isZero();
    }
    /** Reject absent authority before body validation and preserve zero account writes. */
    @Test void unauthorizedCreationFailsClosed() throws Exception {
        mvc.perform(post("/api/v1/accounts").contentType("application/json").content("{\"name\":\"Private\"}"))
            .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer invalid")
            .contentType("application/json").content("{}"))
            .andExpect(status().isUnauthorized());
        assertThatThrownBy(() -> accounts.create(null, new CreateAccountRequest("Private")))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(401));
        assertThatThrownBy(() -> accounts.create(UUID.randomUUID(), new CreateAccountRequest("Private")))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(401));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isZero();
    }
    /** Reject missing, null, wrong-type, blank and unrecognized fields without accepting overrides. */
    @ParameterizedTest
    @ValueSource(strings = {"{}", "null", "{\"name\":null}", "{\"name\":123}", "{\"name\":true}",
        "{\"name\":[]}", "{\"name\":{}}", "{\"name\":\"\"}", "{\"name\":\"   \"}",
        "{\"name\":\"Valid\",\"ownerId\":\"foreign\"}", "{\"name\":\"Valid\",\"balance\":\"100.00\"}",
        "{\"name\":\"Valid\",\"initialBalance\":1}", "{\"name\":\"Valid\",\"status\":\"FROZEN\"}",
        "{\"name\":\"Valid\",\"type\":\"SAVINGS\"}", "{\"name\":\"Valid\",\"customerName\":\"Foreign\"}",
        "{\"name\":\"Valid\",\"unknown\":true}"})
    void invalidJsonHasNoWrites(String body) throws Exception {
        mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token)
            .contentType("application/json").content(body)).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isZero();
    }
    /** Enforce service validation independently of the controller, including exact length bounds. */
    @Test void serviceRejectsInvalidNamesAndAcceptsHundredCharacters() throws Exception {
        for (CreateAccountRequest request : Arrays.asList(null, new CreateAccountRequest(null),
            new CreateAccountRequest(""), new CreateAccountRequest(" \t\n"), new CreateAccountRequest("x".repeat(101)))) {
            assertThatThrownBy(() -> accounts.create(owner.id(), request))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token).contentType("application/json")
            .content(json.writeValueAsString(Map.of("name", "x".repeat(101))))).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isZero();
        Account created = accounts.create(owner.id(), new CreateAccountRequest("x".repeat(100)));
        assertThat(accounts.get(owner.id(), created.id())).isEqualTo(created);
        assertThat(created.name()).hasSize(100);
    }
    /** Generate independent IDs for many repeated names and preserve SQL-like names literally. */
    @Test void repeatedCreatesAreUniqueAndSqlNamesAreLiteral() throws Exception {
        String name = "O'Brien'); DROP TABLE accounts; -- %_";
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < 50; i++) {
            var result = mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token)
                .contentType("application/json").content(json.writeValueAsString(Map.of("name", name))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.name").value(name)).andReturn();
            assertThat(ids.add(json.readTree(result.getResponse().getContentAsString()).get("id").asText())).isTrue();
        }
        assertThat(accounts.list(owner.id(), "%_", "ACTIVE")).hasSize(50).extracting(Account::name).containsOnly(name);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isEqualTo(50L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(1L);
    }
    /** Authenticated HTTP creation preserves markup as literal JSON and SQL-bound text on readback. */
    @ParameterizedTest @ValueSource(strings = {"<script>alert(1)</script>", "<img src=x onerror=alert(1)>"})
    void markupAccountNamesRoundTripAsText(String name) throws Exception {
        String body = mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token)
            .contentType("application/json").content(json.writeValueAsString(Map.of("name", name))))
            .andExpect(status().isCreated()).andExpect(content().contentTypeCompatibleWith("application/json"))
            .andExpect(jsonPath("$.name").value(name)).andReturn().getResponse().getContentAsString();
        String id = json.readTree(body).get("id").asText();
        mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.name").value(name));
        assertThat(jdbc.queryForObject("SELECT name FROM accounts WHERE id = ? AND owner_id = ?", String.class, id, owner.id())).isEqualTo(name);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isZero();
    }

    /** Keep created accounts private in list, search and detail lookups for a foreign customer. */
    @Test void readAndListRemainOwnerFiltered() throws Exception {
        Account created = accounts.create(owner.id(), new CreateAccountRequest("Private reserve"));
        User other = identity.register(new RegistrationRequest("Other Customer", "other@example.com", "Creation password 123!"));
        String otherToken = identity.login(new LoginRequest(other.email(), "Creation password 123!")).token();
        Account foreign = accounts.create(other.id(), new CreateAccountRequest("Other reserve"));
        mvc.perform(get("/api/v1/accounts").header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
            .andExpect(jsonPath("$.items[0].id").value(created.id()));
        mvc.perform(get("/api/v1/accounts").param("query", created.id()).header("Authorization", "Bearer " + otherToken))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));
        mvc.perform(get("/api/v1/accounts/" + created.id()).header("Authorization", "Bearer " + otherToken))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.message").value("Account not found"));
        mvc.perform(get("/api/v1/accounts/" + foreign.id()).header("Authorization", "Bearer " + token))
            .andExpect(status().isNotFound());
        assertThat(accounts.list(other.id(), "", "")).containsExactly(foreign);
    }
}
