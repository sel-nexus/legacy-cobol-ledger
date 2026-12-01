package com.ledger.accounts;

import com.ledger.demo.SeedService;
import com.ledger.identity.*;
import java.nio.file.*;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise overview and atomic fixture imports on isolated real PostgreSQL schemas. */
@SpringBootTest
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class AccountOverviewTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired SeedService seed;
    @Autowired IdentityService identity;
    @Autowired UserRepository users;
    @Autowired AccountService accounts;
    @TempDir Path temporary;

    /** Isolate financial tests and disable automatic fixtures so failures can prove zero partial writes. */
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        String schema = "overview_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_overview_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
        registry.add("ledger.demo-email", () -> "demo@ledger.example");
        registry.add("ledger.demo-password", () -> "LedgerDemo!2026");
    }
    /** Locate the untouched fixtures whether Maven is invoked from root or backend. */
    private Path original() { return Files.isDirectory(Path.of("../seed")) ? Path.of("../seed") : Path.of("seed"); }
    /** Authenticate the actual imported demo identity. */
    private String token(String email) { return identity.login(new LoginRequest(email, "LedgerDemo!2026")).token(); }
    /** Return the actual imported owner. */
    private UUID owner() { return users.findByEmail("demo@ledger.example").orElseThrow().id(); }
    /** Copy fixtures into task-owned temporary input for malformed-import cases. */
    private void fixture(String accountsText, String transactionsText) throws Exception {
        Files.writeString(temporary.resolve("accounts.dat"), accountsText);
        Files.writeString(temporary.resolve("transactions.dat"), transactionsText);
    }

    /** Verify exact replay totals and every original date, amount, reference and physical position. */
    @Test void importsOriginalBalancesAndHistoryWithoutChanges() throws Exception {
        seed.importFrom(original());
        assertThat(accounts.list(owner(), "", "")).extracting(Account::balance)
            .containsExactly("1000.00", "2750.00", "800.00", "5000.00", "0.00");
        assertThat(jdbc.queryForObject("SELECT sum(balance) FROM accounts WHERE owner_id = ?", BigDecimal.class, owner()))
            .isEqualByComparingTo("9550.00");
        var history = jdbc.query("SELECT reference, account_id, type, amount, date FROM transactions ORDER BY journal_order",
            (row, index) -> row.getString("reference") + "|" + row.getString("account_id") + "|" + row.getString("type")
                + "|" + row.getBigDecimal("amount").movePointRight(2).longValueExact() + "|" + row.getDate("date"));
        assertThat(history).containsExactlyElementsOf(Files.readAllLines(original().resolve("transactions.dat")));
        assertThat(accounts.get(owner(), "A1004").customerName()).isEqualTo("Dina Patel");
        assertThat(accounts.get(owner(), "A1004").customerId()).isEqualTo("C1004");
    }
    /** Exercise the HTTP wrapper, decimal-string DTO, cache boundary and safe fields. */
    @Test void listAndDetailReturnSafeOwnedDtos() throws Exception {
        seed.importFrom(original());
        String token = token("demo@ledger.example");
        mvc.perform(get("/api/v1/accounts").header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(5))
            .andExpect(jsonPath("$.items[1].balance").value("2750.00"))
            .andExpect(jsonPath("$.items[0].ownerId").doesNotExist())
            .andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(get("/api/v1/accounts/A1001").header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.balance").value("1000.00"));
    }
    /** Scope both listing and direct lookups to the second independent identity. */
    @Test void foreignAndMissingAccountsAreIndistinguishable() throws Exception {
        seed.importFrom(original());
        String token = token("other@ledger.example");
        mvc.perform(get("/api/v1/accounts").header("Authorization", "Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].id").value("DEMO-OTHER"));
        for (String id : List.of("A1001", "absent")) {
            mvc.perform(get("/api/v1/accounts/" + id).header("Authorization", "Bearer " + token))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.message").value("Account not found"));
        }
    }
    /** Verify literal case-insensitive search, status intersections, and invalid filters. */
    @Test void searchesStatusAndLiteralWildcards() throws Exception {
        seed.importFrom(original());
        assertThat(accounts.list(owner(), "  bEN  ", "ACTIVE")).extracting(Account::id).containsExactly("A1002");
        assertThat(accounts.list(owner(), "C1004", "FROZEN")).extracting(Account::id).containsExactly("A1004");
        assertThat(accounts.list(owner(), "%", "")).isEmpty();
        assertThat(accounts.list(owner(), "Dina", "ACTIVE")).isEmpty();
        String token = token("demo@ledger.example");
        mvc.perform(get("/api/v1/accounts").param("status", "INVALID").header("Authorization", "Bearer " + token))
            .andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/accounts").param("query", "x".repeat(101)).header("Authorization", "Bearer " + token))
            .andExpect(status().isBadRequest());
    }
    /** Verify anonymous reads fail closed and authenticated creation requires a name. */
    @Test void anonymousAndInvalidAccountCreation() throws Exception {
        mvc.perform(get("/api/v1/accounts")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/accounts/A1001")).andExpect(status().isUnauthorized());
        assertThatThrownBy(() -> accounts.list(null, "", "")).isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        seed.importFrom(original());
        mvc.perform(post("/api/v1/accounts").header("Authorization", "Bearer " + token("demo@ledger.example")))
            .andExpect(status().isBadRequest());
    }
    /** Rerun startup import after a live balance change without duplicates or silent restoration. */
    @Test void rerunPreservesChangedBalancesAndNoDuplicates() {
        seed.importFrom(original());
        jdbc.update("UPDATE accounts SET balance = 1234.56 WHERE id = 'A1001'");
        seed.importFrom(original());
        assertThat(accounts.get(owner(), "A1001").balance()).isEqualTo("1234.56");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isEqualTo(6L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isEqualTo(8L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(2L);
    }
    /** Reject malformed accounts and journal semantics before inserting even demo identities. */
    @ParameterizedTest
    @ValueSource(strings = {"bad-id", "status", "opening", "duplicate-account", "date", "duplicate-reference", "unknown-account", "zero", "overdraft", "overflow", "unterminated", "reference"})
    void malformedImportHasNoPartialWrites(String scenario) throws Exception {
        String a = "A1001|C1001|Asha Rao|ACTIVE|100\n";
        String t = "REF-1|A1001|DEPOSIT|100|2026-11-01\n";
        switch (scenario) {
            case "bad-id" -> a = a.replace("A1001", "INVALID");
            case "status" -> a = a.replace("ACTIVE", "CLOSED");
            case "opening" -> a = a.replace("|100\n", "|-1\n");
            case "duplicate-account" -> a += a;
            case "date" -> t = t.replace("2026-11-01", "2026-02-30");
            case "duplicate-reference" -> t += t;
            case "unknown-account" -> t = t.replace("A1001", "A9999");
            case "zero" -> t = t.replace("|100|", "|0|");
            case "overdraft" -> t = t.replace("DEPOSIT|100", "WITHDRAW|101");
            case "overflow" -> t = t.replace("|100|", "|999999999999|");
            case "unterminated" -> t = t.trim();
            case "reference" -> t = t.replace("REF-1", "bad reference");
        }
        fixture(a, t);
        assertThatThrownBy(() -> seed.importFrom(temporary)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isZero();
    }
    /** Accept exact fixture record maxima and reject maximum plus one before any persistence. */
    @ParameterizedTest @ValueSource(strings = {"accounts-max", "accounts-over", "journal-max", "journal-over"})
    void fixtureRecordCountBoundariesAreAtomic(String scenario) throws Exception {
        boolean accountBoundary = scenario.startsWith("accounts");
        boolean over = scenario.endsWith("over");
        int accountCount = accountBoundary ? (over ? 101 : 100) : 1;
        int journalCount = accountBoundary ? 0 : (over ? 10001 : 10000);
        StringBuilder a = new StringBuilder();
        StringBuilder t = new StringBuilder();
        for (int i = 0; i < accountCount; i++) {
            a.append(String.format(Locale.ROOT, "A%04d|C%04d|Customer %d|ACTIVE|0\n", i, i, i));
        }
        for (int i = 0; i < journalCount; i++) {
            t.append("REF-").append(i).append("|A0000|DEPOSIT|1|2026-11-01\n");
        }
        fixture(a.toString(), t.toString());
        if (over) {
            assertThatThrownBy(() -> seed.importFrom(temporary)).isInstanceOf(IllegalStateException.class)
                .hasMessage("Seed fixture validation failed; no data was imported");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM ledger_seed_imports", Long.class)).isZero();
        } else {
            seed.importFrom(temporary);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(2L);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isEqualTo((long) accountCount + 1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isEqualTo((long) journalCount);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM ledger_seed_imports", Long.class)).isEqualTo(1L);
            assertThat(accounts.get(owner(), "A0000").balance()).isEqualTo(accountBoundary ? "0.00" : "100.00");
        }
    }

    /** Reject too few/many fields and oversized opening cents even after preceding valid rows. */
    @ParameterizedTest @ValueSource(strings = {"account-few", "account-extra", "journal-few", "journal-extra", "opening-overflow"})
    void malformedFieldCountsAndOpeningOverflowHaveNoPartialWrites(String scenario) throws Exception {
        String a = "A1001|C1001|Asha Rao|ACTIVE|0\n";
        String t = "REF-1|A1001|DEPOSIT|1|2026-11-01\n";
        switch (scenario) {
            case "account-few" -> a += "A1002|C1002|Ben|ACTIVE\n";
            case "account-extra" -> a += "A1002|C1002|Ben|ACTIVE|0|extra\n";
            case "journal-few" -> t += "REF-2|A1001|DEPOSIT|1\n";
            case "journal-extra" -> t += "REF-2|A1001|DEPOSIT|1|2026-11-01|extra\n";
            case "opening-overflow" -> a += "A1002|C1002|Ben|ACTIVE|1000000000000\n";
        }
        fixture(a, t);
        assertThatThrownBy(() -> seed.importFrom(temporary)).isInstanceOf(IllegalStateException.class)
            .hasMessage("Seed fixture validation failed; no data was imported");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM ledger_seed_imports", Long.class)).isZero();
    }

    /** Persist the exact maximum opening cents without truncation or journal writes. */
    @Test void maximumOpeningCentsRoundTripsExactly() throws Exception {
        fixture("A1001|C1001|Asha Rao|ACTIVE|999999999999\n", "");
        seed.importFrom(temporary);
        assertThat(accounts.get(owner(), "A1001").balance()).isEqualTo("9999999999.99");
        assertThat(jdbc.queryForObject("SELECT opening_balance FROM accounts WHERE id = ?", BigDecimal.class, "A1001"))
            .isEqualByComparingTo("9999999999.99");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isZero();
    }

    /** Preserve physical order even when dates are reversed and the account is currently frozen. */
    @Test void replayUsesPhysicalOrderNotDates() throws Exception {
        fixture("A1001|C1001|Asha Rao|FROZEN|0\n", "FIRST|A1001|DEPOSIT|100|2026-11-03\nSECOND|A1001|WITHDRAW|100|2026-11-01\n");
        seed.importFrom(temporary);
        assertThat(accounts.get(owner(), "A1001").balance()).isEqualTo("0.00");
        assertThat(jdbc.queryForList("SELECT reference FROM transactions ORDER BY journal_order", String.class)).containsExactly("FIRST", "SECOND");
    }
    /** Roll back identities and accounts if a global reference conflict occurs during persistence. */
    @Test void persistenceConflictRollsBackImport() throws Exception {
        seed.importFrom(original());
        jdbc.update("DELETE FROM ledger_seed_imports");
        jdbc.update("DELETE FROM accounts WHERE id = 'DEMO-OTHER'");
        fixture("A9999|C9999|New Customer|ACTIVE|0\n", "SEED-001|A9999|DEPOSIT|100|2026-11-01\n");
        assertThatThrownBy(() -> seed.importFrom(temporary)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts WHERE id = 'A9999'", Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isEqualTo(8L);
    }
    /** Reject modified fixture reruns without resetting existing balances or history. */
    @Test void changedDigestFailsClosed() throws Exception {
        seed.importFrom(original());
        fixture(Files.readString(original().resolve("accounts.dat")).replace("100000", "100001"),
            Files.readString(original().resolve("transactions.dat")));
        assertThatThrownBy(() -> seed.importFrom(temporary)).isInstanceOf(IllegalStateException.class);
        assertThat(accounts.get(owner(), "A1001").balance()).isEqualTo("1000.00");
    }
    /** Enforce exact decimal limits, status, foreign ownership and global reference uniqueness in PostgreSQL. */
    @Test void schemaRejectsInvalidFinancialState() {
        seed.importFrom(original());
        for (String value : List.of("-0.01", "10000000000.00", "0.001")) {
            assertThatThrownBy(() -> jdbc.update("UPDATE accounts SET balance = " + value + " WHERE id = 'A1001'"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        assertThatThrownBy(() -> jdbc.update("UPDATE accounts SET status = 'CLOSED' WHERE id = 'A1001'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        UUID other = users.findByEmail("other@ledger.example").orElseThrow().id();
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET owner_id = ? WHERE reference = 'SEED-001'", other))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET reference = 'SEED-001' WHERE reference = 'SEED-002'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET amount = 0 WHERE reference = 'SEED-001'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET request_key = 'partial' WHERE reference = 'SEED-001'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
}
