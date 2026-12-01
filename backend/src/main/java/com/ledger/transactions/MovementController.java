package com.ledger.transactions;

import com.ledger.identity.AuthFilter;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Expose atomic posting and private journal reads through separate services. */
@RestController
@RequestMapping("/api/v1/transactions")
public class MovementController {
    private final MovementService service;
    private final HistoryService history;
    /** Bind posting and private read use cases without sharing write logic. */
    public MovementController(MovementService service, HistoryService history) { this.service = service; this.history = history; }
    /** Read bounded private history using authority from the authentication filter. */
    @GetMapping
    public HistoryPage list(@RequestAttribute(AuthFilter.OWNER_ATTRIBUTE) UUID owner,
        @RequestParam(required = false) String accountId, @RequestParam(required = false) String query,
        @RequestParam(required = false) String type, @RequestParam(defaultValue = "0") int page,
        @RequestParam(defaultValue = "20") int size) {
        return history.list(owner, accountId, query, type, page, size);
    }
    /** Obtain authority exclusively from the authenticated filter, never from JSON. */
    @PostMapping
    public ResponseEntity<Movement> post(@RequestAttribute(AuthFilter.OWNER_ATTRIBUTE) UUID owner,
        @RequestBody MovementRequest request) {
        var posting = service.post(owner, request);
        return ResponseEntity.status(posting.replay() ? 200 : 201).body(posting.movement());
    }
}
