package com.ledger.auth;

import java.sql.SQLException;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.*;

/** Verify identity, session and journal constraints using migrated PostgreSQL tables. */
@SpringBootTest(classes = com.ledger.Application.class, properties = "ledger.seed-on-startup=false")
@ActiveProfiles("test")
@Transactional
class SchemaIntegrityTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired RegistrationService registration;
    @Autowired AuthService auth;
    private UUID owner;
    private UUID session;
    private UUID operation;
    private String account;
    private Long journal;

    /** Create valid isolated rows; Spring rolls back every fixture after each invocation. */
    @BeforeEach void validFixture() {
        owner = registration.register(new RegistrationRequest("Schema owner", UUID.randomUUID() + "@example.com", "safe-password-123")).id();
        var login = auth.login(new LoginRequest(jdbc.queryForObject("select email from users where id=?", String.class, owner), "safe-password-123"));
        session = auth.authenticate(login.token()).sessionId();
        account = "SCHEMA-" + UUID.randomUUID().toString().substring(0, 8);
        operation = UUID.randomUUID();
        jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values (?,?,'SCHEMA','Schema owner','Schema account','ACTIVE',0,10)", account, owner);
        jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,? ,?,'DEPOSIT',true)", operation, owner, "SCHEMA-" + UUID.randomUUID().toString().substring(0, 8));
        journal = jdbc.queryForObject("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,?,'DEPOSIT',10,current_date,10) returning id", Long.class, operation, owner, account);
    }

    /** Isolate a failed statement with a PostgreSQL savepoint and prove the row is unchanged. */
    private void rejectsUpdate(String table, Object id, String column, Object value, String state) {
        var before = jdbc.queryForList("select * from " + table + " where id=?", id);
        assertThat(before).hasSize(1);
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            var savepoint = connection.setSavepoint();
            // GENERATED ALWAYS rejects UPDATE before NOT NULL; an explicit override reaches the constraint.
            String sql = table.equals("journal") && column.equals("id")
                    ? "insert into journal(id,operation_id,owner_id,account_id,type,amount_cents,date,status,balance_after_cents,created_at) overriding system value select ?,operation_id,owner_id,account_id,type,amount_cents,date,status,balance_after_cents,created_at from journal where id=?"
                    : "update " + table + " set " + column + "=? where id=?";
            try (var statement = connection.prepareStatement(sql)) {
                statement.setObject(1, value);
                statement.setObject(2, id);
                assertThatThrownBy(statement::executeUpdate).isInstanceOfSatisfying(SQLException.class,
                        error -> assertThat(error.getSQLState()).isEqualTo(state));
            } finally {
                connection.rollback(savepoint);
                connection.releaseSavepoint(savepoint);
            }
            return null;
        });
        assertThat(jdbc.queryForList("select * from " + table + " where id=?", id)).isEqualTo(before);
    }

    /** Every required identity field rejects explicit SQL NULL independently. */
    @ParameterizedTest(name = "users.{0} rejects NULL")
    @ValueSource(strings = {"id", "name", "email", "password_hash", "created_at"})
    void userRequiredFieldsRejectNull(String column) {
        rejectsUpdate("users", owner, column, null, "23502");
    }

    /** Every required session field rejects NULL, including defaulted timestamps. */
    @ParameterizedTest(name = "sessions.{0} rejects NULL")
    @ValueSource(strings = {"id", "user_id", "token_hash", "created_at", "expires_at"})
    void sessionRequiredFieldsRejectNull(String column) {
        rejectsUpdate("sessions", session, column, null, "23502");
    }

    /** Every required journal field rejects NULL without relying on service validation. */
    @ParameterizedTest(name = "journal.{0} rejects NULL")
    @ValueSource(strings = {"id", "operation_id", "owner_id", "account_id", "type", "amount_cents", "date", "status", "balance_after_cents", "created_at"})
    void journalRequiredFieldsRejectNull(String column) {
        rejectsUpdate("journal", journal, column, null, "23502");
    }

    /** Sessions cannot point to an unknown registered identity. */
    @Test void sessionRejectsUnknownUser() {
        rejectsUpdate("sessions", session, "user_id", UUID.randomUUID(), "23503");
    }

    /** Journal operation ownership cannot reference an unknown operation. */
    @Test void journalRejectsUnknownOperation() {
        rejectsUpdate("journal", journal, "operation_id", UUID.randomUUID(), "23503");
    }

    /** Journal account ownership cannot reference an unknown account. */
    @Test void journalRejectsUnknownAccount() {
        rejectsUpdate("journal", journal, "account_id", "MISSING-" + UUID.randomUUID().toString().substring(0, 8), "23503");
    }

    /** Journal composite foreign keys cannot point to an unknown owner. */
    @Test void journalRejectsUnknownOwner() {
        rejectsUpdate("journal", journal, "owner_id", UUID.randomUUID(), "23503");
    }

    /** Deleting an account-free registered user cascades only that user's sessions. */
    @Test void deletingRegisteredUserCascadesSessionsAndRetainsAnotherOwnersSessions() {
        var removed = registration.register(new RegistrationRequest("Remove me", UUID.randomUUID() + "@example.com", "safe-password-123"));
        var first = auth.login(new LoginRequest(removed.email(), "safe-password-123"));
        var second = auth.login(new LoginRequest(removed.email(), "safe-password-123"));
        assertThat(first.token()).isNotEqualTo(second.token());
        assertThat(jdbc.queryForObject("select count(*) from accounts where owner_id=?", Integer.class, removed.id())).isZero();
        assertThat(jdbc.queryForObject("select count(*) from operations where owner_id=?", Integer.class, removed.id())).isZero();
        assertThat(jdbc.queryForObject("select count(*) from sessions where user_id=?", Integer.class, removed.id())).isEqualTo(2);
        var retainedUser = jdbc.queryForList("select * from users where id=?", owner);
        var retainedSessions = jdbc.queryForList("select * from sessions where user_id=? order by id", owner);
        assertThat(retainedSessions).hasSize(1);
        assertThat(jdbc.update("delete from users where id=?", removed.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from users where id=?", Integer.class, removed.id())).isZero();
        assertThat(jdbc.queryForObject("select count(*) from sessions where user_id=?", Integer.class, removed.id())).isZero();
        assertThat(jdbc.queryForList("select * from users where id=?", owner)).isEqualTo(retainedUser);
        assertThat(jdbc.queryForList("select * from sessions where user_id=? order by id", owner)).isEqualTo(retainedSessions);
    }
}
