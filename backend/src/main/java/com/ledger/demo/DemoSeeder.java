package com.ledger.demo;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.*;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Import the approved demo once, atomically, without resetting subsequent ledger state. */
@Component
public class DemoSeeder implements ApplicationRunner {
    private static final long MAX_CENTS = 999999999999L;
    private static final String IMPORT_NAME = "original-ledger-demo";
    private static final List<String> EMAILS = List.of("asha@example.com", "ben@example.com", "carlos@example.com", "dina@example.com", "emma@example.com");
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;
    private final Environment env;
    private final TransactionTemplate transaction;

    /** Inject the real database and its transaction manager; never use a local persistence substitute. */
    public DemoSeeder(JdbcTemplate jdbc, PasswordEncoder passwords, Environment env, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.passwords = passwords;
        this.env = env;
        this.transaction = new TransactionTemplate(manager);
    }
    /** Run only when the operator explicitly enables demo import. */
    @Override public void run(ApplicationArguments arguments) {
        if (env.getProperty("ledger.seed-on-startup", Boolean.class, false)) {
            seed(read("accounts.dat"), read("transactions.dat"));
        }
    }
    /** Read the immutable packaged fixture using its declared encoding. */
    private static String read(String name) {
        try (var stream = new ClassPathResource("seed/" + name).getInputStream()) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot read packaged demo fixtures.", failure);
        }
    }
    /** Hold validated opening metadata and its replayed current balance. */
    private record Opening(String id, String customerId, String name, String status, long cents, long balance) {}
    /** Hold an original journal leg in physical fixture order. */
    private record Leg(String reference, String accountId, String type, long cents, LocalDate date, long balanceAfter) {}

    /** Validate all fixture records before any insert and commit the import marker with its rows.
     * Args: accountText and journalText are complete UTF-8 fixture contents.
     * Raises: IllegalStateException for invalid fixtures, conflicting existing data or invalid demo configuration.
     */
    public void seed(String accountText, String journalText) {
        var openings = new LinkedHashMap<String, Opening>();
        var legs = new ArrayList<Leg>();
        try {
            String[] rows = lines(accountText);
            if (rows.length != 5) throw new IllegalArgumentException();
            List<String> names = List.of("Asha Rao", "Ben Carter", "Carlos Silva", "Dina Patel", "Emma Wilson");
            long[] expectedOpenings = {100000, 250000, 75000, 500000, 0};
            for (int i = 0; i < rows.length; i++) {
                String[] fields = rows[i].split("\\|", -1);
                if (fields.length != 5 || !fields[0].equals("A100" + (i + 1)) || !fields[1].equals("C100" + (i + 1))
                        || !fields[2].equals(names.get(i)) || !fields[3].equals(i == 3 ? "FROZEN" : "ACTIVE")) throw new IllegalArgumentException();
                long cents = cents(fields[4], false);
                if (cents != expectedOpenings[i]) throw new IllegalArgumentException();
                openings.put(fields[0], new Opening(fields[0], fields[1], fields[2], fields[3], cents, cents));
            }
            String[] journals = lines(journalText);
            if (journals.length != 8) throw new IllegalArgumentException();
            String[] accountIds = {"A1001", "A1001", "A1002", "A1002", "A1003", "A1003", "A1004", "A1004"};
            long[] amounts = {20000, 20000, 50000, 25000, 10000, 5000, 10000, 10000};
            String[] dates = {"2026-11-01", "2026-11-02", "2026-11-01", "2026-11-03", "2026-11-02", "2026-11-04", "2026-11-01", "2026-11-02"};
            for (int i = 0; i < journals.length; i++) {
                String[] fields = journals[i].split("\\|", -1);
                String type = i % 2 == 0 ? "DEPOSIT" : "WITHDRAW";
                if (fields.length != 5 || !fields[0].equals("SEED-00" + (i + 1)) || !fields[1].equals(accountIds[i])
                        || !fields[2].equals(type) || !fields[4].equals(dates[i])) throw new IllegalArgumentException();
                long amount = cents(fields[3], true);
                if (amount != amounts[i]) throw new IllegalArgumentException();
                Opening opening = openings.get(fields[1]);
                long balance = Math.addExact(opening.balance(), type.equals("DEPOSIT") ? amount : -amount);
                if (balance < 0 || balance > MAX_CENTS) throw new IllegalArgumentException();
                // A frozen current state does not invalidate its already-completed original history.
                openings.put(opening.id(), new Opening(opening.id(), opening.customerId(), opening.name(), opening.status(), opening.cents(), balance));
                legs.add(new Leg(fields[0], fields[1], type, amount, LocalDate.parse(fields[4]), balance));
            }
        } catch (RuntimeException failure) {
            throw new IllegalStateException("Demo fixtures do not match the approved original ledger.", failure);
        }
        String password = env.getProperty("ledger.demo-password", "LedgerDemo!2026");
        if (password.isBlank() || password.length() < 12 || password.length() > 72 || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalStateException("Demo password must contain 12–72 characters and at most 72 UTF-8 bytes.");
        }
        String digest = digest(String.join("\n", lines(accountText)) + "\n" + String.join("\n", lines(journalText)));
        transaction.executeWithoutResult(status -> {
            // Serialize concurrent boots before checking the durable natural import key.
            jdbc.execute("select pg_advisory_xact_lock(734103)");
            List<String> imports = jdbc.queryForList("select digest from demo_imports where name=?", String.class, IMPORT_NAME);
            if (!imports.isEmpty()) {
                if (!imports.getFirst().equals(digest)) throw new IllegalStateException("Demo import digest changed; no data was reset.");
                return;
            }
            // Never adopt an independently registered identity, or guess ownership of existing accounts.
            for (String email : EMAILS) {
                if (jdbc.queryForObject("select count(*) from users where email=?", Integer.class, email) != 0) {
                    throw new IllegalStateException("Demo identity already exists without a completed import; no data was changed.");
                }
            }
            for (String id : List.of("A1001", "A1002", "A1003", "A1004", "A1005", "ASHA-SAVINGS")) {
                if (jdbc.queryForObject("select count(*) from accounts where id=?", Integer.class, id) != 0) throw new IllegalStateException("Demo account conflicts with existing data.");
            }
            for (Leg leg : legs) {
                if (jdbc.queryForObject("select count(*) from operations where reference=?", Integer.class, leg.reference()) != 0) throw new IllegalStateException("Demo reference conflicts with existing data.");
            }
            Map<String, UUID> owners = new HashMap<>();
            int index = 0;
            for (Opening opening : openings.values()) {
                UUID owner = UUID.randomUUID();
                jdbc.update("insert into users(id,name,email,password_hash) values (?,?,?,?)", owner, opening.name(), EMAILS.get(index++), passwords.encode(password));
                owners.put(opening.id(), owner);
                jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values (?,?,?,?,?,?,?,?)",
                        opening.id(), owner, opening.customerId(), opening.name(), "Original account", opening.status(), opening.cents(), opening.balance());
            }
            jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values (?,?,?,?,?,'ACTIVE',0,0)",
                    "ASHA-SAVINGS", owners.get("A1001"), "C1001", "Asha Rao", "Separate demo savings");
            for (Leg leg : legs) {
                UUID operation = UUID.randomUUID();
                UUID owner = owners.get(leg.accountId());
                jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,?,?,?,true)", operation, owner, leg.reference(), leg.type());
                jdbc.update("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,?,?,?,?,?)",
                        operation, owner, leg.accountId(), leg.type(), leg.cents(), java.sql.Date.valueOf(leg.date()), leg.balanceAfter());
            }
            jdbc.update("insert into demo_imports(name,digest) values (?,?)", IMPORT_NAME, digest);
        });
    }
    /** Reject missing content and preserve physical record order. */
    private static String[] lines(String text) {
        if (text == null || text.isBlank()) throw new IllegalArgumentException("Missing fixture.");
        return text.stripTrailing().split("\\R", -1);
    }
    /** Parse canonical integer cents without rounding or coercion. */
    private static long cents(String text, boolean positive) {
        if (!text.matches("0|[1-9][0-9]{0,11}")) throw new IllegalArgumentException();
        long value = Long.parseLong(text);
        if (value > MAX_CENTS || (positive && value == 0)) throw new IllegalArgumentException();
        return value;
    }
    /** Fingerprint validated inputs independently of newline convention. */
    private static String digest(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException("Required digest algorithm is unavailable.", failure);
        }
    }
}
