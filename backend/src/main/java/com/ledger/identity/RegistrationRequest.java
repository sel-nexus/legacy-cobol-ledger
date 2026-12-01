package com.ledger.identity;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Validate identity fields and preserve the password exactly as submitted. */
public record RegistrationRequest(
    @NotBlank(message = "Name is required") @Size(max = 100, message = "Name must be at most 100 characters") String name,
    @NotBlank(message = "Email is required") @Email(message = "Enter a valid email address")
    @Pattern(regexp = "[^\\s@]+@[^\\s@]+\\.[^\\s@]+", message = "Enter a valid email address")
    @Size(max = 254, message = "Email must be at most 254 characters") String email,
    @NotBlank(message = "Password is required")
    @Size(min = 12, max = 128, message = "Password must be 12–128 characters") String password) {
    /** Strip surrounding name and email whitespace before validation, never password whitespace. */
    public RegistrationRequest {
        name = name == null ? null : name.strip();
        email = email == null ? null : email.strip();
    }
}
