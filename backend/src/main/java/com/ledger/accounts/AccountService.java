package com.ledger.accounts;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Validate overview filters and preserve indistinguishable missing/foreign lookups. */
@Service
@Transactional(readOnly = true)
public class AccountService {
    private final AccountRepository accounts;
    /** Bind owned account persistence. */
    public AccountService(AccountRepository accounts) { this.accounts = accounts; }

    /** Return matching accounts after bounded query and explicit status validation. */
    public List<Account> list(UUID owner, String query, String status) {
        requireOwner(owner);
        String search = query == null ? "" : query.trim();
        String filter = status == null ? "" : status.trim();
        if (search.length() > 100 || !(filter.isEmpty() || filter.equals("ACTIVE") || filter.equals("FROZEN"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid account search and status");
        }
        return accounts.list(owner, search, filter);
    }

    /** Expose only a record belonging to the verified owner. */
    public Account get(UUID owner, String id) {
        requireOwner(owner);
        return accounts.find(owner, id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Account not found"));
    }

    /** Fail closed for direct service callers without verified ownership. */
    private void requireOwner(UUID owner) {
        if (owner == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue");
    }
}
