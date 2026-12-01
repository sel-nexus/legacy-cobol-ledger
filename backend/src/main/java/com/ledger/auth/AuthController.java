package com.ledger.auth;

import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/** Expose only the public login, identity and session-revocation contract. */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
    private final AuthService auth;
    /** Delegate authentication decisions to the transactional service. */
    public AuthController(AuthService auth) { this.auth = auth; }
    /** Issue a persisted opaque session for validated credentials. */
    @PostMapping("/login")
    public AuthService.LoginResponse login(@Valid @RequestBody LoginRequest request) { return auth.login(request); }
    /** Return identity derived from the bearer session, never client headers. */
    @GetMapping("/me")
    public UserResponse me(@AuthenticationPrincipal AuthService.Identity identity) { return auth.me(identity); }
    /** Revoke this session server-side before confirming sign-out. */
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@AuthenticationPrincipal AuthService.Identity identity) {
        auth.logout(identity);
        return ResponseEntity.noContent().build();
    }
}
