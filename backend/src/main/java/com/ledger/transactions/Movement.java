package com.ledger.transactions;

import java.time.LocalDate;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/** Save the original posting outcome for exact, durable retries and future history. */
public record Movement(UUID id, String accountId, String type, String amount, String reference,
    String status, LocalDate date, Instant createdAt, Map<String, String> balances, String destinationId) {
    /** Preserve existing posting result construction and legacy saved responses. */
    public Movement(UUID id, String accountId, String type, String amount, String reference,
        String status, LocalDate date, Instant createdAt, Map<String, String> balances) {
        this(id, accountId, type, amount, reference, status, date, createdAt, balances, null);
    }
}
