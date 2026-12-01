package com.ledger.transfers;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.accounts.AccountService.AccountResponse;
import com.ledger.common.ApiException;
import com.ledger.transactions.LedgerRepository;
import com.ledger.transactions.PostingService;
import com.ledger.transactions.PostingService.Leg;
import com.ledger.transactions.PostingService.Result;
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

/** Commit two owned balances and linked journal legs atomically with durable replay. */
@Service
public class TransferService {
    private final LedgerRepository ledger;
    private final ObjectMapper json;
    private final Validator validator;

    /** Inject the same transaction-bound repository and serializer used by postings. */
    public TransferService(LedgerRepository ledger, ObjectMapper json, Validator validator) {
        this.ledger = ledger;
        this.json = json;
        this.validator = validator;
    }

    /** Transfer once or return the original result for the same owner/key/exact body.
     * Raises: ApiException for validation, missing owned accounts, or business conflicts.
     * Notes: Lock the shared key first, then both accounts in identifier order. Any failure rolls all writes back.
     */
    @Transactional
    public Result transfer(UUID owner, String keyText, TransferRequest request) {
        if (owner == null) throw error(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Sign in to continue.");
        UUID key = key(keyText);
        if (request == null) throw error(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Provide a transfer request.");
        var fields = new TreeMap<String, String>();
        validator.validate(request).forEach(v -> fields.put(v.getPropertyPath().toString(), v.getMessage()));
        if (!fields.isEmpty()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Check the highlighted fields.", fields);
        if (request.sourceAccountId().equals(request.destinationAccountId())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "IDENTICAL_ACCOUNTS", "Choose two distinct owned accounts.", Map.of("destinationAccountId", "Choose a different destination account."));
        }
        long cents = new BigDecimal(request.amount()).movePointRight(2).longValueExact();
        if (cents < 1 || cents > PostingService.MAX_CENTS) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_AMOUNT", "Use a positive amount within the ledger limit.", Map.of("amount", "Use 0.01–9999999999.99 units."));
        }
        // The discriminator and transfer field names cannot collide with legacy posting fingerprints.
        String fingerprint = HexFormat.of().formatHex(digest("TRANSFER:" + encode(request)));
        ledger.lockKey(ByteBuffer.wrap(digest(owner + ":" + key)).getLong());
        var saved = ledger.saved(owner, key);
        if (saved.isPresent()) {
            if (!saved.get().fingerprint().equals(fingerprint)) throw error(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "This retry key was used for a different request.");
            try { return json.readValue(saved.get().result(), Result.class); }
            catch (JsonProcessingException failure) { throw new IllegalStateException("Stored transfer response is unreadable.", failure); }
        }
        String first = request.sourceAccountId().compareTo(request.destinationAccountId()) < 0 ? request.sourceAccountId() : request.destinationAccountId();
        String second = first.equals(request.sourceAccountId()) ? request.destinationAccountId() : request.sourceAccountId();
        var a = ledger.lockAccount(owner, first).orElseThrow(() -> error(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Account not found."));
        var b = ledger.lockAccount(owner, second).orElseThrow(() -> error(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Account not found."));
        var source = a.id().equals(request.sourceAccountId()) ? a : b;
        var destination = a.id().equals(request.destinationAccountId()) ? a : b;
        if (!source.status().equals("ACTIVE") || !destination.status().equals("ACTIVE")) throw error(HttpStatus.CONFLICT, "ACCOUNT_FROZEN", "Frozen accounts cannot send or receive transfers.");
        if (cents > source.balanceCents()) throw error(HttpStatus.CONFLICT, "INSUFFICIENT_FUNDS", "Insufficient funds for this transfer.");
        if (cents > PostingService.MAX_CENTS - destination.balanceCents()) throw error(HttpStatus.CONFLICT, "BALANCE_LIMIT", "This transfer would exceed the destination balance limit.");
        UUID operation = UUID.randomUUID();
        if (!ledger.insertOperation(operation, owner, key, request.reference(), "TRANSFER", fingerprint)) throw error(HttpStatus.CONFLICT, "DUPLICATE_REFERENCE", "This reference has already been used.");
        long sourceBalance = source.balanceCents() - cents;
        long destinationBalance = destination.balanceCents() + cents;
        ledger.balance(owner, source.id(), sourceBalance);
        ledger.balance(owner, destination.id(), destinationBalance);
        LocalDate date = LocalDate.now(ZoneOffset.UTC);
        long out = ledger.journal(operation, owner, source.id(), "TRANSFER_OUT", cents, date, sourceBalance);
        long in = ledger.journal(operation, owner, destination.id(), "TRANSFER_IN", cents, date, destinationBalance);
        var result = new Result(request.reference(), List.of(
                new Leg(out, source.id(), "TRANSFER_OUT", cents, request.reference(), date, "COMPLETED", sourceBalance),
                new Leg(in, destination.id(), "TRANSFER_IN", cents, request.reference(), date, "COMPLETED", destinationBalance)),
                List.of(updated(source, sourceBalance), updated(destination, destinationBalance)));
        ledger.result(operation, encode(result));
        return result;
    }

    /** Preserve account metadata while replacing only the committed balance. */
    private static AccountResponse updated(AccountResponse account, long balance) {
        return new AccountResponse(account.id(), account.label(), account.customerName(), account.status(), account.openingCents(), balance);
    }
    /** Require a complete unpadded UUID rather than accepting abbreviated identities. */
    private static UUID key(String text) {
        if (text == null || !text.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_IDEMPOTENCY_KEY", "Provide a UUID Idempotency-Key.", Map.of("idempotencyKey", "Use a UUID retry key."));
        }
        return UUID.fromString(text);
    }
    /** Encode exact text and durable results using the configured JSON contract. */
    private String encode(Object value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Cannot serialize transfer data.", failure); }
    }
    /** Hash text using the same advisory-lock algorithm as postings. */
    private static byte[] digest(String text) {
        try { return MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)); }
        catch (NoSuchAlgorithmException failure) { throw new IllegalStateException("Required digest unavailable.", failure); }
    }
    /** Expose business failures without database details. */
    private static ApiException error(HttpStatus status, String code, String message) {
        return new ApiException(status, code, message, Map.of());
    }
}
