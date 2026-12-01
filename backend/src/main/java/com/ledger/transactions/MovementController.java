package com.ledger.transactions;

import com.ledger.identity.AuthFilter;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Expose only posting creation; history and transfers are separate future slices. */
@RestController
@RequestMapping("/api/v1/transactions")
public class MovementController {
    private final MovementService service;
    /** Bind the atomic posting use case. */
    public MovementController(MovementService service) { this.service = service; }
    /** Obtain authority exclusively from the authenticated filter, never from JSON. */
    @PostMapping
    public ResponseEntity<Movement> post(@RequestAttribute(AuthFilter.OWNER_ATTRIBUTE) UUID owner,
        @RequestBody MovementRequest request) {
        var posting = service.post(owner, request);
        return ResponseEntity.status(posting.replay() ? 200 : 201).body(posting.movement());
    }
}
