package com.ledger.demo;

import com.ledger.identity.PasswordHasher;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.math.BigDecimal;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.*;
import static org.assertj.core.api.Assertions.*;

/** Real PostgreSQL reset safety and reconciliation; never substitute a mock database. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class DemoResetTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired SeedService seed;
    @Autowired PasswordHasher passwords;
    @TempDir Path temporary;

    /** Keep each destructive test in its own migrated schema with automatic startup import disabled. */
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        String schema = "reset_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_demo_reset_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
        registry.add("ledger.demo-email", () -> "demo@ledger.example");
        registry.add("ledger.demo-password", () -> "LedgerDemo!2026");
    }
    private Path original() { return Files.isDirectory(Path.of("../seed")) ? Path.of("../seed") : Path.of("seed"); }
    private DemoReset reset(Path path, boolean enabled) { return new DemoReset(seed, path.toString(), enabled); }
    private UUID owner(String email) { return jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID.class, email); }
    private BigDecimal balance(String id) { return jdbc.queryForObject("SELECT balance FROM accounts WHERE id = ?", BigDecimal.class, id); }
    private String digest() { return jdbc.queryForObject("SELECT digest FROM ledger_seed_imports WHERE source = 'legacy-v1'", String.class); }
    private UUID unrelated() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO users(id,name,email,password_hash) VALUES (?, 'Unrelated', 'unrelated@example.com', ?)", id, passwords.hash("UnrelatedPass!2026"));
        jdbc.update("INSERT INTO accounts(id,owner_id,name,customer_id,customer_name,status,opening_balance,balance) VALUES ('PRIVATE', ?, 'Private', 'PRIVATE', 'Unrelated', 'ACTIVE', 77.00, 77.00)", id);
        jdbc.update("INSERT INTO transactions(id,owner_id,account_id,reference,type,amount,date) VALUES (?, ?, 'PRIVATE', 'PRIVATE-REF', 'DEPOSIT', 1.00, '2026-01-01')", UUID.randomUUID(), id);
        jdbc.update("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?, ?, now() + interval '1 hour')", "c".repeat(64), id);
        return id;
    }
    /** Parsing rejects missing, reordered, duplicate and arbitrary property arguments without starting Spring. */
    @Test void cliParsingAndDeniedExitStatus() {
        assertThat(DemoReset.confirmed(new String[] {"--yes"})).isTrue();
        assertThat(DemoReset.confirmed(null)).isFalse();
        for (String[] args : List.of(new String[0], new String[] {"reset"}, new String[] {"--yes", "--yes"},
            new String[] {"--yes", "--ledger.demo-reset-enabled=true"}, new String[] {"--YES"})) {
            var bytes = new ByteArrayOutputStream();
            assertThat(DemoReset.confirmed(args)).isFalse();
            assertThat(DemoReset.execute(args, new PrintStream(bytes))).isEqualTo(2);
            assertThat(bytes.toString()).contains("Usage:");
        }
    }
    /** Both safety gates must allow the reset; rejected attempts retain exact live state and sessions. */
    @Test void confirmationAndEnvironmentDenialDoNotMutate() {
        seed.importFrom(original());
        jdbc.update("UPDATE accounts SET balance = 1234.56 WHERE id = 'A1001'");
        String before = digest();
        for (boolean enabled : List.of(false, true)) {
            assertThatThrownBy(() -> reset(original(), enabled).reset(false)).isInstanceOf(IllegalStateException.class);
        }
        assertThatThrownBy(() -> reset(original(), false).reset(true)).isInstanceOf(IllegalStateException.class);
        assertThat(balance("A1001")).isEqualByComparingTo("1234.56");
        assertThat(digest()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isEqualTo(8L);
    }
    /** Restore all five exact balances/eight original rows while retaining user identities and unrelated records. */
    @Test void restoresReconciledSeedAndRevokesOnlyDemoSessions() throws Exception {
        seed.importFrom(original());
        UUID demo = owner("demo@ledger.example");
        UUID other = owner("other@ledger.example");
        UUID privateUser = unrelated();
        String before = digest();
        jdbc.update("UPDATE accounts SET balance = 1234.56 WHERE id = 'A1001'");
        jdbc.update("UPDATE accounts SET balance = 9.00 WHERE id = 'DEMO-OTHER'");
        jdbc.update("INSERT INTO accounts(id,owner_id,name,customer_id,customer_name,status,opening_balance,balance) VALUES ('EXTRA', ?, 'Extra', 'EXTRA', 'Demo', 'ACTIVE', 0, 0)", demo);
        jdbc.update("INSERT INTO transactions(id,owner_id,account_id,reference,type,amount,date) VALUES (?, ?, 'A1001', 'LIVE-DEMO', 'DEPOSIT', 1.00, '2026-01-01')", UUID.randomUUID(), demo);
        jdbc.update("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?, ?, now() + interval '1 hour'), (?, ?, now() + interval '1 hour')", "a".repeat(64), demo, "b".repeat(64), other);
        reset(original(), true).reset(true);
        assertThat(owner("demo@ledger.example")).isEqualTo(demo);
        assertThat(owner("other@ledger.example")).isEqualTo(other);
        assertThat(jdbc.queryForList("SELECT balance FROM accounts WHERE owner_id = ? ORDER BY id", BigDecimal.class, demo))
            .usingComparatorForType(BigDecimal::compareTo, BigDecimal.class)
            .containsExactly(new BigDecimal("1000.00"), new BigDecimal("2750.00"), new BigDecimal("800.00"), new BigDecimal("5000.00"), new BigDecimal("0.00"));
        assertThat(balance("DEMO-OTHER")).isEqualByComparingTo("0.00");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM accounts WHERE id = 'EXTRA'", Long.class)).isZero();
        var history = jdbc.query("SELECT reference,account_id,type,amount,date FROM transactions WHERE owner_id = ? ORDER BY journal_order",
            (row, index) -> row.getString(1) + "|" + row.getString(2) + "|" + row.getString(3) + "|" + row.getBigDecimal(4).movePointRight(2).longValueExact() + "|" + row.getDate(5), demo);
        assertThat(history).containsExactlyElementsOf(Files.readAllLines(original().resolve("transactions.dat")));
        assertThat(jdbc.queryForObject("SELECT sum(balance) FROM accounts WHERE owner_id = ?", BigDecimal.class, demo)).isEqualByComparingTo("9550.00");
        assertThat(balance("PRIVATE")).isEqualByComparingTo("77.00");
        assertThat(jdbc.queryForObject("SELECT owner_id FROM transactions WHERE reference = 'PRIVATE-REF'", UUID.class)).isEqualTo(privateUser);
        assertThat(jdbc.queryForList("SELECT user_id FROM sessions", UUID.class)).containsExactly(privateUser);
        assertThat(digest()).isEqualTo(before);
        seed.importFrom(original());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isEqualTo(9L);
    }
    /** Validate missing, malformed or changed input before removing any live balance or digest. */
    @ParameterizedTest
    @ValueSource(strings = {"missing", "malformed", "changed"})
    void invalidInputCannotDestroyExistingState(String scenario) throws Exception {
        seed.importFrom(original());
        jdbc.update("UPDATE accounts SET balance = 1234.56 WHERE id = 'A1001'");
        String before = digest();
        if (!scenario.equals("missing")) {
            String accounts = Files.readString(original().resolve("accounts.dat"));
            Files.writeString(temporary.resolve("accounts.dat"), scenario.equals("malformed") ? "invalid\n" : accounts.replace("100000", "100001"));
            Files.copy(original().resolve("transactions.dat"), temporary.resolve("transactions.dat"));
        }
        assertThatThrownBy(() -> reset(temporary, true).reset(true)).isInstanceOf(IllegalStateException.class);
        assertThat(balance("A1001")).isEqualByComparingTo("1234.56");
        assertThat(digest()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions", Long.class)).isEqualTo(8L);
    }
    /** A seed marker is required; reset is not a way to claim an existing registered customer. */
    @Test void refusesResetBeforeCompletedImport() {
        unrelated();
        assertThatThrownBy(() -> reset(original(), true).reset(true)).isInstanceOf(IllegalStateException.class);
        assertThat(balance("PRIVATE")).isEqualByComparingTo("77.00");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users", Long.class)).isEqualTo(1L);
    }
    /** Global fixture identifiers/references owned by somebody else are never deleted. */
    @ParameterizedTest
    @ValueSource(strings = {"account", "reference", "credentials"})
    void foreignCollisionFailsClosed(String scenario) {
        seed.importFrom(original());
        UUID privateUser = unrelated();
        String before = digest();
        if (scenario.equals("account")) {
            jdbc.update("DELETE FROM transactions WHERE account_id = 'A1001'");
            jdbc.update("UPDATE accounts SET owner_id = ? WHERE id = 'A1001'", privateUser);
        } else if (scenario.equals("reference")) {
            jdbc.update("UPDATE transactions SET reference = 'REPLACED' WHERE reference = 'SEED-001'");
            jdbc.update("UPDATE transactions SET reference = 'SEED-001' WHERE reference = 'PRIVATE-REF'");
        } else {
            jdbc.update("UPDATE users SET password_hash = ? WHERE email = 'demo@ledger.example'", passwords.hash("ChangedPassword!2026"));
        }
        var accountsBefore = jdbc.queryForList("SELECT * FROM accounts ORDER BY id");
        var historyBefore = jdbc.queryForList("SELECT * FROM transactions ORDER BY journal_order");
        assertThatThrownBy(() -> reset(original(), true).reset(true)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForList("SELECT * FROM accounts ORDER BY id")).isEqualTo(accountsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM transactions ORDER BY journal_order")).isEqualTo(historyBefore);
        assertThat(digest()).isEqualTo(before);
    }
    /** A database failure after deletion restores live accounts, history, sessions and marker atomically. */
    @Test void failedReimportRollsBackDestructiveChanges() {
        seed.importFrom(original());
        UUID demo = owner("demo@ledger.example");
        jdbc.update("UPDATE accounts SET balance = 1234.56 WHERE id = 'A1001'");
        jdbc.update("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?, ?, now() + interval '1 hour')", "a".repeat(64), demo);
        var accountsBefore = jdbc.queryForList("SELECT * FROM accounts ORDER BY id");
        var historyBefore = jdbc.queryForList("SELECT * FROM transactions ORDER BY journal_order");
        String before = digest();
        jdbc.execute("CREATE FUNCTION deny_demo_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test replay failure'; END $$");
        jdbc.execute("CREATE TRIGGER deny_demo_insert BEFORE INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION deny_demo_insert()");
        assertThatThrownBy(() -> reset(original(), true).reset(true)).isInstanceOf(RuntimeException.class);
        assertThat(jdbc.queryForList("SELECT * FROM accounts ORDER BY id")).isEqualTo(accountsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM transactions ORDER BY journal_order")).isEqualTo(historyBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sessions WHERE user_id = ?", Long.class, demo)).isEqualTo(1L);
        assertThat(digest()).isEqualTo(before);
    }
}
