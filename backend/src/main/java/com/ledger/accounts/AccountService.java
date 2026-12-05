package com.ledger.accounts;

import com.ledger.common.ApiException;
import com.ledger.auth.UserResponse;
import jakarta.validation.Validator;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Project owned balances and apply literal, case-insensitive overview filters. */
@Service
@Transactional(readOnly = true)
public class AccountService {
    private final AccountRepository accounts;
    private final Validator validator;
    private final Supplier<String> identifiers;
    /** Inject durable owner-scoped persistence. */
    @Autowired
    public AccountService(AccountRepository accounts, Validator validator) {
        this(accounts, validator, () -> "ACC-" + UUID.randomUUID());
    }
    /** Allow deterministic identifier collisions to be exercised against durable persistence. */
    AccountService(AccountRepository accounts, Validator validator, Supplier<String> identifiers) {
        this.accounts = accounts;
        this.validator = validator;
        this.identifiers = identifiers;
    }
    /** Define the public snapshot without internal owner or customer identifiers. */
    public record AccountResponse(String id, String label, String customerName, String status,
                                  long openingCents, long balanceCents) {
        /** Project only the fields promised by the account API. */
        static AccountResponse from(Account account) {
            return new AccountResponse(account.getId(), account.getLabel(), account.getCustomerName(),
                    account.getStatus(), account.getOpeningCents(), account.getBalanceCents());
        }
    }
    /** Pair filtered cards with the total of all accounts owned by this customer. */
    public record Overview(List<AccountResponse> items, long totalBalanceCents) {}

    /** Create a zero-opening active account using only the authenticated customer's identity.
     * Raises: ApiException for missing identity, invalid labels or exhausted identifier retries.
     */
    @Transactional
    public AccountResponse create(UserResponse user, CreateAccountRequest request) {
        requireOwner(user == null ? null : user.id());
        if (request == null || !validator.validate(request).isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the account label.",
                    Map.of("label", "Use an account label of 1–40 characters."));
        }
        for (int attempt = 0; attempt < 10; attempt++) {
            String id = identifiers.get();
            if (accounts.insertNew(id, user.id(), user.id().toString(), user.name(), request.label()) == 1) {
                return detail(user.id(), id);
            }
        }
        throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ACCOUNT_CREATION_UNAVAILABLE",
                "Unable to create an account right now. Try again.", Map.of());
    }

    /** Return owned cards; filtering never changes the customer's overall total.
     * Raises: ApiException for missing ownership or unsupported filters.
     */
    public Overview list(UUID ownerId, String q, String status) {
        requireOwner(ownerId);
        String search = q == null ? "" : q.trim().toLowerCase(Locale.ROOT);
        String state = status == null ? "" : status.trim().toUpperCase(Locale.ROOT);
        if (search.length() > 100 || (!state.isEmpty() && !Set.of("ACTIVE", "FROZEN").contains(state))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the account filters.",
                    Map.of(search.length() > 100 ? "q" : "status", search.length() > 100 ? "Use at most 100 characters." : "Choose ACTIVE or FROZEN."));
        }
        List<Account> owned = accounts.findByOwnerIdOrderByIdAsc(ownerId);
        long total = owned.stream().mapToLong(Account::getBalanceCents).reduce(0, Math::addExact);
        var items = owned.stream().filter(a -> state.isEmpty() || state.equals(a.getStatus()))
                .filter(a -> search.isEmpty() || List.of(a.getId(), a.getLabel(), a.getCustomerName()).stream()
                        .anyMatch(value -> value.toLowerCase(Locale.ROOT).contains(search)))
                .map(AccountResponse::from).toList();
        return new Overview(items, total);
    }
    /** Return one owned account with the same safe denial for unknown and foreign IDs. */
    public AccountResponse detail(UUID ownerId, String id) {
        requireOwner(ownerId);
        if (id == null) throw notFound();
        return accounts.findByIdAndOwnerId(id, ownerId).map(AccountResponse::from).orElseThrow(AccountService::notFound);
    }
    /** Deny direct service calls without server-derived ownership. */
    private static void requireOwner(UUID ownerId) {
        if (ownerId == null) throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Sign in to continue.", Map.of());
    }
    /** Avoid revealing whether an account exists under a different customer. */
    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Account not found.", Map.of());
    }
}
