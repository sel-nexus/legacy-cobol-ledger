package com.ledger.accounts;

import com.ledger.auth.AuthService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/** Expose owned accounts using identity established by the bearer-session filter. */
@RestController
@RequestMapping("/api/v1/accounts")
public class AccountController {
    private final AccountService accounts;
    /** Delegate all ownership and filter decisions to the account service. */
    public AccountController(AccountService accounts) { this.accounts = accounts; }
    /** Create only for the bearer identity, ignoring client-supplied ownership hints. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public AccountService.AccountResponse create(@AuthenticationPrincipal AuthService.Identity identity,
            @Valid @RequestBody CreateAccountRequest request) {
        return accounts.create(identity == null ? null : identity.user(), request);
    }
    /** Return only cards belonging to the authenticated customer. */
    @GetMapping
    public AccountService.Overview list(@AuthenticationPrincipal AuthService.Identity identity,
            @RequestParam(defaultValue = "") String q, @RequestParam(defaultValue = "") String status) {
        return accounts.list(identity.user().id(), q, status);
    }
    /** Return an owned snapshot or a nondisclosing not-found response. */
    @GetMapping("/{id}")
    public AccountService.AccountResponse detail(@AuthenticationPrincipal AuthService.Identity identity, @PathVariable String id) {
        return accounts.detail(identity.user().id(), id);
    }
}
