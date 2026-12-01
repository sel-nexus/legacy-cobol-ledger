package com.ledger.identity;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Store only token digests and query live sessions with their safe owners. */
@Repository
public class SessionRepository {
    private final JdbcTemplate jdbc;
    /** Use the shared pooled database connection. */
    public SessionRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }
    /** Persist a token digest with its owner and absolute expiry. */
    public void create(String hash, UUID owner, Instant expires) {
        jdbc.update("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            hash, owner, Timestamp.from(expires));
    }
    /** Return an owner only while the session is unexpired and not revoked. */
    public Optional<User> findActive(String hash) {
        return jdbc.query("SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id "
            + "WHERE s.token_hash = ? AND s.expires_at > now() AND s.revoked_at IS NULL",
            (row, index) -> new User(row.getObject("id", UUID.class), row.getString("name"), row.getString("email")),
            hash).stream().findFirst();
    }
    /** Revoke once without erasing audit state or altering other sessions. */
    public void revoke(String hash) {
        jdbc.update("UPDATE sessions SET revoked_at = now() WHERE token_hash = ? AND revoked_at IS NULL", hash);
    }
}
