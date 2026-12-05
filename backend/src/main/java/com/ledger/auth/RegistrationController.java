package com.ledger.auth;

import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Expose the public registration boundary without issuing a session. */
@RestController
@RequestMapping("/api/v1/auth")
public class RegistrationController {
    private final RegistrationService registration;
    /** Inject registration behavior into the thin HTTP adapter. */
    public RegistrationController(RegistrationService registration) { this.registration = registration; }
    /** Return a newly committed public identity with an explicit creation status. */
    @PostMapping("/register")
    public ResponseEntity<UserResponse> register(@Valid @RequestBody RegistrationRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(registration.register(request));
    }
}
