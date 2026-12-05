package com.ledger.transfers;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.ledger.transactions.PostingRequest.StrictStringDeserializer;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

/** Carry exact transfer text; never coerce numbers or booleans into money or identifiers. */
public record TransferRequest(
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,40}", message = "Choose a source account.") String sourceAccountId,
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,40}", message = "Choose a destination account.") String destinationAccountId,
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[0-9]{1,10}(\\.[0-9]{1,2})?", message = "Use a positive decimal amount with at most two decimal places.") String amount,
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,24}", message = "Use 1–24 ASCII letters, digits, underscores or hyphens.") String reference) {}
