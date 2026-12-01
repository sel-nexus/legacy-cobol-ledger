package com.ledger.identity;

import jakarta.validation.Validator;
import java.util.Locale;
import java.util.Base64;
import java.util.HexFormat;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Register validated identities with normalized email and durable unique storage. */
@Service
public class IdentityService {
    private final UserRepository users;
    private final PasswordHasher passwords;
    private final Validator validator;
    private final SessionRepository sessions;
    private final long ttlSeconds;
    private final SecureRandom random = new SecureRandom();
    private final String dummyHash;

    /** Inject persistence, credential hashing and trust-boundary validation. */
    public IdentityService(UserRepository users, PasswordHasher passwords, Validator validator,
        SessionRepository sessions, @Value("${ledger.session-ttl-seconds}") long ttlSeconds) {
        this.users = users;
        this.passwords = passwords;
        this.validator = validator;
        if (ttlSeconds <= 0) throw new IllegalArgumentException("Session TTL must be positive");
        this.sessions = sessions;
        this.ttlSeconds = ttlSeconds;
        this.dummyHash = passwords.hash("non-user timing equalizer");
    }

    /** Register one customer; reject invalid input or an already registered normalized email. */
    @Transactional
    public User register(RegistrationRequest request) {
        if (request == null || !validator.validate(request).isEmpty()) {
            throw new IllegalArgumentException("Enter valid registration details");
        }
        String email = request.email().toLowerCase(Locale.ROOT);
        if (users.findByEmail(email).isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This email is already registered");
        }
        return users.create(request.name(), email, passwords.hash(request.password()));
    }
    /** Return a backend-issued opaque token and safe identity after credential verification. */
    @Transactional
    public LoginResponse login(LoginRequest request) {
        if (request == null || !validator.validate(request).isEmpty()) {
            throw new IllegalArgumentException("Enter valid login details");
        }
        var credentials = users.credentials(request.email().toLowerCase(Locale.ROOT));
        boolean matches = passwords.matches(request.password(), credentials.map(UserRepository.Credentials::hash).orElse(dummyHash));
        if (credentials.isEmpty() || !matches) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Email or password is incorrect");
        }
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        User user = credentials.orElseThrow().user();
        sessions.create(tokenHash(token), user.id(), Instant.now().plusSeconds(ttlSeconds));
        return new LoginResponse(token, user);
    }
    /** Authenticate only canonical, live opaque tokens. */
    public User authenticate(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")
            || !Base64.getUrlEncoder().withoutPadding().encodeToString(Base64.getUrlDecoder().decode(token)).equals(token)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue");
        }
        return sessions.findActive(tokenHash(token)).orElseThrow(() ->
            new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
    }
    /** Revoke an authenticated token without affecting another browser session. */
    @Transactional
    public void logout(String token) { sessions.revoke(tokenHash(token)); }
    /** Digest tokens before any database operation. */
    static String tokenHash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Required session digest is unavailable", exception);
        }
    }
    /** Return the token once while preventing diagnostic disclosure. */
    public record LoginResponse(String token, User user) {
        /** Redact the bearer secret from diagnostic output. */
        @Override public String toString() { return "LoginResponse[redacted]"; }
    }
}

