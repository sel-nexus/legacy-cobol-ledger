package com.ledger.common;

import java.util.Map;
import org.springframework.http.HttpStatus;

/** Carry a safe public error without database or credential details. */
public class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    private final Map<String, String> fields;
    /** Describe a rejected operation for the shared error boundary. */
    public ApiException(HttpStatus status, String code, String message, Map<String, String> fields) {
        super(message);
        this.status = status;
        this.code = code;
        this.fields = Map.copyOf(fields);
    }
    /** Return the explicit HTTP rejection status. */
    public HttpStatus getStatus() { return status; }
    /** Return a machine-readable public reason. */
    public String getCode() { return code; }
    /** Return field-specific correction hints. */
    public Map<String, String> getFields() { return fields; }
}
