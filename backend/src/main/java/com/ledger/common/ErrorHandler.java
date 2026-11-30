package com.ledger.common;

import java.util.Map;
import java.util.TreeMap;
import org.springframework.http.ResponseEntity;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;

/** Keep HTTP errors structured and free of internal exception details. */
@RestControllerAdvice
public class ErrorHandler {
    /** Represent errors with the exact shared frontend contract. */
    public record ErrorResponse(String code, String message, Map<String, String> fields) {}
    /** Return the safe rejection supplied by business logic. */
    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ErrorResponse> business(ApiException ex) {
        return ResponseEntity.status(ex.getStatus()).body(new ErrorResponse(ex.getCode(), ex.getMessage(), ex.getFields()));
    }
    /** Associate bean-validation corrections with their input fields. */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> validation(MethodArgumentNotValidException ex) {
        var fields = new TreeMap<String, String>();
        ex.getBindingResult().getFieldErrors().forEach(e -> fields.put(e.getField(), e.getDefaultMessage()));
        return ResponseEntity.badRequest().body(new ErrorResponse("VALIDATION_ERROR", "Check the highlighted fields.", fields));
    }
    /** Reject malformed, missing or mistyped JSON without echoing the body. */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ErrorResponse> malformed(HttpMessageNotReadableException ex) {
        return ResponseEntity.badRequest().body(new ErrorResponse("INVALID_JSON", "Provide a valid registration JSON object.", Map.of()));
    }
    /** Fail safely on unexpected failures without exposing SQL or secrets. */
    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> unexpected(Exception ex) {
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new ErrorResponse("INTERNAL_ERROR", "Unable to complete the request. Try again later.", Map.of()));
    }
}
