package com.ledger.transfers;

import com.ledger.auth.AuthService;
import com.ledger.transactions.PostingService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/** Expose transfers only under server-authenticated ownership. */
@RestController
@RequestMapping("/api/v1/transfers")
public class TransferController {
    private final TransferService transfers;
    /** Delegate atomic movement and replay decisions to the service. */
    public TransferController(TransferService transfers) { this.transfers = transfers; }
    /** Return 201 with the original confirmation on both submission and identical replay. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public PostingService.Result transfer(@AuthenticationPrincipal AuthService.Identity identity,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @Valid @RequestBody TransferRequest request) {
        return transfers.transfer(identity == null ? null : identity.user().id(), key, request);
    }
}
