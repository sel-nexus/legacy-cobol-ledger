package com.ledger.auth;

import jakarta.validation.constraints.*;
import java.util.Locale;

/** Normalize the login email while preserving the password exactly. */
public record LoginRequest(
        @NotBlank(message = "Enter your email.") @Email(message = "Enter a valid email address.")
        @Size(max = 254, message = "Use at most 254 characters.") String email,
        @NotBlank(message = "Enter a password.")
        @Size(min = 12, max = 72, message = "Use 12–72 characters.") String password) {
    /** Match the registration natural key without modifying password whitespace. */
    public LoginRequest {
        email = email == null ? null : email.strip().toLowerCase(Locale.ROOT);
    }
    /** Prevent accidental credential disclosure through record formatting. */
    @Override public String toString() { return "LoginRequest[redacted]"; }
}
