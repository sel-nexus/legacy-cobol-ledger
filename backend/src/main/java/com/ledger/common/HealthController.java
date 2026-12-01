package com.ledger.common;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Serve liveness without querying personal data or the database. */
@RestController
public class HealthController {
    /** Confirm the API process is up. */
    @GetMapping("/api/health")
    public Map<String, String> health() { return Map.of("status", "UP"); }
}
