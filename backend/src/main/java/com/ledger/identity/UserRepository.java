package com.ledger.identity;

import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Persist customer identities using bound SQL parameters and database uniqueness. */
@Repository
public class UserRepository {
    private final JdbcTemplate jdbc;

    /** Retain the shared connection-pool-backed JDBC template. */
    public UserRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** Insert an identity and return its safe persisted representation. */
    public User create(String name, String email, String passwordHash) {
        return jdbc.queryForObject(
            "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?) RETURNING id, name, email",
            (row, index) -> new User(row.getObject("id", UUID.class), row.getString("name"), row.getString("email")),
            UUID.randomUUID(), name, email, passwordHash);
    }

    /** Read an identity by its normalized email without exposing its password hash. */
    public Optional<User> findByEmail(String email) {
        return jdbc.query("SELECT id, name, email FROM users WHERE email = ?",
            (row, index) -> new User(row.getObject("id", UUID.class), row.getString("name"), row.getString("email")),
            email).stream().findFirst();
    }
    /** Read credentials internally without returning hashes through an API DTO. */
    public Optional<Credentials> credentials(String email) {
        return jdbc.query("SELECT id, name, email, password_hash FROM users WHERE email = ?",
            (row, index) -> new Credentials(new User(row.getObject("id", UUID.class), row.getString("name"),
                row.getString("email")), row.getString("password_hash")), email).stream().findFirst();
    }
    /** Keep credential material internal and redact diagnostic string output. */
    public record Credentials(User user, String hash) {
        /** Avoid accidental password-hash disclosure. */
        @Override public String toString() { return "Credentials[redacted]"; }
    }
}

