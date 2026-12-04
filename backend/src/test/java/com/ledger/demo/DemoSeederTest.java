package com.ledger.demo;

import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.transaction.AfterTransaction;
import org.springframework.test.context.transaction.BeforeTransaction;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.*;

/** Prove demo import guardrails preserve complete PostgreSQL rows and restore shared fixtures. */
@SpringBootTest(classes = com.ledger.Application.class, properties = "ledger.seed-on-startup=false")
@ActiveProfiles("test")
@Transactional
class DemoSeederTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired PlatformTransactionManager manager;
    private static final String PASSWORD = "LedgerDemo!2026";
    private static final String IMPORT_NAME = "original-ledger-demo";
    private static final List<String> TABLES = List.of("users", "accounts", "operations", "journal", "sessions", "demo_imports");
    private Map<String, List<Map<String, Object>>> original;
    private UUID independent;
    private String openings;
    private String journal;

    /** Remember all existing rows before the rollback-only test transaction begins. */
    @BeforeTransaction void rememberFixtures() { original = snapshot(); }

    /** Verify rollback restores every pre-existing row after each parameterized case. */
    @AfterTransaction void verifiesFixtureRestoration() { assertThat(snapshot()).isEqualTo(original); }

    /** Isolate each case transactionally and retain non-demo data in all six tables. */
    @BeforeEach void prepareFixtures() throws Exception {
        for (String table : List.of("journal", "operations", "accounts", "sessions", "users", "demo_imports")) {
            jdbc.update("delete from " + table);
        }
        openings = fixture("accounts.dat");
        journal = fixture("transactions.dat");
        independent = UUID.randomUUID();
        jdbc.update("insert into users(id,name,email,password_hash) values (?,? ,?,?)",
                independent, "Independent customer", "independent@example.com", passwords.encode(PASSWORD));
        jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values ('SEEDER-CUSTOMER',?,'INDEPENDENT','Independent customer','Keep my balance','ACTIVE',700,750)", independent);
        UUID operation = UUID.randomUUID();
        jdbc.update("insert into operations(id,owner_id,reference,type,idempotency_key,fingerprint,result) values (?,?,'SEEDER-CUSTOMER-OP','DEPOSIT',?,?,?::jsonb)",
                operation, independent, UUID.randomUUID(), "a".repeat(64), "{\"balanceCents\":750}");
        jdbc.update("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,'SEEDER-CUSTOMER','DEPOSIT',50,'2026-10-31',750)", operation, independent);
        jdbc.update("insert into sessions(id,user_id,token_hash,expires_at) values (?,?,?,now()+interval '1 hour')",
                UUID.randomUUID(), independent, UUID.randomUUID().toString().replace("-", "").repeat(2));
        jdbc.update("insert into demo_imports(name,digest) values ('independent-import',?)", "b".repeat(64));
        for (var rows : snapshot().values()) assertThat(rows).isNotEmpty();
    }

    /** Read the approved packaged records without changing their physical order. */
    private String fixture(String name) throws Exception {
        try (var stream = new ClassPathResource("seed/" + name).getInputStream()) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    /** Configure only this seeder instance, leaving the shared Spring environment untouched. */
    private DemoSeeder command(String password) {
        return new DemoSeeder(jdbc, passwords, new MockEnvironment().withProperty("ledger.demo-password", password), manager);
    }

    /** Capture every column, including hashes, ownership, results, timestamps and import digests. */
    private Map<String, List<Map<String, Object>>> snapshot() {
        Map<String, List<Map<String, Object>>> rows = new LinkedHashMap<>();
        for (String table : TABLES) {
            rows.put(table, jdbc.queryForList("select * from " + table + " order by " + (table.equals("demo_imports") ? "name" : "id")));
        }
        return rows;
    }

    /** Require the intended guardrail's exact exception and unchanged full rows in every table. */
    private void rejectsWithoutChanges(DemoSeeder seeder, String message) {
        var before = snapshot();
        assertThatThrownBy(() -> seeder.seed(openings, journal))
                .isExactlyInstanceOf(IllegalStateException.class).hasMessage(message);
        assertThat(snapshot()).isEqualTo(before);
    }

    /** Import the exact approved ledger while preserving unrelated rows and making replay a no-op. */
    @Test void validFixturesImportExactLedgerAndIdenticalRerunPreservesEveryRow() {
        var unrelated = snapshot();
        DemoSeeder seeder = command(PASSWORD);
        seeder.seed(openings, journal);

        var imported = snapshot();
        assertThat(imported.get("users")).hasSize(6);
        assertThat(imported.get("accounts")).hasSize(7);
        assertThat(imported.get("operations")).hasSize(9);
        assertThat(imported.get("journal")).hasSize(9);
        assertThat(imported.get("sessions")).isEqualTo(unrelated.get("sessions"));
        assertThat(imported.get("demo_imports")).hasSize(2);
        for (String table : TABLES) {
            assertThat(imported.get(table)).as("unrelated full rows in %s", table)
                    .containsAll(unrelated.get(table));
        }

        var users = jdbc.queryForList("select name,email,password_hash from users where id<>? order by email", independent);
        assertThat(users).hasSize(5).extracting(row -> row.get("name"), row -> row.get("email"))
                .containsExactly(
                        tuple("Asha Rao", "asha@example.com"),
                        tuple("Ben Carter", "ben@example.com"),
                        tuple("Carlos Silva", "carlos@example.com"),
                        tuple("Dina Patel", "dina@example.com"),
                        tuple("Emma Wilson", "emma@example.com"));
        for (var user : users) {
            assertThat(passwords.matches(PASSWORD, (String) user.get("password_hash"))).isTrue();
        }

        var accounts = jdbc.queryForList("select a.id,u.email,a.customer_id,a.customer_name,a.label,a.status,a.opening_cents,a.balance_cents from accounts a join users u on u.id=a.owner_id where a.owner_id<>? order by a.id", independent);
        assertThat(accounts).hasSize(6)
                .extracting(row -> row.get("id"), row -> row.get("email"), row -> row.get("customer_id"),
                        row -> row.get("customer_name"), row -> row.get("label"), row -> row.get("status"),
                        row -> row.get("opening_cents"), row -> row.get("balance_cents"))
                .containsExactly(
                        tuple("A1001", "asha@example.com", "C1001", "Asha Rao", "Original account", "ACTIVE", 100000L, 100000L),
                        tuple("A1002", "ben@example.com", "C1002", "Ben Carter", "Original account", "ACTIVE", 250000L, 275000L),
                        tuple("A1003", "carlos@example.com", "C1003", "Carlos Silva", "Original account", "ACTIVE", 75000L, 80000L),
                        tuple("A1004", "dina@example.com", "C1004", "Dina Patel", "Original account", "FROZEN", 500000L, 500000L),
                        tuple("A1005", "emma@example.com", "C1005", "Emma Wilson", "Original account", "ACTIVE", 0L, 0L),
                        tuple("ASHA-SAVINGS", "asha@example.com", "C1001", "Asha Rao", "Separate demo savings", "ACTIVE", 0L, 0L));

        var operations = jdbc.queryForList("select o.reference,u.email,o.type,o.is_seed from operations o join users u on u.id=o.owner_id where o.owner_id<>? order by o.reference", independent);
        assertThat(operations).hasSize(8)
                .extracting(row -> row.get("reference"), row -> row.get("email"), row -> row.get("type"), row -> row.get("is_seed"))
                .containsExactly(
                        tuple("SEED-001", "asha@example.com", "DEPOSIT", true),
                        tuple("SEED-002", "asha@example.com", "WITHDRAW", true),
                        tuple("SEED-003", "ben@example.com", "DEPOSIT", true),
                        tuple("SEED-004", "ben@example.com", "WITHDRAW", true),
                        tuple("SEED-005", "carlos@example.com", "DEPOSIT", true),
                        tuple("SEED-006", "carlos@example.com", "WITHDRAW", true),
                        tuple("SEED-007", "dina@example.com", "DEPOSIT", true),
                        tuple("SEED-008", "dina@example.com", "WITHDRAW", true));

        var history = jdbc.queryForList("select o.reference,j.account_id,j.type,j.amount_cents,j.date::text as date,j.balance_after_cents from journal j join operations o on o.id=j.operation_id and o.owner_id=j.owner_id join accounts a on a.id=j.account_id and a.owner_id=j.owner_id where j.owner_id<>? order by o.reference", independent);
        assertThat(history).hasSize(8)
                .extracting(row -> row.get("reference"), row -> row.get("account_id"), row -> row.get("type"),
                        row -> row.get("amount_cents"), row -> row.get("date"), row -> row.get("balance_after_cents"))
                .containsExactly(
                        tuple("SEED-001", "A1001", "DEPOSIT", 20000L, "2026-11-01", 120000L),
                        tuple("SEED-002", "A1001", "WITHDRAW", 20000L, "2026-11-02", 100000L),
                        tuple("SEED-003", "A1002", "DEPOSIT", 50000L, "2026-11-01", 300000L),
                        tuple("SEED-004", "A1002", "WITHDRAW", 25000L, "2026-11-03", 275000L),
                        tuple("SEED-005", "A1003", "DEPOSIT", 10000L, "2026-11-02", 85000L),
                        tuple("SEED-006", "A1003", "WITHDRAW", 5000L, "2026-11-04", 80000L),
                        tuple("SEED-007", "A1004", "DEPOSIT", 10000L, "2026-11-01", 510000L),
                        tuple("SEED-008", "A1004", "WITHDRAW", 10000L, "2026-11-02", 500000L));
        assertThat(jdbc.queryForObject("select digest from demo_imports where name=?", String.class, IMPORT_NAME))
                .isEqualTo("54a61b06eecb8e9c76f79e539c8ad2f8f447e5ede2999bddf0404cb5c15089f1");

        seeder.seed(openings, journal);
        assertThat(snapshot()).isEqualTo(imported);
    }

    /** Reject blank, short, overlength and character-valid but UTF-8-overflowing configuration. */
    @ParameterizedTest
    @ValueSource(strings = {"blank", "short", "overlength", "utf8overflow"})
    void invalidConfiguredDemoPasswordsPreserveEveryRow(String kind) {
        String password = switch (kind) {
            case "blank" -> " ".repeat(12);
            case "short" -> "x".repeat(11);
            case "overlength" -> "x".repeat(73);
            case "utf8overflow" -> "é".repeat(37);
            default -> throw new IllegalArgumentException(kind);
        };
        if (kind.equals("utf8overflow")) {
            assertThat(password.length()).isBetween(12, 72);
            assertThat(password.getBytes(StandardCharsets.UTF_8).length).isGreaterThan(72);
        }
        rejectsWithoutChanges(command(password), "Demo password must contain 12–72 characters and at most 72 UTF-8 bytes.");
    }

    /** Refuse a changed stored digest without resetting imported or independent live state. */
    @Test void changedStoredImportDigestPreservesEveryRow() {
        DemoSeeder seeder = command(PASSWORD);
        seeder.seed(openings, journal);
        String digest = jdbc.queryForObject("select digest from demo_imports where name=?", String.class, IMPORT_NAME);
        String changed = (digest.charAt(0) == '0' ? "1" : "0") + digest.substring(1);
        jdbc.update("update demo_imports set digest=? where name=?", changed, IMPORT_NAME);
        jdbc.update("update accounts set balance_cents=123456 where id='A1001'");
        jdbc.update("insert into sessions(id,user_id,token_hash,expires_at) select ?,owner_id,?,now()+interval '1 hour' from accounts where id='A1001'",
                UUID.randomUUID(), "c".repeat(64));
        rejectsWithoutChanges(seeder, "Demo import digest changed; no data was reset.");
    }

    /** Establish that identity or import guards cannot mask account and reference conflicts. */
    private void assertUnmarkedWithoutDemoIdentities() {
        assertThat(jdbc.queryForObject("select count(*) from demo_imports where name=?", Integer.class, IMPORT_NAME)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from users where email in ('asha@example.com','ben@example.com','carlos@example.com','dina@example.com','emma@example.com')", Integer.class)).isZero();
    }

    /** Refuse every reserved account identifier owned by an independent non-demo customer. */
    @ParameterizedTest
    @ValueSource(strings = {"A1001", "A1002", "A1003", "A1004", "A1005", "ASHA-SAVINGS"})
    void unmarkedAccountConflictPreservesEveryRow(String accountId) {
        jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values (?,?,'INDEPENDENT','Independent customer','Do not adopt','FROZEN',321,654)", accountId, independent);
        assertUnmarkedWithoutDemoIdentities();
        rejectsWithoutChanges(command(PASSWORD), "Demo account conflicts with existing data.");
    }

    /** Refuse every reserved reference without an earlier demo identity or account conflict. */
    @ParameterizedTest
    @ValueSource(strings = {"SEED-001", "SEED-002", "SEED-003", "SEED-004", "SEED-005", "SEED-006", "SEED-007", "SEED-008"})
    void unmarkedReferenceConflictPreservesEveryRow(String reference) {
        jdbc.update("update operations set reference=? where reference='SEEDER-CUSTOMER-OP'", reference);
        assertUnmarkedWithoutDemoIdentities();
        assertThat(jdbc.queryForObject("select count(*) from accounts where id in ('A1001','A1002','A1003','A1004','A1005','ASHA-SAVINGS')", Integer.class)).isZero();
        rejectsWithoutChanges(command(PASSWORD), "Demo reference conflicts with existing data.");
    }
}
