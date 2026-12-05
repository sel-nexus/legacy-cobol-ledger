package com.ledger.transactions;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.accounts.*;
import com.ledger.auth.*;
import com.ledger.common.ApiException;
import com.ledger.demo.DemoSeeder;
import com.ledger.transfers.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise statement services and authenticated HTTP against real PostgreSQL. */
@SpringBootTest(properties = {"ledger.seed-on-startup=false", "ledger.demo-password=LedgerDemo!2026"})
@AutoConfigureMockMvc
@ActiveProfiles("test")
class HistoryTest {
    @Autowired HistoryService history;
    @Autowired PostingService posting;
    @Autowired TransferService transfers;
    @Autowired AccountService accounts;
    @Autowired RegistrationService registration;
    @Autowired AuthService auth;
    @Autowired DemoSeeder seeder;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    private static final String PASSWORD = "LedgerDemo!2026";

    /** Create an isolated owner without resetting any shared data. */
    private UserResponse user() {
        return registration.register(new RegistrationRequest("History customer", UUID.randomUUID() + "@example.com", PASSWORD));
    }
    /** Establish a real persisted bearer session. */
    private String bearer(UserResponse owner) { return "Bearer " + auth.login(new LoginRequest(owner.email(), PASSWORD)).token(); }
    /** Generate a globally unique valid reference. */
    private String ref() { return UUID.randomUUID().toString().replace("-", "").substring(0, 24); }
    /** Read unmodified packaged migration fixtures. */
    private String fixture(String name) throws Exception {
        try (var stream = new ClassPathResource("seed/" + name).getInputStream()) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
    /** Assert exact safe status for direct service validation. */
    private void rejected(UUID owner, String account, String search, String type, int page, int size, int status) {
        assertThatThrownBy(() -> history.list(owner, account, search, type, page, size))
                .isInstanceOfSatisfying(ApiException.class, failure -> assertThat(failure.getStatus().value()).isEqualTo(status));
    }

    /** Verify all eight original records through owned HTTP statements, retaining sequence and dates. */
    @Test void seedStatementsPreserveEveryFieldAndOriginalJournalOrder() throws Exception {
        seeder.seed(fixture("accounts.dat"), fixture("transactions.dat"));
        String[] owners = {"asha", "ben", "carlos", "dina"};
        long[] balances = {120000,100000,300000,275000,85000,80000,510000,500000};
        String[] lines = fixture("transactions.dat").stripTrailing().split("\\R");
        for (int ownerIndex = 0; ownerIndex < owners.length; ownerIndex++) {
            var session = auth.login(new LoginRequest(owners[ownerIndex] + "@example.com", PASSWORD));
            var result = mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + session.token())
                            .param("q", "SEED-").param("accountId", "A100" + (ownerIndex + 1)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.page").value(0))
                    .andExpect(jsonPath("$.size").value(20)).andExpect(jsonPath("$.totalElements").value(2))
                    .andExpect(jsonPath("$.totalPages").value(1)).andReturn();
            var body = json.readTree(result.getResponse().getContentAsString());
            assertThat(body.size()).isEqualTo(5);
            assertThat(body.get("items").size()).isEqualTo(2);
            long previous = Long.MAX_VALUE;
            for (int index = 0; index < 2; index++) {
                int seed = ownerIndex * 2 + (1 - index);
                String[] expected = lines[seed].split("\\|");
                var leg = body.get("items").get(index);
                assertThat(leg.size()).isEqualTo(8);
                assertThat(leg.get("id").asLong()).isPositive().isLessThan(previous);
                previous = leg.get("id").asLong();
                assertThat(leg.get("reference").asText()).isEqualTo(expected[0]);
                assertThat(leg.get("accountId").asText()).isEqualTo(expected[1]);
                assertThat(leg.get("type").asText()).isEqualTo(expected[2]);
                assertThat(leg.get("amountCents").asLong()).isEqualTo(Long.parseLong(expected[3]));
                assertThat(leg.get("date").asText()).isEqualTo(expected[4]);
                assertThat(leg.get("status").asText()).isEqualTo("COMPLETED");
                assertThat(leg.get("balanceAfterCents").asLong()).isEqualTo(balances[seed]);
            }
        }
    }

    /** Prove descending sequence wins over dates and literal filters compose with bounded pages. */
    @Test void serviceOrderLiteralSearchTypesAndPagingHaveIndependentReadback() {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Statement"));
        var first = posting.post(owner.id(), UUID.randomUUID().toString(), new PostingRequest(account.id(), "DEPOSIT", "2", ref())).transactions().get(0);
        var second = posting.post(owner.id(), UUID.randomUUID().toString(), new PostingRequest(account.id(), "WITHDRAW", "0.50", ref())).transactions().get(0);
        var third = posting.post(owner.id(), UUID.randomUUID().toString(), new PostingRequest(account.id(), "DEPOSIT", "0.25", ref())).transactions().get(0);
        jdbc.update("update journal set date=? where id=?", java.sql.Date.valueOf("2099-01-01"), first.id());
        jdbc.update("update journal set date=? where id=?", java.sql.Date.valueOf("2000-01-01"), third.id());
        var all = history.list(owner.id(), account.id(), "", "", 0, 100);
        assertThat(all.items()).extracting(PostingService.Leg::id).containsExactly(third.id(), second.id(), first.id());
        assertThat(all.items().get(0).date()).isEqualTo(LocalDate.of(2000, 1, 1));
        assertThat(all.items().get(2).date()).isEqualTo(LocalDate.of(2099, 1, 1));
        assertThat(all.items()).extracting(PostingService.Leg::balanceAfterCents).containsExactly(175L, 150L, 200L);
        assertThat(history.list(owner.id(), "", account.id().toLowerCase(Locale.ROOT), "DEPOSIT", 0, 20).items())
                .extracting(PostingService.Leg::id).containsExactly(third.id(), first.id());
        assertThat(history.list(owner.id(), account.id(), second.reference().toLowerCase(Locale.ROOT), "WITHDRAW", 0, 20).items()).containsExactly(second);
        for (String literal : List.of("%", "' OR 1=1 --", "\\", "_not_present_")) {
            var empty = history.list(owner.id(), "", literal, "", 0, 20);
            assertThat(empty.items()).isEmpty();
            assertThat(empty.totalElements()).isZero();
        }
        var page = history.list(owner.id(), "", "", "", 1, 2);
        assertThat(page.items()).extracting(PostingService.Leg::id).containsExactly(first.id());
        assertThat(page.page()).isEqualTo(1);
        assertThat(page.size()).isEqualTo(2);
        assertThat(page.totalElements()).isEqualTo(3);
        assertThat(page.totalPages()).isEqualTo(2);
        assertThat(history.list(owner.id(), "", "", "", 0, 1).items()).hasSize(1);
        assertThat(history.list(owner.id(), "", "x".repeat(100), "", 0, 100).items()).isEmpty();
        assertThat(history.list(owner.id(), "", "", "", Integer.MAX_VALUE, 100).items()).isEmpty();
        assertThat(jdbc.queryForObject("select balance_cents from accounts where id=?", Long.class, account.id())).isEqualTo(175);
        assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(3);
    }

    /** Fail closed on foreign direct IDs, missing identity and every invalid filter boundary. */
    @Test void serviceOwnershipAndValidationDenyWithoutLeaks() {
        var owner = user(); var foreignOwner = user();
        var foreign = accounts.create(foreignOwner, new CreateAccountRequest("Foreign"));
        posting.post(foreignOwner.id(), UUID.randomUUID().toString(), new PostingRequest(foreign.id(), "DEPOSIT", "1", ref()));
        assertThat(history.list(owner.id(), null, null, null, 0, 20).items()).isEmpty();
        rejected(owner.id(), foreign.id(), "", "", 0, 20, 404);
        rejected(owner.id(), "missing", "", "", 0, 20, 404);
        rejected(null, "", "", "", 0, 20, 401);
        rejected(owner.id(), "", "", "", -1, 20, 400);
        rejected(owner.id(), "", "", "", 0, 0, 400);
        rejected(owner.id(), "", "", "", 0, 101, 400);
        rejected(owner.id(), "", "x".repeat(101), "", 0, 20, 400);
        rejected(owner.id(), "", "\0", "", 0, 20, 400);
        for (String type : List.of("TRANSFER", "deposit", "DEPOSIT,WITHDRAW", "' OR 1=1 --")) rejected(owner.id(), "", "", type, 0, 20, 400);
    }

    /** Read real postings and both linked transfer legs through authenticated history HTTP. */
    @Test void httpReadbackIncludesBothTransferLegsAndScopedFilters() throws Exception {
        var owner = user();
        var source = accounts.create(owner, new CreateAccountRequest("Source"));
        var destination = accounts.create(owner, new CreateAccountRequest("Destination"));
        var deposit = posting.post(owner.id(), UUID.randomUUID().toString(), new PostingRequest(source.id(), "DEPOSIT", "5", ref()));
        var sent = transfers.transfer(owner.id(), UUID.randomUUID().toString(), new TransferRequest(source.id(), destination.id(), "1.25", ref()));
        String token = bearer(owner);
        var body = mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("q", sent.reference()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(2)).andReturn();
        var result = json.readTree(body.getResponse().getContentAsString());
        assertThat(result.get("items")).isEqualTo(json.readTree(json.writeValueAsString(List.of(sent.transactions().get(1), sent.transactions().get(0)))));
        for (var leg : sent.transactions()) {
            mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("accountId", leg.accountId()).param("type", leg.type()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(1))
                    .andExpect(jsonPath("$.items[0].reference").value(sent.reference()))
                    .andExpect(jsonPath("$.items[0].balanceAfterCents").value(leg.balanceAfterCents()));
        }
        mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("q", deposit.reference()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].amountCents").value(500));
    }

    /** Exercise numeric binding, authentication, nondisclosing 404s and forged ownership hints. */
    @Test void httpSecurityInvalidFiltersAndPagingReturnExplicitStatuses() throws Exception {
        var owner = user(); var other = user();
        var account = accounts.create(owner, new CreateAccountRequest("HTTP history"));
        var foreign = accounts.create(other, new CreateAccountRequest("Foreign HTTP"));
        var posted = posting.post(owner.id(), UUID.randomUUID().toString(), new PostingRequest(account.id(), "DEPOSIT", "1", ref()));
        posting.post(other.id(), UUID.randomUUID().toString(), new PostingRequest(foreign.id(), "DEPOSIT", "1", ref()));
        String token = bearer(owner);
        for (String authorization : List.of("", "Bearer forged")) mvc.perform(get("/api/v1/transactions").header("Authorization", authorization)).andExpect(status().isUnauthorized());
        String denied = mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("accountId", foreign.id()))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        String missing = mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("accountId", "missing"))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        assertThat(denied).isEqualTo(missing).doesNotContain(foreign.id(), "SQL");
        for (var invalid : List.of(Map.entry("page", "-1"), Map.entry("page", "no"), Map.entry("page", "2147483648"), Map.entry("size", "0"), Map.entry("size", "101"), Map.entry("size", "1.5"), Map.entry("q", "x".repeat(101)), Map.entry("type", "TRANSFER"))) {
            mvc.perform(get("/api/v1/transactions").header("Authorization", token).param(invalid.getKey(), invalid.getValue()))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        }
        mvc.perform(get("/api/v1/transactions").header("Authorization", token).header("X-User-Id", other.id())
                        .param("ownerId", other.id().toString()).param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(posted.transactions().get(0).id()))
                .andExpect(jsonPath("$.totalElements").value(1)).andExpect(jsonPath("$.totalPages").value(1));
        mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("page", "1").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.totalElements").value(1));
        for (String literal : List.of("%", "' OR 1=1 --")) mvc.perform(get("/api/v1/transactions").header("Authorization", token).param("q", literal))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.totalElements").value(0));
    }
}
