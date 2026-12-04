package com.ledger.demo;

import com.ledger.auth.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import static org.assertj.core.api.Assertions.*;

/** Prove reset guardrails and preservation of independently registered customers. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@ActiveProfiles("test")
class DemoResetTest {
    @Autowired DemoReset reset;
    @Autowired DemoSeeder seeder;
    @Autowired RegistrationService users;
    @Autowired JdbcTemplate jdbc;

    /** Reject unconfirmed or online reset before any destructive operation. */
    @Test void rejectsUnconfirmedOnlineReset() {
        assertThatThrownBy(() -> reset.run(new DefaultApplicationArguments("--reset-demo")))
                .isInstanceOf(IllegalStateException.class);
    }

    /** Restore original demo rows while retaining unrelated users and data. */
    @Test void preservesIndependentCustomerAndRestoresOriginalDemo() throws Exception {
        try (var a = new ClassPathResource("seed/accounts.dat").getInputStream();
             var j = new ClassPathResource("seed/transactions.dat").getInputStream()) {
            seeder.seed(new String(a.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8),
                    new String(j.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
        }
        var independent = users.register(new RegistrationRequest("Independent", UUID.randomUUID() + "@example.com", "LedgerDemo!2026"));
        jdbc.update("update accounts set balance_cents=123 where id='A1001'");
        reset.reset();
        assertThat(jdbc.queryForObject("select count(*) from users where id=?", Integer.class, independent.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select balance_cents from accounts where id='A1001'", Long.class)).isEqualTo(100000L);
        assertThat(jdbc.queryForObject("select count(*) from journal where account_id in ('A1001','A1002','A1003','A1004','A1005')", Integer.class)).isEqualTo(8);
    }
}
