package com.ledger.accounts;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

/** Keep every customer read constrained by server-derived ownership. */
@Repository
public interface AccountRepository extends JpaRepository<Account, String> {
    /** Return a stable owned list without fetching another customer's rows. */
    List<Account> findByOwnerIdOrderByIdAsc(UUID ownerId);
    /** Make unknown and foreign identifiers indistinguishable. */
    Optional<Account> findByIdAndOwnerId(String id, UUID ownerId);

    /** Insert without overwriting any existing identifier, even under concurrent creation.
     * Notes: Arbitrate both identifier unique indexes; CHECK and foreign-key failures still propagate.
     * Returns: One for a new account, zero for a colliding identifier.
     */
    @Modifying
    @Query(value = """
            insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents)
            values (:id,:ownerId,:customerId,:customerName,:label,'ACTIVE',0,0)
            on conflict do nothing
            """, nativeQuery = true)
    int insertNew(@Param("id") String id, @Param("ownerId") UUID ownerId,
                  @Param("customerId") String customerId, @Param("customerName") String customerName,
                  @Param("label") String label);
}
