package com.ledger.demo;

import com.ledger.identity.PasswordHasher;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Import original fixtures atomically once; never repair or reset already imported financial state. */
@Service
public class SeedService {
    private static final long MAX = 999999999999L;
    private final JdbcTemplate jdbc;
    private final PasswordHasher passwords;
    private final Path directory;
    private final boolean enabled;
    private final String email;
    private final String password;

    /** Bind pooled persistence and configurable demonstration settings. */
    public SeedService(JdbcTemplate jdbc, PasswordHasher passwords,
        @Value("${ledger.seed-dir:../seed}") String directory,
        @Value("${ledger.seed-enabled:true}") boolean enabled,
        @Value("${ledger.demo-email:demo@ledger.example}") String email,
        @Value("${ledger.demo-password:LedgerDemo!2026}") String password) {
        this.jdbc = jdbc;
        this.passwords = passwords;
        this.directory = Path.of(directory);
        this.enabled = enabled;
        this.email = email;
        this.password = password;
    }

    /** Seed only after application initialization, including Flyway, has succeeded. */
    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void startup() { if (enabled) importFrom(directory); }

    /** Validate the complete files before any write, serialize startup races, and reject changed imports.
     * Notes: A stored digest means the original import is complete; live balances are never replayed again.
     */
    @Transactional
    public void importFrom(Path source) { importValidated(source, false); }

    /** Restore only the two verified demonstration identities in the same transaction as replay. */
    @Transactional
    public void restoreDemo(Path source) { importValidated(source, true); }

    /** Fully validate before deletion and share the transaction-scoped import/reset lock. */
    private void importValidated(Path source, boolean reset) {
        String accountsText = read(source.resolve("accounts.dat"));
        String journalText = read(source.resolve("transactions.dat"));
        var accounts = new LinkedHashMap<String, SeedAccount>();
        var balances = new HashMap<String, Long>();
        List<String> accountLines = lines(accountsText, 100, false);
        List<String> journalLines = lines(journalText, 10000, true);
        for (String line : accountLines) {
            String[] f = fields(line);
            require(f[0].matches("A[0-9]{4}") && f[1].matches("C[0-9]{4}"));
            require(!f[2].isBlank() && f[2].length() <= 40 && f[2].chars().noneMatch(Character::isISOControl));
            require(f[3].equals("ACTIVE") || f[3].equals("FROZEN"));
            long opening = cents(f[4], false);
            require(accounts.putIfAbsent(f[0], new SeedAccount(f[0], f[1], f[2], f[3], opening)) == null);
            balances.put(f[0], opening);
        }
        var journal = new ArrayList<SeedEntry>();
        var references = new HashSet<String>();
        for (String line : journalLines) {
            String[] f = fields(line);
            require(f[0].matches("[A-Za-z0-9_-]{1,24}") && references.add(f[0]));
            require(accounts.containsKey(f[1]));
            require(f[2].equals("DEPOSIT") || f[2].equals("WITHDRAW"));
            long amount = cents(f[3], true);
            require(f[4].matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"));
            LocalDate date;
            try { date = LocalDate.parse(f[4]); } catch (RuntimeException failure) { throw invalid(); }
            require(date.getYear() >= 1);
            long balance = balances.get(f[1]) + (f[2].equals("DEPOSIT") ? amount : -amount);
            require(balance >= 0 && balance <= MAX);
            balances.put(f[1], balance);
            journal.add(new SeedEntry(f[0], f[1], f[2], amount, date));
        }
        require(email != null && email.matches("[^\\s@]+@[^\\s@]+[.][^\\s@]+") && email.length() <= 254
            && email.equals(email.trim().toLowerCase(Locale.ROOT)) && !email.equals("other@ledger.example"));
        require(password != null && !password.isBlank() && password.length() >= 12 && password.length() <= 128);
        String digest = digest(accountsText + "\u0000" + journalText);
        jdbc.execute("SELECT pg_advisory_xact_lock(763204821)");
        var previous = jdbc.queryForList("SELECT digest FROM ledger_seed_imports WHERE source = 'legacy-v1'", String.class);
        if (!previous.isEmpty()) {
            if (!previous.getFirst().equals(digest)) throw new IllegalStateException("Seed fixtures changed after import; explicit operator review is required");
            if (!reset) return;
        }
        if (reset && previous.isEmpty()) throw new IllegalStateException("A completed original demo import is required before reset");
        UUID owner = demoUser(email, "Ledger Demo");
        UUID other = demoUser("other@ledger.example", "Independent Demo");
        if (reset) {
            // A collision belongs to its customer: never remove it to make room for demo replay.
            for (String id : accounts.keySet()) checkAccountOwner(id, owner);
            checkAccountOwner("DEMO-OTHER", other);
            for (SeedEntry entry : journal) {
                var owners = jdbc.queryForList("SELECT owner_id FROM transactions WHERE reference = ?", UUID.class, entry.reference());
                if (!owners.isEmpty() && !owners.getFirst().equals(owner)) throw new IllegalStateException("Seed reference belongs to an unrelated customer");
            }
            jdbc.update("DELETE FROM sessions WHERE user_id IN (?, ?)", owner, other);
            jdbc.update("DELETE FROM transactions WHERE owner_id IN (?, ?)", owner, other);
            jdbc.update("DELETE FROM accounts WHERE owner_id IN (?, ?)", owner, other);
            jdbc.update("DELETE FROM ledger_seed_imports WHERE source = 'legacy-v1'");
        }
        for (SeedAccount account : accounts.values()) {
            jdbc.update("INSERT INTO accounts(id, owner_id, name, customer_id, customer_name, status, opening_balance, balance) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                account.id(), owner, account.name() + " account", account.customerId(), account.name(), account.status(),
                money(account.opening()), money(balances.get(account.id())));
        }
        jdbc.update("INSERT INTO accounts(id, owner_id, name, customer_id, customer_name, status, opening_balance, balance) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 0.00, 0.00)",
            "DEMO-OTHER", other, "Independent account", "DEMO-OTHER", "Independent Demo");
        for (SeedEntry entry : journal) {
            jdbc.update("INSERT INTO transactions(id, owner_id, account_id, reference, type, amount, date) VALUES (?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), owner, entry.accountId(), entry.reference(), entry.type(), money(entry.amount()), java.sql.Date.valueOf(entry.date()));
        }
        jdbc.update("INSERT INTO ledger_seed_imports(source, digest) VALUES ('legacy-v1', ?)", digest);
    }

    /** Refuse replacement of a globally identified account owned by somebody else. */
    private void checkAccountOwner(String id, UUID owner) {
        var owners = jdbc.queryForList("SELECT owner_id FROM accounts WHERE id = ?", UUID.class, id);
        if (!owners.isEmpty() && !owners.getFirst().equals(owner)) throw new IllegalStateException("Seed account belongs to an unrelated customer");
    }

    /** Reuse only matching demo credentials, avoiding takeover of an existing registered address. */
    private UUID demoUser(String address, String name) {
        var existing = jdbc.queryForList("SELECT id, password_hash FROM users WHERE email = ?", address);
        if (!existing.isEmpty()) {
            if (!passwords.matches(password, (String) existing.getFirst().get("password_hash"))) {
                throw new IllegalStateException("Demo email is already registered with different credentials");
            }
            return (UUID) existing.getFirst().get("id");
        }
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO users(id, name, email, password_hash) VALUES (?, ?, ?, ?)", id, name, address, passwords.hash(password));
        return id;
    }

    /** Read UTF-8 input without modifying the original fixture files. */
    private static String read(Path file) {
        try { return Files.readString(file, StandardCharsets.UTF_8); }
        catch (IOException failure) { throw new IllegalStateException("Seed files are missing or unreadable", failure); }
    }

    /** Bound record counts and reject unterminated journals or blank records. */
    private static List<String> lines(String text, int maximum, boolean allowEmpty) {
        require(text.isEmpty() ? allowEmpty : text.endsWith("\n"));
        List<String> result = text.lines().toList();
        require(result.size() <= maximum && (allowEmpty || !result.isEmpty()));
        return result;
    }

    /** Require exactly five fields, preserving every original value. */
    private static String[] fields(String line) {
        String[] result = line.split("\\|", -1);
        require(result.length == 5);
        return result;
    }

    /** Parse bounded unsigned integer cents without floating-point conversion. */
    private static long cents(String text, boolean positive) {
        require(text.matches("[0-9]{1,12}"));
        long result = Long.parseLong(text);
        require(result <= MAX && (!positive || result > 0));
        return result;
    }

    /** Convert cents to an exact two-place database decimal. */
    private static BigDecimal money(long cents) { return BigDecimal.valueOf(cents, 2); }

    /** Fingerprint both complete fixture contents so subsequent boots cannot silently change history. */
    private static String digest(String text) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException failure) { throw new IllegalStateException("Required digest unavailable", failure); }
    }

    /** Reject malformed external input with no record values or credentials in diagnostics. */
    private static void require(boolean valid) { if (!valid) throw invalid(); }
    /** Produce consistent fail-closed import feedback. */
    private static IllegalStateException invalid() { return new IllegalStateException("Seed fixture validation failed; no data was imported"); }
    /** Retain validated account opening data internally. */
    private record SeedAccount(String id, String customerId, String name, String status, long opening) {}
    /** Retain validated historical entries in physical replay order. */
    private record SeedEntry(String reference, String accountId, String type, long amount, LocalDate date) {}
}
