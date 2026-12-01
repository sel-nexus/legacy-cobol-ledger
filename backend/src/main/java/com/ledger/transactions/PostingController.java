package com.ledger.transactions;

import com.ledger.auth.AuthService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/** Expose posting only under the server-authenticated bearer identity. */
@RestController
@RequestMapping("/api/v1/transactions")
public class PostingController {
    private final PostingService posting;
    /** Delegate money, ownership and retry decisions to the transactional service. */
    public PostingController(PostingService posting) { this.posting = posting; }
    /** Return the original created response for both first submission and identical replay. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public PostingService.Result post(@AuthenticationPrincipal AuthService.Identity identity,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @Valid @RequestBody PostingRequest request) {
        return posting.post(identity == null ? null : identity.user().id(), key, request);
    }
}
