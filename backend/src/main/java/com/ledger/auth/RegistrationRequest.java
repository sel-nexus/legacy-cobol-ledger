package com.ledger.auth;

import jakarta.validation.constraints.*;
import java.util.Locale;

/** Validate registration and normalize identity fields without changing the password. */
public record RegistrationRequest(
        @NotBlank(message = "Enter your name.") @Size(max = 40, message = "Use at most 40 characters.") String name,
        @NotBlank(message = "Enter your email.") @Email(message = "Enter a valid email address.")
        @Size(max = 254, message = "Use at most 254 characters.") String email,
        @NotBlank(message = "Enter a password.")
        @Size(min = 12, max = 72, message = "Use 12–72 characters.") String password) {
    /** Trim display fields and case-fold email consistently for all callers. */
    public RegistrationRequest {
        name = name == null ? null : name.strip();
        email = email == null ? null : email.strip().toLowerCase(Locale.ROOT);
    }
}
