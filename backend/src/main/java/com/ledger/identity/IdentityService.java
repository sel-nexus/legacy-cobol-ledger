package com.ledger.identity;

import jakarta.validation.Validator;
import java.util.Locale;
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

    /** Inject persistence, credential hashing and trust-boundary validation. */
    public IdentityService(UserRepository users, PasswordHasher passwords, Validator validator) {
        this.users = users;
        this.passwords = passwords;
        this.validator = validator;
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
}
