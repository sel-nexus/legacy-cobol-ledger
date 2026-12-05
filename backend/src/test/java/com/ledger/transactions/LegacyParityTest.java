package com.ledger.transactions;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.auth.*;
import com.ledger.common.ApiException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import static org.assertj.core.api.Assertions.*;

/** Compare actual compiled COBOL outcomes and complete histories to real PostgreSQL posting. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@ActiveProfiles("test")
class LegacyParityTest {
    @Autowired PostingService posting;
    @Autowired RegistrationService registration;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;

    /** Locate the adopted tree whether Maven starts at root or backend. */
    private Path root() {
        Path cwd = Path.of("").toAbsolutePath();
        return Files.isDirectory(cwd.resolve("seed")) ? cwd : cwd.getParent();
    }
    /** Compare private oracle fixtures with independent mapped DB rows, preserving every business field. */
    @Test void realNativeActionsMatchBalancesRejectionsAndCompletePhysicalHistory() throws Exception {
        Path root = root();
        Path binary = root.resolve("bin/ledger");
        assertThat(Files.isExecutable(binary)).as("Build actual COBOL first: python scripts/demo.py build").isTrue();
        Path output = Files.createTempFile("ledger-parity-output-", ".json");
        JsonNode oracle;
        try {
            var process = new ProcessBuilder("python3", root.resolve("scripts/parity.py").toString(), "--binary", binary.toString())
                    .redirectErrorStream(true).redirectOutput(output.toFile()).start();
            if (!process.waitFor(120, TimeUnit.SECONDS)) { process.destroyForcibly(); throw new IllegalStateException("Native parity timed out"); }
            String text = Files.readString(output, StandardCharsets.UTF_8);
            assertThat(process.exitValue()).as(text).isZero();
            oracle = json.readTree(text);
        } finally { Files.deleteIfExists(output); }
        Map<String, String> ids = new HashMap<>();
        Map<String, UUID> owners = new HashMap<>();
        Map<String, String> references = new HashMap<>();
        String prefix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        for (String row : Files.readAllLines(root.resolve("seed/accounts.dat"), StandardCharsets.UTF_8)) {
            String[] f = row.split("\\|");
            var user = registration.register(new RegistrationRequest(f[2], UUID.randomUUID() + "@example.com", "ParityTest!2026"));
            String id = "ACC-" + UUID.randomUUID();
            ids.put(f[0], id); owners.put(f[0], user.id());
            jdbc.update("insert into accounts(id,owner_id,customer_id,customer_name,label,status,opening_cents,balance_cents) values (?,?,?,?,?,?,?,?)",
                    id, user.id(), f[1], f[2], "Original account", f[3], Long.parseLong(f[4]), Long.parseLong(f[4]));
        }
        for (var leg : oracle.get("initial").get("history")) {
            String old = leg.get("accountId").asText();
            String reference = prefix + "-" + leg.get("reference").asText();
            references.put(leg.get("reference").asText(), reference);
            UUID operation = UUID.randomUUID();
            jdbc.update("insert into operations(id,owner_id,reference,type,is_seed) values (?,?,?,?,true)", operation, owners.get(old), reference, leg.get("type").asText());
            jdbc.update("insert into journal(operation_id,owner_id,account_id,type,amount_cents,date,balance_after_cents) values (?,?,?,?,?,?,?)",
                    operation, owners.get(old), ids.get(old), leg.get("type").asText(), leg.get("amountCents").asLong(), java.sql.Date.valueOf(leg.get("date").asText()), leg.get("balanceAfterCents").asLong());
            jdbc.update("update accounts set balance_cents=? where id=?", leg.get("balanceAfterCents").asLong(), ids.get(old));
        }
        compare(oracle.get("initial"), ids, references);
        for (var action : oracle.get("outcomes")) {
            String old = action.get("accountId").asText();
            String reference = references.computeIfAbsent(action.get("reference").asText(), value -> prefix + "-" + value);
            var body = new PostingRequest(ids.get(old), action.get("type").asText(), action.get("amount").asText(), reference);
            if (action.get("code").asText().equals("COMPLETED")) {
                var result = posting.post(owners.get(old), UUID.randomUUID().toString(), body);
                assertThat(result.accounts().getFirst().balanceCents()).isEqualTo(action.get("balanceCents").asLong());
            } else {
                assertThatThrownBy(() -> posting.post(owners.get(old), UUID.randomUUID().toString(), body)).isInstanceOfSatisfying(ApiException.class,
                        error -> { assertThat(error.getStatus().value()).isEqualTo(409); assertThat(error.getCode()).isEqualTo(action.get("code").asText()); });
            }
            assertThat(jdbc.queryForObject("select balance_cents from accounts where id=?", Long.class, ids.get(old))).isEqualTo(action.get("balanceCents").asLong());
        }
        compare(oracle.get("final"), ids, references);
    }
    /** Compare every history field in physical sequence, allowing only isolated identity remapping. */
    private void compare(JsonNode state, Map<String, String> ids, Map<String, String> references) {
        for (var entry : ids.entrySet()) {
            assertThat(jdbc.queryForObject("select balance_cents from accounts where id=?", Long.class, entry.getValue())).isEqualTo(state.get("balances").get(entry.getKey()).asLong());
            var actual = jdbc.queryForList("select j.type,j.amount_cents,o.reference,j.date,j.status,j.balance_after_cents from journal j join operations o on o.id=j.operation_id where j.account_id=? order by j.id", entry.getValue());
            List<JsonNode> expected = new ArrayList<>();
            for (var leg : state.get("history")) if (leg.get("accountId").asText().equals(entry.getKey())) expected.add(leg);
            assertThat(actual).hasSize(expected.size());
            for (int i=0; i<expected.size(); i++) {
                var leg = expected.get(i); var row = actual.get(i);
                assertThat(row.get("type")).isEqualTo(leg.get("type").asText());
                assertThat(((Number)row.get("amount_cents")).longValue()).isEqualTo(leg.get("amountCents").asLong());
                assertThat(row.get("reference")).isEqualTo(references.get(leg.get("reference").asText()));
                assertThat(row.get("date").toString()).isEqualTo(leg.get("date").asText());
                assertThat(row.get("status")).isEqualTo(leg.get("status").asText());
                assertThat(((Number)row.get("balance_after_cents")).longValue()).isEqualTo(leg.get("balanceAfterCents").asLong());
            }
        }
    }
}
