package com.ledger;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Verify identity, accounts, movements and history across real HTTP boundaries. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AccountJourneyIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    /** Register and authenticate an independent customer through public endpoints. */
    private String login() throws Exception {
        String email = UUID.randomUUID() + "@example.com";
        mvc.perform(post("/api/v1/auth/register").contentType("application/json")
                .content(json.writeValueAsString(Map.of("name", "Journey customer", "email", email, "password", "LedgerDemo!2026"))))
                .andExpect(status().isCreated());
        var response = mvc.perform(post("/api/v1/auth/login").contentType("application/json")
                .content(json.writeValueAsString(Map.of("email", email, "password", "LedgerDemo!2026"))))
                .andExpect(status().isOk()).andReturn();
        return "Bearer " + json.readTree(response.getResponse().getContentAsString()).get("token").asText();
    }

    /** Create a zero-opening account and return its server-generated identity. */
    private String account(String token, String label) throws Exception {
        var response = mvc.perform(post("/api/v1/accounts").header("Authorization", token).contentType("application/json")
                .content(json.writeValueAsString(Map.of("label", label))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.balanceCents").value(0)).andReturn();
        return json.readTree(response.getResponse().getContentAsString()).get("id").asText();
    }

    /** Generate a valid independent ledger reference. */
    private String reference() { return UUID.randomUUID().toString().replace("-", "").substring(0, 24); }

    /** Chain registration, creation, posting, transfer, history and revocation. */
    @Test void completeJourneyConservesBalancesAndPersistsLinkedHistory() throws Exception {
        String token = login();
        String source = account(token, "Everyday");
        String destination = account(token, "Savings");
        String deposit = reference();
        String key = UUID.randomUUID().toString();
        String body = json.writeValueAsString(Map.of("accountId", source, "type", "DEPOSIT", "amount", "100.00", "reference", deposit));
        for (int retry = 0; retry < 2; retry++) {
            mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", key)
                    .contentType("application/json").content(body)).andExpect(status().isCreated())
                    .andExpect(jsonPath("$.accounts[0].balanceCents").value(10000));
        }
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", UUID.randomUUID())
                .contentType("application/json").content(json.writeValueAsString(Map.of("accountId", source, "type", "WITHDRAW", "amount", "10.00", "reference", reference()))))
                .andExpect(status().isCreated());
        String transfer = reference();
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", UUID.randomUUID())
                .contentType("application/json").content(json.writeValueAsString(Map.of("sourceAccountId", source, "destinationAccountId", destination, "amount", "25.00", "reference", transfer))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.transactions.length()").value(2));
        mvc.perform(get("/api/v1/accounts/" + source).header("Authorization", token)).andExpect(status().isOk()).andExpect(jsonPath("$.balanceCents").value(6500));
        mvc.perform(get("/api/v1/accounts/" + destination).header("Authorization", token)).andExpect(status().isOk()).andExpect(jsonPath("$.balanceCents").value(2500));
        mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("q", transfer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(2));
        assertThat(jdbc.queryForObject("select sum(balance_cents) from accounts where id in (?,?)", Long.class, source, destination)).isEqualTo(9000L);
        assertThat(jdbc.queryForObject("select count(*) from journal where account_id in (?,?)", Long.class, source, destination)).isEqualTo(4L);
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", token)).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/transactions").header("Authorization", token)).andExpect(status().isUnauthorized());
    }

    /** Deny cross-owner chains and leave rejected movements absent from all read models. */
    @Test void foreignAndOverdraftRequestsLeaveNoPartialState() throws Exception {
        String owner = login();
        String outsider = login();
        String id = account(owner, "Private");
        String ref = reference();
        String body = json.writeValueAsString(Map.of("accountId", id, "type", "WITHDRAW", "amount", "1", "reference", ref));
        mvc.perform(post("/api/v1/transactions").header("Authorization", outsider).header("Idempotency-Key", UUID.randomUUID())
                .contentType("application/json").content(body)).andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/transactions").header("Authorization", owner).header("Idempotency-Key", UUID.randomUUID())
                .contentType("application/json").content(body)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSUFFICIENT_FUNDS"));
        mvc.perform(get("/api/v1/transactions").header("Authorization", outsider).param("accountId", id)).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/transactions").header("Authorization", owner).param("accountId", id)).andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(0));
        assertThat(jdbc.queryForObject("select balance_cents from accounts where id=?", Long.class, id)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from operations where reference=?", Long.class, ref)).isZero();
    }
}
