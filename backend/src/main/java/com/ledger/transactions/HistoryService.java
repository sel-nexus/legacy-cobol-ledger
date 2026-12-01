package com.ledger.transactions;

import com.ledger.accounts.AccountService;
import com.ledger.common.ApiException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** Read bounded owned statements without changing journal dates or sequence. */
@Service
public class HistoryService {
    private final LedgerRepository ledger;
    private final AccountService accounts;
    /** Share durable journal access and the nondisclosing account ownership check. */
    public HistoryService(LedgerRepository ledger, AccountService accounts) {
        this.ledger = ledger;
        this.accounts = accounts;
    }
    /** Pair completed legs with zero-based pagination metadata. */
    public record HistoryPage(List<PostingService.Leg> items, int page, int size, long totalElements, long totalPages) {}

    /** Return recent journal legs using a consistent count and page snapshot.
     * Raises: ApiException for absent identity, invalid filters or unknown/foreign accounts.
     * Notes: Search is a literal case-insensitive substring of reference or account ID.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public HistoryPage list(UUID owner, String accountId, String q, String type, int page, int size) {
        if (owner == null) throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Sign in to continue.", Map.of());
        String search = q == null ? "" : q;
        String kind = type == null ? "" : type;
        var fields = new TreeMap<String, String>();
        if (page < 0) fields.put("page", "Use a nonnegative page.");
        if (size < 1 || size > 100) fields.put("size", "Use a page size of 1–100.");
        if (search.length() > 100 || search.indexOf('\0') >= 0) fields.put("q", "Use at most 100 text characters.");
        if (!kind.isEmpty() && !Set.of("DEPOSIT", "WITHDRAW", "TRANSFER_IN", "TRANSFER_OUT").contains(kind)) {
            fields.put("type", "Choose DEPOSIT, WITHDRAW, TRANSFER_IN or TRANSFER_OUT.");
        }
        if (!fields.isEmpty()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the activity filters.", fields);
        String account = accountId == null ? "" : accountId;
        if (!account.isEmpty()) accounts.detail(owner, account);
        long total = ledger.historyCount(owner, account, search, kind);
        return new HistoryPage(ledger.history(owner, account, search, kind, size, (long) page * size),
                page, size, total, total / size + (total % size == 0 ? 0 : 1));
    }
}
