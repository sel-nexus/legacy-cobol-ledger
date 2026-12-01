package com.ledger.auth;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** Persist identity secrets separately from the public response projection. */
@Entity
@Table(name = "users")
public class User {
    @Id @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    @Column(nullable = false, length = 40)
    private String name;
    @Column(nullable = false, length = 254, unique = true)
    private String email;
    @Column(name = "password_hash", nullable = false, length = 60)
    private String passwordHash;
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    /** Allow JPA to restore a persisted identity. */
    protected User() {}
    /** Construct an identity from validated, normalized values. */
    public User(String name, String email, String passwordHash) {
        this.name = name;
        this.email = email;
        this.passwordHash = passwordHash;
    }
    /** Return the stable public identity key. */
    public UUID getId() { return id; }
    /** Return the customer's display name. */
    public String getName() { return name; }
    /** Return the normalized email used for identity lookup. */
    public String getEmail() { return email; }
    /** Return the stored hash for server-side password verification only. */
    public String getPasswordHash() { return passwordHash; }
    /** Compare persisted identities without treating transient instances as equal. */
    @Override public boolean equals(Object other) {
        return this == other || (other instanceof User user && id != null && id.equals(user.getId()));
    }
    /** Keep entity hashing stable across persistence. */
    @Override public int hashCode() { return User.class.hashCode(); }
}
