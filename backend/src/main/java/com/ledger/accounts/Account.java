package com.ledger.accounts;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** Restore durable account snapshots without exposing ownership in public responses. */
@Entity
@Table(name = "accounts")
public class Account {
    @Id @Column(nullable = false, length = 40)
    private String id;
    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;
    @Column(name = "customer_id", nullable = false, length = 40)
    private String customerId;
    @Column(name = "customer_name", nullable = false, length = 40)
    private String customerName;
    @Column(nullable = false, length = 40)
    private String label;
    @Column(nullable = false, length = 10)
    private String status;
    @Column(name = "opening_cents", nullable = false)
    private long openingCents;
    @Column(name = "balance_cents", nullable = false)
    private long balanceCents;
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** Allow JPA to restore a committed snapshot. */
    protected Account() {}
    /** Return the case-sensitive account identifier. */
    public String getId() { return id; }
    /** Return server-side ownership for authorized repository operations. */
    public UUID getOwnerId() { return ownerId; }
    /** Return the retained legacy customer identifier. */
    public String getCustomerId() { return customerId; }
    /** Return the retained customer display name. */
    public String getCustomerName() { return customerName; }
    /** Return the account's display label. */
    public String getLabel() { return label; }
    /** Return the persisted operational state. */
    public String getStatus() { return status; }
    /** Return the original opening amount in exact cents. */
    public long getOpeningCents() { return openingCents; }
    /** Return the committed current amount in exact cents. */
    public long getBalanceCents() { return balanceCents; }
    /** Compare snapshots by their stable identifier. */
    @Override public boolean equals(Object other) {
        return this == other || (other instanceof Account account && id != null && id.equals(account.getId()));
    }
    /** Keep hashing stable when JPA restores fields. */
    @Override public int hashCode() { return Account.class.hashCode(); }
}
