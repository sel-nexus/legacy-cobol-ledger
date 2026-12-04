package com.ledger.accounts;

import com.ledger.auth.*;
import com.ledger.common.ApiException;
import com.ledger.demo.DemoSeeder;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise actual PostgreSQL replay, owner-scoped services and the bearer HTTP boundary. */
@SpringBootTest(properties = {"ledger.seed-on-startup=false", "ledger.demo-password=LedgerDemo!2026"})
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AccountOverviewTest {
    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    @Autowired AccountService accounts;
    @Autowired AccountRepository repository;
    @Autowired DemoSeeder seeder;
    @Autowired AuthService auth;
    @Autowired RegistrationService registration;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired PlatformTransactionManager manager;
    private static final String PASSWORD = "LedgerDemo!2026";

    /** Read the same packaged fixture that standalone deployment imports. */
    private String fixture(String name) throws Exception {
        try (var stream = new ClassPathResource("seed/" + name).getInputStream()) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
    /** Import idempotently without deleting registered users or unrelated test data. */
    private void seeded() throws Exception { seeder.seed(fixture("accounts.dat"), fixture("transactions.dat")); }
    /** Resolve ownership through real credentials rather than fabricated principal headers. */
    private AuthService.LoginResponse login(String name) { return auth.login(new LoginRequest(name + "@example.com", PASSWORD)); }
    /** Create an independent customer with no accounts. */
    private UserResponse newUser() {
        return registration.register(new RegistrationRequest("New customer", UUID.randomUUID() + "@example.com", PASSWORD));
    }
    /** Prove all original metadata, dates, references, amounts and running balances survive readback. */
    @Test void faithfulReplayPreservesAllFiveOpeningsAndEightPhysicalJournalLegs() throws Exception {
        seeded();
        var rows = jdbc.queryForList("select id,customer_id,customer_name,status,opening_cents,balance_cents from accounts where id in ('A1001','A1002','A1003','A1004','A1005') order by id");
        assertThat(rows).hasSize(5);
        String[] names = {"Asha Rao", "Ben Carter", "Carlos Silva", "Dina Patel", "Emma Wilson"};
        long[] openings = {100000,250000,75000,500000,0};
        long[] balances = {100000,275000,80000,500000,0};
        for (int i = 0; i < 5; i++) {
            assertThat(rows.get(i)).containsEntry("id", "A100" + (i+1)).containsEntry("customer_id", "C100" + (i+1))
                    .containsEntry("customer_name", names[i]).containsEntry("status", i == 3 ? "FROZEN" : "ACTIVE")
                    .containsEntry("opening_cents", openings[i]).containsEntry("balance_cents", balances[i]);
        }
        var journals = jdbc.queryForList("select o.reference,j.account_id,j.type,j.amount_cents,j.date,j.status,j.balance_after_cents from journal j join operations o on o.id=j.operation_id where o.is_seed and j.account_id in ('A1001','A1002','A1003','A1004','A1005') order by j.id");
        assertThat(journals).hasSize(8);
        String[] expected = fixture("transactions.dat").stripTrailing().split("\\R");
        long[] after = {120000,100000,300000,275000,85000,80000,510000,500000};
        for (int i = 0; i < 8; i++) {
            String[] fields = expected[i].split("\\|");
            assertThat(journals.get(i)).containsEntry("reference", fields[0]).containsEntry("account_id", fields[1])
                    .containsEntry("type", fields[2]).containsEntry("amount_cents", Long.parseLong(fields[3]))
                    .containsEntry("date", java.sql.Date.valueOf(fields[4])).containsEntry("status", "COMPLETED")
                    .containsEntry("balance_after_cents", after[i]);
        }
        for (String name : List.of("asha","ben","carlos","dina","emma")) {
            var session = login(name);
            String hash = jdbc.queryForObject("select password_hash from users where id=?", String.class, session.user().id());
            assertThat(hash).startsWith("$2").isNotEqualTo(PASSWORD);
            assertThat(passwords.matches(PASSWORD, hash)).isTrue();
        }
        var asha = accounts.list(login("asha").user().id(), "", "");
        assertThat(asha.items()).extracting(AccountService.AccountResponse::id).containsExactly("A1001", "ASHA-SAVINGS");
        assertThat(asha.totalBalanceCents()).isEqualTo(100000);
        assertThat(asha.items().get(1)).extracting(AccountService.AccountResponse::openingCents, AccountService.AccountResponse::balanceCents)
                .containsExactly(0L,0L);
        assertThat(asha.items().get(1).label()).isEqualTo("Separate demo savings");
        assertThat(accounts.detail(login("dina").user().id(), "A1004").status()).isEqualTo("FROZEN");
    }
    /** Prove replay never duplicates rows, overwrites hashes or resets a changed balance. */
    @Test void repeatedSeedAndDisabledBootPreserveLiveStateAndUnrelatedUsers() throws Exception {
        seeded();
        var unrelated = newUser();
        var before = jdbc.queryForList("select * from operations where is_seed order by reference");
        String hash = jdbc.queryForObject("select password_hash from users where email='asha@example.com'", String.class);
        var tx = new TransactionTemplate(manager);
        tx.executeWithoutResult(status -> {
            jdbc.update("update accounts set balance_cents=123456 where id='A1001'");
            try {
                seeded();
                seeder.run(new DefaultApplicationArguments(new String[0]));
            } catch (Exception failure) { throw new IllegalStateException(failure); }
            assertThat(jdbc.queryForObject("select balance_cents from accounts where id='A1001'", Long.class)).isEqualTo(123456L);
            status.setRollbackOnly();
        });
        seeded();
        assertThat(jdbc.queryForList("select * from operations where is_seed order by reference")).isEqualTo(before);
        assertThat(jdbc.queryForObject("select password_hash from users where email='asha@example.com'", String.class)).isEqualTo(hash);
        assertThat(jdbc.queryForObject("select count(*) from users where id=?", Integer.class, unrelated.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from demo_imports", Integer.class)).isEqualTo(1);
    }
    /** Reject corruption in a late record before any users, accounts or journal rows are inserted. */
    @Test void invalidSeedIsRejectedWithoutAnyWrites() throws Exception {
        String openings = fixture("accounts.dat");
        String journal = fixture("transactions.dat");
        var counts = jdbc.queryForMap("select (select count(*) from users) as users,(select count(*) from accounts) as accounts,(select count(*) from operations) as operations,(select count(*) from journal) as journal");
        for (String invalid : List.of(journal.replace("SEED-008", "SEED-007"), journal.replace("10000|2026-11-02", "0|2026-11-02"),
                journal.replace("2026-11-04", "2026-02-30"), journal.replace("A1004|WITHDRAW", "A9999|WITHDRAW"), journal + "\nBAD")) {
            assertThatThrownBy(() -> seeder.seed(openings, invalid)).isInstanceOf(IllegalStateException.class);
        }
        assertThatThrownBy(() -> seeder.seed(openings.replace("500000", "500001"), journal)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> seeder.seed(null, journal)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForMap("select (select count(*) from users) as users,(select count(*) from accounts) as accounts,(select count(*) from operations) as operations,(select count(*) from journal) as journal")).isEqualTo(counts);
    }
    /** Refuse unmarked existing demo identities instead of guessing or replacing ownership. */
    @Test void unmarkedExistingDemoIdentityIsNeverAdoptedOrOverwritten() throws Exception {
        seeded();
        var before = jdbc.queryForList("select id,password_hash from users where email='asha@example.com'");
        new TransactionTemplate(manager).executeWithoutResult(status -> {
            jdbc.update("delete from demo_imports where name='original-ledger-demo'");
            try {
                assertThatThrownBy(() -> seeder.seed(fixture("accounts.dat"), fixture("transactions.dat")))
                        .isInstanceOf(IllegalStateException.class).hasMessageContaining("Demo identity already exists");
                assertThat(jdbc.queryForList("select id,password_hash from users where email='asha@example.com'")).isEqualTo(before);
            } finally { status.setRollbackOnly(); }
        });
        assertThat(jdbc.queryForObject("select count(*) from demo_imports", Integer.class)).isEqualTo(1);
    }
    /** Verify search is literal, case insensitive and scoped before filtering or totals. */
    @Test void serviceFiltersAndDetailAreOwnedAndMissingOwnersFailClosed() throws Exception {
        seeded();
        UUID owner = login("asha").user().id();
        assertThat(accounts.list(owner, " aShA ", "active").items()).hasSize(2);
        assertThat(accounts.list(owner, "savings", "").items()).hasSize(1);
        assertThat(accounts.list(owner, "A1002", "").items()).isEmpty();
        assertThat(accounts.list(owner, "", "FROZEN").items()).isEmpty();
        assertThat(accounts.list(owner, "%", "").items()).isEmpty();
        assertThat(accounts.list(owner, "nothing", "").totalBalanceCents()).isEqualTo(100000);
        assertThat(accounts.detail(owner, "A1001").balanceCents()).isEqualTo(100000);
        assertThat(repository.findByIdAndOwnerId("A1002", owner)).isEmpty();
        for (String id : List.of("A1002", "missing", "a1001")) {
            assertThatThrownBy(() -> accounts.detail(owner, id)).isInstanceOf(ApiException.class).hasMessage("Account not found.");
        }
        assertThatThrownBy(() -> accounts.detail(owner, null)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> accounts.list(null, "", "")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> accounts.detail(null, "A1001")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> accounts.list(owner, "x".repeat(101), "")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> accounts.list(owner, "", "CLOSED")).isInstanceOf(ApiException.class);
        var empty = accounts.list(newUser().id(), "", "");
        assertThat(empty.items()).isEmpty();
        assertThat(empty.totalBalanceCents()).isZero();
    }
    /** Assert exact response shape and ignore forged ownership headers and query parameters. */
    @Test void httpListDetailAndEmptyOverviewHaveNoOwnershipLeakage() throws Exception {
        seeded();
        var session = login("asha");
        String bearer = "Bearer " + session.token();
        mvc.perform(get("/api/v1/accounts").header("Authorization", bearer).header("X-User-Id", login("ben").user().id()).param("ownerId", login("ben").user().id().toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.totalBalanceCents").value(100000)).andExpect(jsonPath("$.items[0].id").value("A1001"))
                .andExpect(jsonPath("$.items[0].ownerId").doesNotExist()).andExpect(jsonPath("$.items[0].customerId").doesNotExist());
        var detail = mvc.perform(get("/api/v1/accounts/A1001").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.customerName").value("Asha Rao"))
                .andExpect(jsonPath("$.openingCents").value(100000)).andExpect(jsonPath("$.balanceCents").value(100000))
                .andExpect(jsonPath("$.label").value("Original account")).andExpect(jsonPath("$.status").value("ACTIVE")).andReturn();
        assertThat(new com.fasterxml.jackson.databind.ObjectMapper().readTree(detail.getResponse().getContentAsString()).size()).isEqualTo(6);
        mvc.perform(get("/api/v1/accounts").header("Authorization", bearer).param("q", "Ben").param("status", "ACTIVE"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.totalBalanceCents").value(100000));
        String foreign = mvc.perform(get("/api/v1/accounts/A1002").header("Authorization", bearer)).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        String missing = mvc.perform(get("/api/v1/accounts/not-found").header("Authorization", bearer)).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        assertThat(foreign).isEqualTo(missing).doesNotContain("Ben", "owner", "A1002");
        var empty = auth.login(new LoginRequest(newUser().email(), PASSWORD));
        mvc.perform(get("/api/v1/accounts").header("Authorization", "Bearer " + empty.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.totalBalanceCents").value(0));
        for (String path : List.of("/api/v1/accounts", "/api/v1/accounts/A1001")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).header("Authorization", "Bearer forged")).andExpect(status().isUnauthorized());
        }
    }
    /** Reject unsupported status values through the real controller's structured error boundary. */
    @ParameterizedTest @ValueSource(strings = {"CLOSED", "ACTIVE,FROZEN", "%' OR 1=1 --"})
    void invalidFiltersReturn400(String state) throws Exception {
        seeded();
        mvc.perform(get("/api/v1/accounts").header("Authorization", "Bearer " + login("asha").token()).param("status", state))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.fields.status").isString());
    }
    /** Enforce money, status, reference, dedup and composite ownership invariants in PostgreSQL. */
    @Test void databaseConstraintsRejectInvalidSnapshotsAndCrossOwnerJournal() throws Exception {
        seeded();
        UUID asha = login("asha").user().id();
        UUID ben = login("ben").user().id();
        for (String update : List.of("balance_cents=-1", "opening_cents=1000000000000", "status='CLOSED'", "label=' '")) {
            assertThatThrownBy(() -> jdbc.update("update accounts set " + update + " where id='A1001'"))
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
        assertThatThrownBy(() -> jdbc.update("delete from users where id=?", asha)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,?,?,'DEPOSIT',true)", UUID.randomUUID(), asha, "SEED-001"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,?,?,'DEPOSIT',true)", UUID.randomUUID(), asha, "bad reference"))
                .isInstanceOf(DataIntegrityViolationException.class);
        UUID operation = jdbc.queryForObject("select id from operations where reference='SEED-001'", UUID.class);
        assertThatThrownBy(() -> jdbc.update("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,?,'DEPOSIT',1,current_date,1)", operation, ben, "A1002"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,?,'DEPOSIT',0,current_date,1)", operation, asha, "ASHA-SAVINGS"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("select balance_cents from accounts where id='A1001'", Long.class)).isEqualTo(100000L);
        assertThat(repository.findByIdAndOwnerId("A1001", asha).orElseThrow().getBalanceCents()).isEqualTo(100000);
        // A transaction-scoped successful operation proves case-sensitive refs and user/key uniqueness.
        new TransactionTemplate(manager).executeWithoutResult(status -> {
            UUID key = UUID.randomUUID();
            jdbc.update("insert into operations(id,owner_id,reference,type,idempotency_key,fingerprint,result) values (?,?,?,'DEPOSIT',?,?,?::jsonb)", UUID.randomUUID(), asha, "Case-" + key.toString().substring(0,8), key, "a".repeat(64), "{}");
            jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,?,?,'DEPOSIT',true)", UUID.randomUUID(), asha, "seed-001");
            status.setRollbackOnly();
        });
        assertThat(jdbc.queryForObject("select count(*) from operations where reference='seed-001'", Integer.class)).isZero();
        new TransactionTemplate(manager).executeWithoutResult(status -> {
            UUID key = UUID.randomUUID();
            jdbc.update("insert into operations(id,owner_id,reference,type,idempotency_key,fingerprint,result) values (?,?,?,'DEPOSIT',?,?,?::jsonb)", UUID.randomUUID(), asha, "Key-" + key.toString().substring(0,8), key, "a".repeat(64), "{}");
            assertThatThrownBy(() -> jdbc.update("insert into operations(id,owner_id,reference,type,idempotency_key,fingerprint,result) values (?,?,?,'DEPOSIT',?,?,?::jsonb)", UUID.randomUUID(), asha, "Other-" + key.toString().substring(0,8), key, "b".repeat(64), "{}"))
                    .isInstanceOf(DataIntegrityViolationException.class);
            status.setRollbackOnly();
        });
        assertThatThrownBy(() -> jdbc.update("insert into operations(id,owner_id,reference,type,idempotency_key,result) values (?,?,?,'DEPOSIT',?,?::jsonb)", UUID.randomUUID(), asha, "Invalid-" + UUID.randomUUID().toString().substring(0,8), UUID.randomUUID(), "{}"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
