package com.ledger.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Verify identity, accounts, money and history across their real HTTP/database boundaries. */
@SpringBootTest
@AutoConfigureMockMvc
class CustomerJourneyTest {
    @Autowired MockMvc http;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    /** Select a disposable migrated PostgreSQL schema, never the demonstration database. */
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        String schema = "journey_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_journey_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
    }

    /** Register, sign in, create two accounts, post and transfer, then verify history and logout. */
    @Test void customerJourneyPersistsBalancesHistoryAndRevocation() throws Exception {
        String email = UUID.randomUUID() + "@example.com";
        String registration = json.writeValueAsString(java.util.Map.of("name", "Journey customer", "email", email, "password", "Journey password 123!"));
        String user = http.perform(post("/api/v1/auth/register").contentType("application/json").content(registration))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String token = login(email);
        String source = create(token, "Everyday");
        String destination = create(token, "Reserve");
        String reference = reference();
        String intent = json.writeValueAsString(java.util.Map.of("accountId", source, "type", "DEPOSIT", "amount", "100.01", "reference", reference, "requestKey", UUID.randomUUID().toString()));
        http.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + token).contentType("application/json").content(intent))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.balances['" + source + "']").value("100.01"));
        http.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + token).contentType("application/json").content(intent))
            .andExpect(status().isOk()).andExpect(jsonPath("$.reference").value(reference));
        http.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + token).contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("accountId", source, "destinationId", destination, "type", "TRANSFER", "amount", "25.01", "reference", reference(), "requestKey", UUID.randomUUID().toString()))))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.balances['" + source + "']").value("75.00"))
            .andExpect(jsonPath("$.balances['" + destination + "']").value("25.01"));
        http.perform(get("/api/v1/accounts/" + source).header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.balance").value("75.00"));
        http.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2));
        http.perform(get("/api/v1/transactions").param("accountId", destination).header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].type").value("TRANSFER"));
        UUID owner = UUID.fromString(json.readTree(user).get("id").asText());
        assertThat(jdbc.queryForObject("SELECT sum(balance) FROM accounts WHERE owner_id = ?", java.math.BigDecimal.class, owner)).isEqualByComparingTo("100.01");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions WHERE owner_id = ?", Integer.class, owner)).isEqualTo(2);
        http.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + token)).andExpect(status().isNoContent());
        http.perform(get("/api/v1/accounts").header("Authorization", "Bearer " + token)).andExpect(status().isUnauthorized());
        String renewed = login(email);
        http.perform(get("/api/v1/accounts/" + destination).header("Authorization", "Bearer " + renewed))
            .andExpect(status().isOk()).andExpect(jsonPath("$.balance").value("25.01"));
    }

    /** Propagate foreign ownership and overdraft rejection without financial or history leakage. */
    @Test void rejectedCrossFeatureActionsKeepBothOwnersStateIntact() throws Exception {
        String[] tokens = new String[2];
        String[] accounts = new String[2];
        for (int index = 0; index < 2; index++) {
            String email = UUID.randomUUID() + "@example.com";
            http.perform(post("/api/v1/auth/register").contentType("application/json")
                .content(json.writeValueAsString(java.util.Map.of("name", "Isolated customer", "email", email, "password", "Journey password 123!"))))
                .andExpect(status().isCreated());
            tokens[index] = login(email); accounts[index] = create(tokens[index], "Private");
        }
        http.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + tokens[0]).contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("accountId", accounts[0], "destinationId", accounts[1], "type", "TRANSFER", "amount", "1.00", "reference", reference(), "requestKey", UUID.randomUUID().toString()))))
            .andExpect(status().isNotFound());
        http.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + tokens[0]).contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("accountId", accounts[0], "type", "WITHDRAW", "amount", "1.00", "reference", reference(), "requestKey", UUID.randomUUID().toString()))))
            .andExpect(status().isUnprocessableEntity());
        http.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + tokens[0]).param("accountId", accounts[1])).andExpect(status().isNotFound());
        for (int index = 0; index < 2; index++) {
            http.perform(get("/api/v1/accounts/" + accounts[index]).header("Authorization", "Bearer " + tokens[index]))
                .andExpect(status().isOk()).andExpect(jsonPath("$.balance").value("0.00"));
            http.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + tokens[index]))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        }
    }

    /** Obtain an actual issued session through the HTTP credential boundary. */
    private String login(String email) throws Exception {
        String response = http.perform(post("/api/v1/auth/login").contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("email", email, "password", "Journey password 123!"))))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(response).get("token").asText();
    }
    /** Create and validate a persisted account through the real owner-bound HTTP endpoint. */
    private String create(String token, String name) throws Exception {
        String response = http.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token).contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("name", name))))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.balance").value("0.00"))
            .andReturn().getResponse().getContentAsString();
        return json.readTree(response).get("id").asText();
    }
    /** Generate a legal global reference for an independent financial intent. */
    private String reference() { return UUID.randomUUID().toString().replace("-", "").substring(0, 24); }
}
