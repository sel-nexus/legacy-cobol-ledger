package com.ledger;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Bootstrap the standalone ledger API and its feature packages. */
@SpringBootApplication
public class LedgerApplication {
    /** Start the API with environment-driven Spring configuration. */
    public static void main(String[] args) { SpringApplication.run(LedgerApplication.class, args); }
}
