package com.ledger.transactions;

import com.ledger.accounts.AccountService.AccountResponse;
import java.time.LocalDate;

import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Persist every movement on the transaction-bound PostgreSQL connection. */
@Repository
public class LedgerRepository {
    private final JdbcTemplate jdbc;
    /** Share the configured pool and Spring transaction manager. */
    public LedgerRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** Retain a successful key's exact request fingerprint and response indefinitely. */
    public record Saved(String fingerprint, String result) {}

    /** Serialize an owner/key across processes until commit or rollback.
     * Notes: Hash collisions only serialize unrelated requests; they never merge their persisted identities.
     */
    public void lockKey(long lock) {
        jdbc.query("select pg_advisory_xact_lock(?)", rs -> { }, lock);
    }
    /** Look up the full durable identity, not the advisory hash. */
    public Optional<Saved> saved(UUID owner, UUID key) {
        return jdbc.query("select fingerprint,result::text from operations where owner_id=? and idempotency_key=?",
                (rs, row) -> new Saved(rs.getString(1), rs.getString(2)), owner, key).stream().findFirst();
    }
    /** Lock only an owned account; ordering remains stable for later multi-account callers. */
    public Optional<AccountResponse> lockAccount(UUID owner, String id) {
        return jdbc.query("select id,label,customer_name,status,opening_cents,balance_cents from accounts where owner_id=? and id=? order by id for update",
                (rs, row) -> new AccountResponse(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getLong(5), rs.getLong(6)),
                owner, id).stream().findFirst();
    }
    /** Reserve a global reference using database uniqueness without aborting on a duplicate. */
    public boolean insertOperation(UUID id, UUID owner, UUID key, PostingRequest request, String fingerprint) {
        return insertOperation(id, owner, key, request.reference(), request.type(), fingerprint);
    }
    /** Reserve a typed operation in the shared posting/transfer reference and key namespace. */
    public boolean insertOperation(UUID id, UUID owner, UUID key, String reference, String type, String fingerprint) {
        return jdbc.update("insert into operations(id,owner_id,reference,type,idempotency_key,fingerprint,result) values (?,?,?,?,?,?,cast('{}' as jsonb)) on conflict do nothing",
                id, owner, reference, type, key, fingerprint) == 1;
    }
    /** Update the locked snapshot on the same connection as its operation and journal. */
    public void balance(UUID owner, String account, long cents) {
        if (jdbc.update("update accounts set balance_cents=?,updated_at=now() where id=? and owner_id=?", cents, account, owner) != 1) {
            throw new IllegalStateException("Locked account disappeared.");
        }
    }
    /** Append one completed leg and return its physical journal sequence. */
    public long journal(UUID operation, UUID owner, PostingRequest request, long cents, LocalDate date, long balance) {
        return journal(operation, owner, request.accountId(), request.type(), cents, date, balance);
    }
    /** Append a linked leg without coercing transfer fields into a posting request. */
    public long journal(UUID operation, UUID owner, String account, String type, long cents, LocalDate date, long balance) {
        return jdbc.queryForObject("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,?,?,?,?,?) returning id",
                Long.class, operation, owner, account, type, cents, java.sql.Date.valueOf(date), balance);
    }
    /** Complete the durable response before the transaction may commit. */
    public void result(UUID operation, String json) {
        if (jdbc.update("update operations set result=cast(? as jsonb) where id=?", json, operation) != 1) {
            throw new IllegalStateException("Operation disappeared.");
        }
    }
}
