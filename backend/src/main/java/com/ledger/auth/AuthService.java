package com.ledger.auth;

import com.ledger.common.ApiException;
import jakarta.validation.Validator;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Issue opaque sessions and enforce durable expiry, ownership and revocation. */
@Service
public class AuthService {
    private final UserRepository users;
    private final SessionRepository sessions;
    private final PasswordEncoder passwords;
    private final Validator validator;
    private final SecureRandom random = new SecureRandom();
    private final String dummyHash;

    /** Inject real persistence and prepare a hash for unknown-user verification. */
    public AuthService(UserRepository users, SessionRepository sessions, PasswordEncoder passwords, Validator validator) {
        this.users = users;
        this.sessions = sessions;
        this.passwords = passwords;
        this.validator = validator;
        dummyHash = passwords.encode(UUID.randomUUID().toString());
    }
    /** Return the sole raw-token response; never persist or log its token. */
    public record LoginResponse(String token, UserResponse user, Instant expiresAt) {
        /** Prevent accidental raw-token disclosure in logs. */
        @Override public String toString() { return "LoginResponse[redacted]"; }
    }
    /** Carry server-derived identity and session key through the security context. */
    public record Identity(UUID sessionId, UserResponse user) {}

    /** Validate credentials and commit a new independently revocable session.
     * Raises: ApiException for invalid fields or generic credential rejection.
     */
    @Transactional
    public LoginResponse login(LoginRequest request) {
        var fields = new TreeMap<String, String>();
        if (request == null) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Provide login fields.", Map.of());
        validator.validate(request).forEach(v -> fields.put(v.getPropertyPath().toString(), v.getMessage()));
        if (request.password() != null && request.password().getBytes(StandardCharsets.UTF_8).length > 72) {
            fields.put("password", "Use at most 72 UTF-8 bytes.");
        }
        if (!fields.isEmpty()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the highlighted fields.", fields);
        var user = users.findByEmail(request.email());
        boolean matches = passwords.matches(request.password(), user.map(User::getPasswordHash).orElse(dummyHash));
        if (user.isEmpty() || !matches) throw new ApiException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "Email or password is incorrect.", Map.of());
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expiry = Instant.now().plus(Duration.ofHours(8));
        sessions.saveAndFlush(new Session(user.orElseThrow(), hash(token), expiry));
        return new LoginResponse(token, UserResponse.from(user.orElseThrow()), expiry);
    }
    /** Resolve a well-formed token from PostgreSQL, denying absent or stale sessions. */
    @Transactional(readOnly = true)
    public Identity authenticate(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw unauthenticated();
        Session session = sessions.findByTokenHash(hash(token)).orElseThrow(AuthService::unauthenticated);
        if (!session.isActive(Instant.now())) throw unauthenticated();
        return new Identity(session.getId(), UserResponse.from(session.getUser()));
    }
    /** Recheck durable state before returning the authenticated public identity. */
    @Transactional(readOnly = true)
    public UserResponse me(Identity identity) {
        Session session = sessions.findById(identity.sessionId()).orElseThrow(AuthService::unauthenticated);
        if (!session.isActive(Instant.now()) || !session.getUser().getId().equals(identity.user().id())) throw unauthenticated();
        return UserResponse.from(session.getUser());
    }
    /** Revoke only this active session, preserving other sessions and users. */
    @Transactional
    public void logout(Identity identity) {
        if (sessions.revoke(identity.sessionId(), identity.user().id(), Instant.now()) != 1) throw unauthenticated();
    }
    /** Hash the high-entropy bearer value using the fixed persistence algorithm. */
    static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("Required digest algorithm is unavailable.", ex);
        }
    }
    /** Use the same safe denial for malformed, missing, expired and revoked tokens. */
    static ApiException unauthenticated() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Sign in to continue.", Map.of());
    }
}
