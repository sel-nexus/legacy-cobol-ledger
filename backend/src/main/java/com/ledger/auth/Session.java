package com.ledger.auth;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** Persist only the digest of an expiring, individually revocable bearer session. */
@Entity
@Table(name = "sessions")
public class Session {
    @Id @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;
    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;
    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();
    @Column(name = "revoked_at")
    private Instant revokedAt;

    /** Restore a session through JPA without exposing its secret. */
    protected Session() {}
    /** Associate a digest with its owner and fixed expiry. */
    public Session(User user, String tokenHash, Instant expiresAt) {
        this.user = user;
        this.tokenHash = tokenHash;
        this.expiresAt = expiresAt;
    }
    /** Return the persisted session key used for revocation. */
    public UUID getId() { return id; }
    /** Return the owner while the service transaction is open. */
    public User getUser() { return user; }
    /** Return the non-secret digest for persistence verification. */
    public String getTokenHash() { return tokenHash; }
    /** Return the instant after which authentication is denied. */
    public Instant getExpiresAt() { return expiresAt; }
    /** Deny revoked sessions and the exact expiry boundary. */
    public boolean isActive(Instant now) { return revokedAt == null && expiresAt.isAfter(now); }
    /** Compare stable persisted keys without equating transient sessions. */
    @Override public boolean equals(Object other) {
        return this == other || (other instanceof Session session && id != null && id.equals(session.getId()));
    }
    /** Keep hashing stable before and after persistence. */
    @Override public int hashCode() { return Session.class.hashCode(); }
}
