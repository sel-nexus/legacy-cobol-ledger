package com.ledger.identity;

import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Expose public registration without creating a session. */
@RestController
@RequestMapping("/api/v1/auth")
public class IdentityController {
    private final IdentityService identity;

    /** Bind the registration use case. */
    public IdentityController(IdentityService identity) { this.identity = identity; }

    /** Return only the newly persisted safe identity with a created status. */
    @PostMapping("/register")
    public ResponseEntity<User> register(@Valid @RequestBody RegistrationRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(identity.register(request));
    }
}
