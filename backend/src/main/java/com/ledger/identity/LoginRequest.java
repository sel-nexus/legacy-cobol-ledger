package com.ledger.identity;

import jakarta.validation.constraints.*;

/** Validate credentials while retaining every password character. */
public record LoginRequest(
    @NotBlank(message = "Email is required") @Email(message = "Enter a valid email address")
    @Pattern(regexp = "[^\\s@]+@[^\\s@]+\\.[^\\s@]+", message = "Enter a valid email address")
    @Size(max = 254) String email,
    @NotBlank(message = "Password is required") @Size(min = 12, max = 128) String password) {
    /** Normalize surrounding email whitespace, never password whitespace. */
    public LoginRequest { email = email == null ? null : email.strip(); }
    /** Avoid accidental credential disclosure in diagnostics. */
    @Override public String toString() { return "LoginRequest[redacted]"; }
}
