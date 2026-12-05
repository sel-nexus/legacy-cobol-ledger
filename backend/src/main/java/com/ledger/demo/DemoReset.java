package com.ledger.demo;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Restore only explicitly confirmed demo-owned data while preserving other customers. */
@Component
public class DemoReset implements ApplicationRunner {
    private final JdbcTemplate jdbc;
    private final DemoSeeder seeder;
    private final Environment env;
    private final TransactionTemplate transaction;

    /** Inject durable data access and the validated original seeder. */
    public DemoReset(JdbcTemplate jdbc, DemoSeeder seeder, Environment env, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.seeder = seeder;
        this.env = env;
        this.transaction = new TransactionTemplate(manager);
    }

    /** Run restoration only in the dedicated offline confirmed command mode. */
    @Override public void run(ApplicationArguments args) throws Exception {
        if (!args.containsOption("reset-demo")) return;
        if (!args.containsOption("confirm-demo-reset") || !env.getProperty("ledger.demo-reset-enabled", Boolean.class, false)
                || !"none".equals(env.getProperty("spring.main.web-application-type"))) {
            throw new IllegalStateException("Demo reset requires offline mode, explicit confirmation and DEMO_RESET_ENABLED=true.");
        }
        reset();
    }

    /** Delete only marked demo owners and atomically reimport the original fixtures. */
    public void reset() throws Exception {
        String accounts;
        String journal;
        try (var a = new ClassPathResource("seed/accounts.dat").getInputStream();
             var j = new ClassPathResource("seed/transactions.dat").getInputStream()) {
            accounts = new String(a.readAllBytes(), StandardCharsets.UTF_8);
            journal = new String(j.readAllBytes(), StandardCharsets.UTF_8);
        }
        transaction.executeWithoutResult(status -> {
            jdbc.execute("select pg_advisory_xact_lock(734103)");
            if (jdbc.queryForObject("select count(*) from demo_imports where name='original-ledger-demo'", Integer.class) != 1) {
                throw new IllegalStateException("No completed demo import; refusing to infer ownership.");
            }
            List<java.util.UUID> owners = jdbc.queryForList("select distinct owner_id from accounts where id in ('A1001','A1002','A1003','A1004','A1005')", java.util.UUID.class);
            if (owners.size() != 5) throw new IllegalStateException("Incomplete demo ownership; reset refused.");
            for (var owner : owners) {
                jdbc.update("delete from journal where owner_id=?", owner);
                jdbc.update("delete from operations where owner_id=?", owner);
                jdbc.update("delete from accounts where owner_id=?", owner);
                jdbc.update("delete from sessions where user_id=?", owner);
                jdbc.update("delete from users where id=?", owner);
            }
            jdbc.update("delete from demo_imports where name='original-ledger-demo'");
            seeder.seed(accounts, journal);
        });
    }
}
