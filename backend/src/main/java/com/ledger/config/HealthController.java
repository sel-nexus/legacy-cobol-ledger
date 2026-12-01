package com.ledger.config;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Provide public liveness without revealing customer or database details. */
@RestController
public class HealthController {
    /** Return a minimal process-liveness response. */
    @GetMapping("/api/health")
    public Map<String, String> health() { return Map.of("status", "UP"); }
}
