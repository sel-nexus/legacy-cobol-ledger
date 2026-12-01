package com.ledger.accounts;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** Keep every customer read constrained by server-derived ownership. */
@Repository
public interface AccountRepository extends JpaRepository<Account, String> {
    /** Return a stable owned list without fetching another customer's rows. */
    List<Account> findByOwnerIdOrderByIdAsc(UUID ownerId);
    /** Make unknown and foreign identifiers indistinguishable. */
    Optional<Account> findByIdAndOwnerId(String id, UUID ownerId);
}
