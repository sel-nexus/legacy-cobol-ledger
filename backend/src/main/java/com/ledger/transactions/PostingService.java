package com.ledger.transactions;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.accounts.AccountService.AccountResponse;
import com.ledger.common.ApiException;
import jakarta.validation.Validator;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Commit a retry-safe movement, balance and journal as one atomic transaction. */
@Service
public class PostingService {
    public static final long MAX_CENTS = 999999999999L;
    private final LedgerRepository ledger;
    private final ObjectMapper json;
    private final Validator validator;
    /** Inject durable persistence, strict serialization and direct-call validation. */
    public PostingService(LedgerRepository ledger, ObjectMapper json, Validator validator) {
        this.ledger = ledger;
        this.json = json;
        this.validator = validator;
    }
    /** Expose the eventual history contract without creating a history feature. */
    public record Leg(long id, String accountId, String type, long amountCents, String reference,
                      LocalDate date, String status, long balanceAfterCents) {}
    /** Confirm the reference, created leg and updated owned snapshot immediately. */
    public record Result(String reference, List<Leg> transactions, List<AccountResponse> accounts) {}

    /** Validate and post once, or replay the original committed response.
     * Raises: ApiException for invalid identity/input, missing accounts or business conflicts.
     * Notes: Failed requests reserve neither key nor reference; any write failure rolls everything back.
     */
    @Transactional
    public Result post(UUID owner, String keyText, PostingRequest request) {
        if (owner == null) throw error(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Sign in to continue.");
        UUID key = key(keyText);
        if (request == null) throw error(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Provide a posting request.");
        var fields = new TreeMap<String, String>();
        validator.validate(request).forEach(v -> fields.put(v.getPropertyPath().toString(), v.getMessage()));
        if (!fields.isEmpty()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the highlighted fields.", fields);
        long cents = new BigDecimal(request.amount()).movePointRight(2).longValueExact();
        if (cents < 1 || cents > MAX_CENTS) throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_AMOUNT", "Use a positive amount within the ledger limit.", Map.of("amount", "Use 0.01–9999999999.99 units."));
        String fingerprint = HexFormat.of().formatHex(digest(encode(request)));
        ledger.lockKey(ByteBuffer.wrap(digest(owner + ":" + key)).getLong());
        var saved = ledger.saved(owner, key);
        if (saved.isPresent()) {
            if (!saved.get().fingerprint().equals(fingerprint)) throw error(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "This retry key was used for a different request.");
            try { return json.readValue(saved.get().result(), Result.class); }
            catch (JsonProcessingException failure) { throw new IllegalStateException("Stored posting response is unreadable.", failure); }
        }
        var account = ledger.lockAccount(owner, request.accountId()).orElseThrow(() -> error(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Account not found."));
        if (account.status().equals("FROZEN")) throw error(HttpStatus.CONFLICT, "ACCOUNT_FROZEN", "Frozen accounts cannot receive deposits or withdrawals.");
        boolean deposit = request.type().equals("DEPOSIT");
        if (!deposit && cents > account.balanceCents()) throw error(HttpStatus.CONFLICT, "INSUFFICIENT_FUNDS", "Insufficient funds for this withdrawal.");
        if (deposit && cents > MAX_CENTS - account.balanceCents()) throw error(HttpStatus.CONFLICT, "BALANCE_LIMIT", "This deposit would exceed the account balance limit.");
        UUID operation = UUID.randomUUID();
        if (!ledger.insertOperation(operation, owner, key, request, fingerprint)) throw error(HttpStatus.CONFLICT, "DUPLICATE_REFERENCE", "This reference has already been used.");
        long balance = account.balanceCents() + (deposit ? cents : -cents);
        ledger.balance(owner, account.id(), balance);
        LocalDate date = LocalDate.now(ZoneOffset.UTC);
        long sequence = ledger.journal(operation, owner, request, cents, date, balance);
        var result = new Result(request.reference(), List.of(new Leg(sequence, account.id(), request.type(), cents, request.reference(), date, "COMPLETED", balance)),
                List.of(new AccountResponse(account.id(), account.label(), account.customerName(), account.status(), account.openingCents(), balance)));
        ledger.result(operation, encode(result));
        return result;
    }
    /** Reject absent, abbreviated or padded UUID keys rather than normalizing them. */
    private static UUID key(String text) {
        if (text == null || !text.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_IDEMPOTENCY_KEY", "Provide a UUID Idempotency-Key.", Map.of("idempotencyKey", "Use a UUID retry key."));
        }
        return UUID.fromString(text);
    }
    /** Serialize stable record field order while preserving exact input text. */
    private String encode(Object value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Cannot serialize posting data.", failure); }
    }
    /** Hash request text without retaining credentials or local state. */
    private static byte[] digest(String text) {
        try { return MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)); }
        catch (NoSuchAlgorithmException failure) { throw new IllegalStateException("Required digest unavailable.", failure); }
    }
    /** Return safe public business errors without database details. */
    private static ApiException error(HttpStatus status, String code, String message) {
        return new ApiException(status, code, message, Map.of());
    }
}
