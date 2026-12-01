package com.ledger.transactions;

import com.ledger.auth.AuthService;
import com.ledger.common.ErrorHandler;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Expose owned history separately from posting business logic. */
@RestController
@RequestMapping("/api/v1/transactions")
public class HistoryController {
    private final HistoryService history;
    /** Delegate validation and ownership to the statement service. */
    public HistoryController(HistoryService history) { this.history = history; }
    /** Read only the bearer identity's legs, never client-supplied ownership hints. */
    @GetMapping
    public HistoryService.HistoryPage list(@AuthenticationPrincipal AuthService.Identity identity,
            @RequestParam(defaultValue = "") String accountId,
            @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "") String type,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return history.list(identity == null ? null : identity.user().id(), accountId, q, type, page, size);
    }

    /** Map malformed numeric query parameters to safe field-level validation errors. */
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ErrorHandler.ErrorResponse> malformedPage(MethodArgumentTypeMismatchException failure) {
        return ResponseEntity.badRequest().body(new ErrorHandler.ErrorResponse("VALIDATION_ERROR",
                "Check the activity filters.", Map.of(failure.getName(), "Use a valid integer.")));
    }
}
