package com.ledger.config;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

/** Map expected registration failures to safe, consistent API responses. */
@RestControllerAdvice
public class ApiErrors {
    /** Carry safe feedback without rejected values, passwords or SQL diagnostics. */
    public record ErrorResponse(String message, Map<String, String> errors) {}

    /** Associate bean validation failures with their input fields. */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> validation(MethodArgumentNotValidException exception) {
        Map<String, String> errors = new LinkedHashMap<>();
        exception.getBindingResult().getFieldErrors().forEach(error ->
            errors.putIfAbsent(error.getField(), error.getDefaultMessage()));
        return ResponseEntity.badRequest().body(new ErrorResponse("Check your registration details", errors));
    }

    /** Reject malformed JSON and invalid service inputs without reflecting submitted values. */
    @ExceptionHandler({HttpMessageNotReadableException.class, IllegalArgumentException.class})
    public ResponseEntity<ErrorResponse> invalid(Exception exception) {
        return ResponseEntity.badRequest().body(new ErrorResponse("Enter valid registration details", Map.of()));
    }

    /** Map the database uniqueness race to the same conflict as the service precheck. */
    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<ErrorResponse> conflict(DataIntegrityViolationException exception) {
        return ResponseEntity.status(409).body(new ErrorResponse("This email is already registered", Map.of("email", "This email is already registered")));
    }

    /** Preserve intentional HTTP rejection codes and safe business feedback. */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<ErrorResponse> status(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode())
            .body(new ErrorResponse(exception.getReason(), (exception.getStatusCode().value() == 409 && "This email is already registered".equals(exception.getReason()) ? Map.of("email", "This email is already registered") : Map.of())));
    }
}
