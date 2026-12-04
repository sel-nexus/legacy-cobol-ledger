package com.ledger.demo;

import com.ledger.auth.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.transaction.AfterTransaction;
import org.springframework.test.context.transaction.BeforeTransaction;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.*;

/** Prove reset guardrails and preservation of independently registered customers. */
@SpringBootTest(classes = com.ledger.Application.class, properties = "ledger.seed-on-startup=false")
@ActiveProfiles("test")
@Transactional
class DemoResetTest {
    @Autowired DemoSeeder seeder;
    @Autowired RegistrationService users;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager manager;
    private UUID independent;
    private Map<String, List<Map<String, Object>>> original;
    private static final List<String> TABLES = List.of("users", "accounts", "operations", "journal", "sessions", "demo_imports");

    /** Remember existing fixtures before Spring opens the rollback-only test transaction. */
    @BeforeTransaction void rememberFixtures() { original = snapshot(); }

    /** Verify every test restores all pre-existing rows, including import ownership. */
    @AfterTransaction void verifiesFixtureRestoration() { assertThat(snapshot()).isEqualTo(original); }

    /** Populate every reset-sensitive table with both demo and independent customer data. */
    @BeforeEach void prepareFixtures() throws Exception {
        try (var a = new ClassPathResource("seed/accounts.dat").getInputStream();
             var j = new ClassPathResource("seed/transactions.dat").getInputStream()) {
            seeder.seed(new String(a.readAllBytes(), StandardCharsets.UTF_8),
                    new String(j.readAllBytes(), StandardCharsets.UTF_8));
        }
        independent = users.register(new RegistrationRequest("Independent", UUID.randomUUID() + "@example.com", "LedgerDemo!2026")).id();
        jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values ('RESET-CUSTOMER',?,'INDEPENDENT','Independent','Keep me','ACTIVE',700,750)", independent);
        UUID operation = UUID.randomUUID();
        jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,?,'RESET-CUSTOMER-OP','DEPOSIT',true)", operation, independent);
        jdbc.update("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,'RESET-CUSTOMER','DEPOSIT',50,current_date,750)", operation, independent);
        jdbc.update("insert into sessions(id,user_id,token_hash,expires_at) values (?,?,?,now()+interval '1 hour')", UUID.randomUUID(), independent, "a".repeat(64));
        jdbc.update("insert into sessions(id,user_id,token_hash,expires_at) select ?,owner_id,?,now()+interval '1 hour' from accounts where id='A1001'", UUID.randomUUID(), "b".repeat(64));
        jdbc.update("update accounts set balance_cents=123 where id='A1001'");
    }

    /** Construct the real reset with isolated command settings, never changing the shared context. */
    private DemoReset command(boolean enabled, String mode) {
        return new DemoReset(jdbc, seeder, new MockEnvironment()
                .withProperty("ledger.demo-reset-enabled", Boolean.toString(enabled))
                .withProperty("spring.main.web-application-type", mode), manager);
    }

    /** Capture complete durable rows rather than counts that could hide destructive replacements. */
    private Map<String, List<Map<String, Object>>> snapshot() {
        Map<String, List<Map<String, Object>>> rows = new LinkedHashMap<>();
        for (String table : TABLES) rows.put(table, jdbc.queryForList("select * from " + table + " order by " + (table.equals("demo_imports") ? "name" : "id")));
        return rows;
    }

    /** Assert rejection occurs before any user, account, operation, journal or session changes. */
    private void rejectsWithoutChanges(DemoReset reset, String message, String... args) {
        var before = snapshot();
        assertThatThrownBy(() -> reset.run(new DefaultApplicationArguments(args)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining(message);
        assertThat(snapshot()).isEqualTo(before);
    }

    /** Normal startup without the reset option is a durable no-op, even with all guards absent. */
    @Test void noResetOptionLeavesEveryTableUnchanged() throws Exception {
        var before = snapshot();
        command(false, "servlet").run(new DefaultApplicationArguments());
        assertThat(snapshot()).isEqualTo(before);
    }

    /** Confirmation alone is mandatory even when enabled and offline. */
    @Test void rejectsUnconfirmedResetDespiteEnablementAndOfflineMode() {
        rejectsWithoutChanges(command(true, "none"), "explicit confirmation", "--reset-demo");
    }

    /** Enablement alone is mandatory even when explicitly confirmed and offline. */
    @Test void rejectsDisabledResetDespiteConfirmationAndOfflineMode() {
        rejectsWithoutChanges(command(false, "none"), "DEMO_RESET_ENABLED", "--reset-demo", "--confirm-demo-reset");
    }

    /** Offline mode alone is mandatory even when enabled and explicitly confirmed. */
    @Test void rejectsOnlineResetDespiteEnablementAndConfirmation() {
        rejectsWithoutChanges(command(true, "servlet"), "offline mode", "--reset-demo", "--confirm-demo-reset");
    }

    /** Never infer demo owners when the completed-import marker is absent. */
    @Test void rejectsMissingImportMarkerWithoutChangingCustomerData() {
        jdbc.update("delete from demo_imports where name='original-ledger-demo'");
        rejectsWithoutChanges(command(true, "none"), "No completed demo import", "--reset-demo", "--confirm-demo-reset");
    }

    /** A completed marker is insufficient when one original account no longer identifies its owner. */
    @Test void rejectsIncompleteOwnershipWithoutChangingCustomerData() {
        jdbc.update("update accounts set id='RENAMED-A1005' where id='A1005'");
        rejectsWithoutChanges(command(true, "none"), "Incomplete demo ownership", "--reset-demo", "--confirm-demo-reset");
    }

    /** Exercise the confirmed offline command and retain unrelated customers and all their data. */
    @Test void preservesIndependentCustomerAndRestoresOriginalDemo() throws Exception {
        var before = snapshot();
        var oldOwners = jdbc.queryForList("select distinct owner_id from accounts where id in ('A1001','A1002','A1003','A1004','A1005')", UUID.class);
        command(true, "none").run(new DefaultApplicationArguments("--reset-demo", "--confirm-demo-reset"));
        var after = snapshot();
        for (String table : List.of("users", "accounts", "operations", "journal", "sessions")) {
            String ownerColumn = table.equals("users") ? "id" : table.equals("sessions") ? "user_id" : "owner_id";
            assertThat(after.get(table).stream().filter(row -> independent.equals(row.get(ownerColumn))).toList())
                    .isEqualTo(before.get(table).stream().filter(row -> independent.equals(row.get(ownerColumn))).toList());
        }
        for (UUID owner : oldOwners) {
            assertThat(jdbc.queryForObject("select count(*) from users where id=?", Integer.class, owner)).isZero();
            assertThat(jdbc.queryForObject("select count(*) from sessions where user_id=?", Integer.class, owner)).isZero();
        }
        assertThat(jdbc.queryForObject("select balance_cents from accounts where id='A1001'", Long.class)).isEqualTo(100000L);
        assertThat(jdbc.queryForObject("select count(*) from journal where account_id in ('A1001','A1002','A1003','A1004','A1005')", Integer.class)).isEqualTo(8);
        assertThat(jdbc.queryForObject("select count(*) from operations where reference like 'SEED-%'", Integer.class)).isEqualTo(8);
        assertThat(jdbc.queryForObject("select count(distinct owner_id) from accounts where id in ('A1001','A1002','A1003','A1004','A1005')", Integer.class)).isEqualTo(5);
        assertThat(jdbc.queryForObject("select count(*) from demo_imports where name='original-ledger-demo'", Integer.class)).isEqualTo(1);
    }
}
