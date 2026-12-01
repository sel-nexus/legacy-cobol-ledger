package com.ledger.identity;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;

/** Apply BCrypt to a fixed-length SHA-256 prehash so long passwords are never truncated. */
@Component
public class PasswordHasher {
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(12);

    /** Derive a printable prehash below BCrypt's byte limit, including all submitted characters. */
    private String prehash(String password) {
        try {
            return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256")
                .digest(password.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Required password digest is unavailable", exception);
        }
    }

    /** Produce a salted BCrypt hash; never retain the plaintext. */
    public String hash(String password) { return bcrypt.encode(prehash(password)); }

    /** Verify a password using the same full-length prehash contract. */
    public boolean matches(String password, String hash) { return bcrypt.matches(prehash(password), hash); }
}
