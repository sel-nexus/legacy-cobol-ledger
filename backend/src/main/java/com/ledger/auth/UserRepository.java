package com.ledger.auth;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** Query durable identities by their normalized email. */
@Repository
public interface UserRepository extends JpaRepository<User, UUID> {
    /** Find an identity without disclosing it through an HTTP lookup route. */
    Optional<User> findByEmail(String email);
    /** Check the normalized natural key before attempting registration. */
    boolean existsByEmail(String email);
}
