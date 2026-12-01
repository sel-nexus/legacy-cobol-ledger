package com.ledger.accounts;

import java.util.List;
import java.util.UUID;
import jakarta.validation.Validator;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Validate overview filters and preserve indistinguishable missing/foreign lookups. */
@Service
@Transactional(readOnly = true)
public class AccountService {
    private final AccountRepository accounts;
    private final Validator validator;
    /** Bind owned account persistence. */
    public AccountService(AccountRepository accounts, Validator validator) {
        this.accounts = accounts;
        this.validator = validator;
    }

    /** Create an ACTIVE account atomically and requery its persisted private representation. */
    @Transactional
    public Account create(UUID owner, CreateAccountRequest request) {
        requireOwner(owner);
        if (request == null || !validator.validate(request).isEmpty() || request.name().strip().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid account name of at most 100 characters");
        }
        String id = "ACC-" + UUID.randomUUID();
        if (!accounts.create(owner, id, request.name().strip())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue");
        }
        return get(owner, id);
    }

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
