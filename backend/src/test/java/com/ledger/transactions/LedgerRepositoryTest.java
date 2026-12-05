package com.ledger.transactions;

import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import static org.assertj.core.api.Assertions.*;

/** Verify repository row-count guards and successful updates against real PostgreSQL. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@ActiveProfiles("test")
class LedgerRepositoryTest {
    LedgerRepository ledger;
    @Autowired JdbcTemplate jdbc;

    /** Exercise the repository's own exceptions rather than Spring's exception-translation proxy. */
    @BeforeEach void useDirectRepositoryWithRealDatabase() {
        ledger = new LedgerRepository(jdbc);
    }

    /** Retain isolated rows with an existing account, operation and journal leg. */
    private record Fixture(UUID owner, String account, UUID operation) {}

    /** Insert independent durable rows without clearing another test's state. */
    private Fixture fixture() {
        UUID owner = UUID.randomUUID();
        String account = "ACC-" + UUID.randomUUID();
        UUID operation = UUID.randomUUID();
        jdbc.update("insert into users(id,name,email,password_hash) values(?,?,?,?)",
                owner, "Repository owner", owner + "@example.com", "x".repeat(60));
        jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents,updated_at) values(?,?,?,?,?,'ACTIVE',0,125,'2000-01-01T00:00:00Z')",
                account, owner, owner.toString(), "Repository owner", "Guarded balance");
        assertThat(ledger.insertOperation(operation, owner, UUID.randomUUID(),
                UUID.randomUUID().toString().replace("-", "").substring(0, 24), "DEPOSIT", "a".repeat(64))).isTrue();
        ledger.journal(operation, owner, account, "DEPOSIT", 125, LocalDate.of(2026, 1, 1), 125);
        return new Fixture(owner, account, operation);
    }

    /** Read every scoped column to detect side effects beyond balance or result. */
    private Map<String, List<Map<String, Object>>> rows(Fixture fixture) {
        return Map.of(
                "users", jdbc.queryForList("select * from users where id=?", fixture.owner()),
                "accounts", jdbc.queryForList("select * from accounts where owner_id=? order by id", fixture.owner()),
                "operations", jdbc.queryForList("select * from operations where owner_id=? order by id", fixture.owner()),
                "journal", jdbc.queryForList("select * from journal where owner_id=? order by id", fixture.owner()));
    }

    /** Fail on an absent account without creating a row or changing existing ledger state. */
    @Test void balanceForAbsentAccountThrowsExactExceptionWithoutWrites() {
        var fixture = fixture();
        String missing = "ACC-" + UUID.randomUUID();
        var before = rows(fixture);
        assertThatThrownBy(() -> ledger.balance(fixture.owner(), missing, 999))
                .isExactlyInstanceOf(IllegalStateException.class).hasMessage("Locked account disappeared.");
        assertThat(rows(fixture)).isEqualTo(before);
        assertThat(jdbc.queryForList("select * from accounts where id=?", missing)).isEmpty();
    }

    /** Enforce ownership even when a caller bypasses the service's account lock. */
    @Test void balanceForWrongOwnerThrowsExactExceptionWithoutWrites() {
        var fixture = fixture();
        var foreign = fixture();
        var before = rows(fixture);
        var foreignBefore = rows(foreign);
        assertThatThrownBy(() -> ledger.balance(foreign.owner(), fixture.account(), 999))
                .isExactlyInstanceOf(IllegalStateException.class).hasMessage("Locked account disappeared.");
        assertThat(rows(fixture)).isEqualTo(before);
        assertThat(rows(foreign)).isEqualTo(foreignBefore);
    }

    /** Update the intended account's exact cents and timestamp, leaving all other rows intact. */
    @Test void balanceUpdatesOnlyTheOwnedAccount() {
        var fixture = fixture();
        var foreign = fixture();
        var before = rows(fixture);
        var foreignBefore = rows(foreign);
        ledger.balance(fixture.owner(), fixture.account(), 999);
        var after = rows(fixture);
        var expectedAccount = new HashMap<>(before.get("accounts").getFirst());
        expectedAccount.put("balance_cents", 999L);
        expectedAccount.put("updated_at", after.get("accounts").getFirst().get("updated_at"));
        assertThat(after.get("accounts")).containsExactly(expectedAccount);
        assertThat(after.get("accounts").getFirst().get("updated_at"))
                .isNotEqualTo(before.get("accounts").getFirst().get("updated_at"));
        assertThat(after.get("users")).isEqualTo(before.get("users"));
        assertThat(after.get("operations")).isEqualTo(before.get("operations"));
        assertThat(after.get("journal")).isEqualTo(before.get("journal"));
        assertThat(rows(foreign)).isEqualTo(foreignBefore);
    }

    /** Fail on a missing retry-result row without altering existing durable records. */
    @Test void resultForAbsentOperationThrowsExactExceptionWithoutWrites() {
        var fixture = fixture();
        UUID missing = UUID.randomUUID();
        var before = rows(fixture);
        assertThatThrownBy(() -> ledger.result(missing, "{\"balanceCents\":999}"))
                .isExactlyInstanceOf(IllegalStateException.class).hasMessage("Operation disappeared.");
        assertThat(rows(fixture)).isEqualTo(before);
        assertThat(jdbc.queryForList("select * from operations where id=?", missing)).isEmpty();
    }

    /** Persist the exact retry payload only on the selected operation. */
    @Test void resultUpdatesOnlyTheSelectedOperation() {
        var fixture = fixture();
        var foreign = fixture();
        var before = rows(fixture);
        var foreignBefore = rows(foreign);
        String payload = "{\"balanceCents\":125,\"reference\":\"saved-confirmation\"}";
        ledger.result(fixture.operation(), payload);
        var after = rows(fixture);
        assertThat(jdbc.queryForObject("select result=cast(? as jsonb) from operations where id=?",
                Boolean.class, payload, fixture.operation())).isTrue();
        var expectedOperation = new HashMap<>(before.get("operations").getFirst());
        expectedOperation.put("result", after.get("operations").getFirst().get("result"));
        assertThat(after.get("operations")).containsExactly(expectedOperation);
        assertThat(after.get("users")).isEqualTo(before.get("users"));
        assertThat(after.get("accounts")).isEqualTo(before.get("accounts"));
        assertThat(after.get("journal")).isEqualTo(before.get("journal"));
        assertThat(rows(foreign)).isEqualTo(foreignBefore);
    }
}
