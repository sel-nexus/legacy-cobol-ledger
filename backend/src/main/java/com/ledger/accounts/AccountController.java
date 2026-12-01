package com.ledger.accounts;

import com.ledger.identity.AuthFilter;
import jakarta.validation.Valid;
import java.net.URI;
import org.springframework.http.ResponseEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

/** Delegate the private account HTTP contract using the filter's verified owner. */
@RestController
@RequestMapping("/api/v1/accounts")
public class AccountController {
    private final AccountService accounts;
    /** Bind overview business logic. */
    public AccountController(AccountService accounts) { this.accounts = accounts; }
    /** Wrap list results consistently with the frontend contract. */
    public record AccountList(List<Account> items) {}

    /** Create only for the verified owner and expose the persisted safe account DTO. */
    @PostMapping
    public ResponseEntity<Account> create(@RequestAttribute(AuthFilter.OWNER_ATTRIBUTE) UUID owner,
        @Valid @RequestBody CreateAccountRequest request) {
        Account created = accounts.create(owner, request);
        return ResponseEntity.created(URI.create("/api/v1/accounts/" + created.id())).body(created);
    }

    /** List owned accounts with URL-based search and status filters. */
    @GetMapping
    public AccountList list(@RequestAttribute(AuthFilter.OWNER_ATTRIBUTE) UUID owner,
        @RequestParam(required = false) String query, @RequestParam(required = false) String status) {
        return new AccountList(accounts.list(owner, query, status));
    }

    /** Return the same safe missing response for foreign and nonexistent IDs. */
    @GetMapping("/{id}")
    public Account get(@RequestAttribute(AuthFilter.OWNER_ATTRIBUTE) UUID owner, @PathVariable String id) {
        return accounts.get(owner, id);
    }
}
