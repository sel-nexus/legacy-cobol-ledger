package com.ledger.accounts;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** Read accounts through bound owner predicates; never load another customer's record. */
@Repository
public class AccountRepository {
    private final JdbcTemplate jdbc;
    private static final String COLUMNS = "id, name, customer_id, customer_name, status, balance";
    private static final RowMapper<Account> ROW = (row, index) -> new Account(row.getString("id"),
        row.getString("name"), row.getString("customer_id"), row.getString("customer_name"),
        row.getString("status"), row.getBigDecimal("balance").setScale(2).toPlainString());

    /** Bind the application's pooled JDBC template. */
    public AccountRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** Insert fixed zero-balance state using the persisted owner's identity, never client provenance. */
    public boolean create(UUID owner, String id, String name) {
        return jdbc.update("INSERT INTO accounts (id, owner_id, name, customer_id, customer_name, status, opening_balance, balance) "
            + "SELECT ?, id, ?, CAST(id AS varchar), name, 'ACTIVE', 0.00, 0.00 FROM users WHERE id = ?",
            id, name, owner) == 1;
    }

    /** Search literal substrings, not SQL wildcard expressions, within one owner's accounts. */
    public List<Account> list(UUID owner, String query, String status) {
        return jdbc.query("SELECT " + COLUMNS + " FROM accounts WHERE owner_id = ? "
            + "AND (? = '' OR status = ?) AND (? = '' OR strpos(lower(id || ' ' || name || ' ' || customer_id || ' ' || customer_name), lower(?)) > 0) ORDER BY id",
            ROW, owner, status, status, query, query);
    }

    /** Lock an owned account for serialized financial decisions inside a service transaction. */
    public Optional<Account> lock(UUID owner, String id) {
        return jdbc.query("SELECT " + COLUMNS + " FROM accounts WHERE owner_id = ? AND id = ? ORDER BY id FOR UPDATE",
            ROW, owner, id).stream().findFirst();
    }

    /** Replace the balance of an already locked owned account without changing opening provenance. */
    public void updateBalance(UUID owner, String id, java.math.BigDecimal balance) {
        if (jdbc.update("UPDATE accounts SET balance = ?, updated_at = now() WHERE owner_id = ? AND id = ?",
            balance, owner, id) != 1) throw new IllegalStateException("Locked account disappeared");
    }

    /** Return no record for either a foreign ID or a nonexistent ID. */
    public Optional<Account> find(UUID owner, String id) {
        return jdbc.query("SELECT " + COLUMNS + " FROM accounts WHERE owner_id = ? AND id = ?", ROW, owner, id)
            .stream().findFirst();
    }
}
