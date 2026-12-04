package com.ledger.auth;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

/** Resolve bearer digests and revoke only the authenticated owner's session. */
@Repository
public interface SessionRepository extends JpaRepository<Session, UUID> {
    /** Load ownership with the session inside a single database query. */
    @EntityGraph(attributePaths = "user")
    Optional<Session> findByTokenHash(String tokenHash);
    /** Atomically revoke one session without trusting a client-supplied owner. */
    @Modifying
    @Query("update Session s set s.revokedAt = :now where s.id = :id and s.user.id = :owner and s.revokedAt is null and s.expiresAt > :now")
    int revoke(@Param("id") UUID id, @Param("owner") UUID owner, @Param("now") Instant now);
}
