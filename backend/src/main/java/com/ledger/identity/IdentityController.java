package com.ledger.identity;

import jakarta.validation.Valid;
import jakarta.servlet.http.HttpServletRequest;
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
    /** Issue a revocable session for valid credentials. */
    @PostMapping("/login")
    public IdentityService.LoginResponse login(@Valid @RequestBody LoginRequest request) {
        return identity.login(request);
    }
    /** Return only the owner verified by the authentication filter. */
    @GetMapping("/me")
    public User me(HttpServletRequest request) { return (User) request.getAttribute(AuthFilter.USER_ATTRIBUTE); }
    /** Revoke the current bearer session. */
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest request) {
        identity.logout((String) request.getAttribute(AuthFilter.TOKEN_ATTRIBUTE));
        return ResponseEntity.noContent().build();
    }
}

