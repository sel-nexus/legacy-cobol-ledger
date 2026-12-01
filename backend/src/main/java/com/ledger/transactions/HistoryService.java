package com.ledger.transactions;

import com.ledger.accounts.AccountService;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Validate private history selections and read count and rows from one PostgreSQL snapshot. */
@Service
public class HistoryService {
    private final MovementRepository movements;
    private final AccountService accounts;
    /** Bind existing owned-account authorization and journal persistence. */
    public HistoryService(MovementRepository movements, AccountService accounts) {
        this.movements = movements;
        this.accounts = accounts;
    }
    /** Fail closed on missing authority, invalid bounds and foreign account filters. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public HistoryPage list(UUID owner, String accountId, String query, String type, int page, int size) {
        if (owner == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue");
        String account = accountId == null ? "" : accountId;
        String search = query == null ? "" : query.trim();
        String filter = type == null ? "" : type;
        if (account.length() > 40 || search.length() > 100 || page < 0 || page > 1000000 || size < 1 || size > 100
            || !(filter.isEmpty() || filter.equals("DEPOSIT") || filter.equals("WITHDRAW") || filter.equals("TRANSFER"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose valid history filters, page 0–1000000 and size 1–100");
        }
        if (accountId != null) accounts.get(owner, account);
        return movements.history(owner, account, search, filter, page, size);
    }
}
