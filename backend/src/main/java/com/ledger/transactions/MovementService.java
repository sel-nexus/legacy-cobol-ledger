package com.ledger.transactions;

import com.ledger.accounts.AccountRepository;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Apply exact deposits, withdrawals and transfers and journal them atomically with durable deduplication. */
@Service
public class MovementService {
    private static final BigDecimal MAX = new BigDecimal("9999999999.99");
    private final AccountRepository accounts;
    private final MovementRepository movements;
    /** Bind repositories that share the service transaction. */
    public MovementService(AccountRepository accounts, MovementRepository movements) {
        this.accounts = accounts; this.movements = movements;
    }
    /** Return a successful retry before current financial checks; roll back every rejected new posting. */
    @Transactional
    public Posting post(UUID owner, MovementRequest request) {
        if (owner == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue");
        if (request == null || request.requestKey() == null || request.requestKey().isBlank()
            || request.requestKey().length() > 100 || request.requestKey().indexOf('\0') >= 0) invalid("Enter a request key of 1–100 characters");
        movements.lockRequest(owner, request.requestKey());
        String hash = fingerprint(request);
        var saved = movements.find(owner, request.requestKey());
        if (saved.isPresent()) {
            if (!saved.get().hash().equals(hash)) throw new ResponseStatusException(HttpStatus.CONFLICT, "Request key was used for different posting details");
            return new Posting(saved.get().movement(), true);
        }
        if (request.accountId() == null || request.accountId().isBlank() || request.accountId().length() > 40) invalid("Choose an account");
        boolean transfer = "TRANSFER".equals(request.type());
        if (!"DEPOSIT".equals(request.type()) && !"WITHDRAW".equals(request.type()) && !transfer) invalid("Choose DEPOSIT, WITHDRAW or TRANSFER");
        if (transfer) {
            if (request.destinationId() == null || request.destinationId().isBlank() || request.destinationId().length() > 40) invalid("Choose a destination account");
            if (request.accountId().equals(request.destinationId())) invalid("Choose a destination different from the source");
        } else if (request.destinationId() != null) invalid("Destination is only allowed for transfers");
        if (request.reference() == null || !request.reference().matches("[A-Za-z0-9_-]{1,24}")) invalid("Reference must contain 1–24 ASCII letters, digits, underscores or hyphens");
        if (request.amount() == null || !request.amount().matches("[0-9]{1,10}(\\.[0-9]{1,2})?")) invalid("Enter a decimal amount with at most two fractional digits");
        BigDecimal amount = new BigDecimal(request.amount()).setScale(2);
        if (amount.signum() <= 0 || amount.compareTo(MAX) > 0) invalid("Amount must be positive and at most 9999999999.99");
        // Lock both owned rows in lexicographic ID order, independent of transfer direction.
        com.ledger.accounts.Account account;
        com.ledger.accounts.Account destination = null;
        if (transfer && request.destinationId().compareTo(request.accountId()) < 0) {
            destination = accounts.lock(owner, request.destinationId()).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Account not found"));
            account = accounts.lock(owner, request.accountId()).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Account not found"));
        } else {
            account = accounts.lock(owner, request.accountId()).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Account not found"));
            if (transfer) destination = accounts.lock(owner, request.destinationId()).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Account not found"));
        }
        if (!account.status().equals("ACTIVE")) reject("Posting rejected: account is frozen");
        if (destination != null && !destination.status().equals("ACTIVE")) reject("Posting rejected: destination account is frozen");
        BigDecimal current = new BigDecimal(account.balance());
        BigDecimal balance = "DEPOSIT".equals(request.type()) ? current.add(amount) : current.subtract(amount);
        if (balance.signum() < 0) reject("Posting rejected: insufficient funds");
        if (balance.compareTo(MAX) > 0) reject("Posting rejected: balance would exceed the ledger limit");
        BigDecimal destinationBalance = destination == null ? null : new BigDecimal(destination.balance()).add(amount);
        if (destinationBalance != null && destinationBalance.compareTo(MAX) > 0) reject("Posting rejected: destination balance would exceed the ledger limit");
        Map<String, String> balances = destination == null ? Map.of(account.id(), balance.toPlainString())
            : Map.of(account.id(), balance.toPlainString(), destination.id(), destinationBalance.toPlainString());
        Instant now = Instant.now();
        Movement movement = new Movement(UUID.randomUUID(), account.id(), request.type(), amount.toPlainString(),
            request.reference(), "SUCCESS", now.atOffset(ZoneOffset.UTC).toLocalDate(), now, balances, request.destinationId());
        accounts.updateBalance(owner, account.id(), balance);
        if (destination != null) accounts.updateBalance(owner, destination.id(), destinationBalance);
        try { movements.insert(owner, request, hash, movement); }
        catch (DataIntegrityViolationException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Reference or request key has already been used", exception);
        }
        return new Posting(movement, false);
    }
    /** Fingerprint exact text with length framing so altered representations and nulls never alias. */
    private String fingerprint(MovementRequest request) {
        StringBuilder text = new StringBuilder();
        for (String value : new String[]{request.accountId(), request.type(), request.amount(), request.reference()}) {
            text.append(value == null ? "-1:" : value.length() + ":" + value);
        }
        // Absent destination retains fingerprints of committed five-field postings.
        if (request.destinationId() != null) text.append(request.destinationId().length()).append(":").append(request.destinationId());
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.toString().getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException exception) { throw new IllegalStateException("SHA-256 unavailable", exception); }
    }
    /** Reject transport/business input without writing financial state. */
    private void invalid(String message) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }
    /** Distinguish financial rejection from malformed input. */
    private void reject(String message) { throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, message); }
    /** Keep HTTP replay status separate from the immutable saved response. */
    public record Posting(Movement movement, boolean replay) {}
}
