package com.ledger;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/** Boot the independent Ledger REST service. */
@SpringBootApplication
public class Application {
    /** Start the service; datasource provisioning precedes migration initialization. */
    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }
}
