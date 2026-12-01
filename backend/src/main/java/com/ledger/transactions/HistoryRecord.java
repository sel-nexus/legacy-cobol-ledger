package com.ledger.transactions;

import java.time.LocalDate;
import java.util.UUID;

/** Expose journal facts only, excluding owner, request fingerprints and saved payloads. */
public record HistoryRecord(UUID id, LocalDate date, String type, String amount, String reference,
    String status, String accountId, String destinationId) {}
