package com.ledger.auth;

import com.ledger.common.ApiException;
import jakarta.validation.Validator;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Register durable identities with validated input and race-safe uniqueness. */
@Service
public class RegistrationService {
    private final UserRepository users;
    private final PasswordEncoder passwords;
    private final Validator validator;
    /** Inject the durable store, password policy and validation boundary. */
    public RegistrationService(UserRepository users, PasswordEncoder passwords, Validator validator) {
        this.users = users;
        this.passwords = passwords;
        this.validator = validator;
    }
    /** Hash and commit a new identity or reject without partial writes.
     * Args: request contains untrusted registration fields.
     * Returns: only the public identity projection.
     * Raises: ApiException for invalid fields or an already registered email.
     */
    @Transactional
    public UserResponse register(RegistrationRequest request) {
        if (request == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the highlighted fields.", Map.of());
        }
        var fields = new TreeMap<String, String>();
        validator.validate(request).forEach(v -> fields.put(v.getPropertyPath().toString(), v.getMessage()));
        // BCrypt accepts at most 72 UTF-8 bytes, not 72 arbitrary Unicode characters.
        if (request.password() != null && request.password().getBytes(StandardCharsets.UTF_8).length > 72) {
            fields.put("password", "Use at most 72 UTF-8 bytes.");
        }
        if (!fields.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the highlighted fields.", fields);
        }
        if (users.existsByEmail(request.email())) {
            throw duplicate();
        }
        try {
            return UserResponse.from(users.saveAndFlush(new User(request.name(), request.email(), passwords.encode(request.password()))));
        } catch (DataIntegrityViolationException ex) {
            throw duplicate();
        }
    }
    /** Translate uniqueness failures into a safe correction hint. */
    private ApiException duplicate() {
        return new ApiException(HttpStatus.CONFLICT, "EMAIL_EXISTS", "This email is already registered.",
                Map.of("email", "This email is already registered."));
    }
}
