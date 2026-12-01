package com.ledger.transactions;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Persist successful postings using the committed ledger schema and pooled JDBC. */
@Repository
public class MovementRepository {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    /** Bind transaction-aware persistence and durable response serialization. */
    public MovementRepository(JdbcTemplate jdbc, ObjectMapper json) { this.jdbc = jdbc; this.json = json; }
    /** Serialize owner/key operations before touching any account, including different-account races. */
    public void lockRequest(UUID owner, String key) {
        jdbc.execute("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (org.springframework.jdbc.core.PreparedStatementCallback<Void>) statement -> {
            statement.setString(1, owner + ":" + key);
            statement.execute();
            return null;
        });
    }
    /** Retrieve the saved payload fingerprint and original response, never recompute balances. */
    public Optional<Saved> find(UUID owner, String key) {
        return jdbc.query("SELECT payload_hash, result::text FROM transactions WHERE owner_id = ? AND request_key = ?",
            (row, index) -> new Saved(row.getString(1), decode(row.getString(2))), owner, key).stream().findFirst();
    }
    /** Insert the successful journal and original response; database constraints arbitrate reference races. */
    public void insert(UUID owner, MovementRequest request, String hash, Movement movement) {
        jdbc.update("INSERT INTO transactions (id, owner_id, account_id, destination_id, type, amount, reference, date, status, request_key, payload_hash, result, created_at) "
            + "VALUES (?, ?, ?, ?, ?, CAST(? AS numeric), ?, ?, 'SUCCESS', ?, ?, CAST(? AS jsonb), ?)",
            movement.id(), owner, request.accountId(), request.destinationId(), request.type(), movement.amount(), request.reference(),
            movement.date(), request.requestKey(), hash, encode(movement), java.sql.Timestamp.from(movement.createdAt()));
    }
    /** Count and page the same owner-bound predicate without joining transfers into duplicate rows. */
    public HistoryPage history(UUID owner, String account, String query, String type, int page, int size) {
        String predicate = " FROM transactions t WHERE t.owner_id = ? "
            + "AND (? = '' OR t.account_id = ? OR t.destination_id = ?) "
            + "AND (? = '' OR t.type = ?) "
            + "AND (? = '' OR strpos(lower(t.reference), lower(?)) > 0 "
            + "OR EXISTS (SELECT 1 FROM accounts a WHERE a.owner_id = t.owner_id "
            + "AND (a.id = t.account_id OR a.id = t.destination_id) "
            + "AND strpos(lower(a.id || ' ' || a.name), lower(?)) > 0))";
        Object[] filters = {owner, account, account, account, type, type, query, query, query};
        long total = jdbc.queryForObject("SELECT count(*)" + predicate, Long.class, filters);
        var args = new java.util.ArrayList<Object>(java.util.Arrays.asList(filters));
        args.add(size); args.add((long) page * size);
        var items = jdbc.query("SELECT t.id, t.date, t.type, t.amount, t.reference, t.status, t.account_id, t.destination_id"
            + predicate + " ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?",
            (row, index) -> new HistoryRecord(row.getObject("id", UUID.class), row.getDate("date").toLocalDate(),
                row.getString("type"), row.getBigDecimal("amount").setScale(2).toPlainString(), row.getString("reference"),
                row.getString("status"), row.getString("account_id"), row.getString("destination_id")), args.toArray());
        return new HistoryPage(items, total, page, size);
    }
    /** Encode results with the application's date/time configuration. */
    private String encode(Movement movement) {
        try { return json.writeValueAsString(movement); }
        catch (JsonProcessingException exception) { throw new IllegalStateException("Unable to save posting result", exception); }
    }
    /** Fail closed if persisted results cannot be decoded. */
    private Movement decode(String value) {
        try { return json.readValue(value, Movement.class); }
        catch (JsonProcessingException exception) { throw new IllegalStateException("Unable to retrieve posting result", exception); }
    }
    /** Pair the exact input fingerprint with its saved outcome. */
    public record Saved(String hash, Movement movement) {}
}
