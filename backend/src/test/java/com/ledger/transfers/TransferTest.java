package com.ledger.transfers;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.accounts.*;
import com.ledger.auth.*;
import com.ledger.common.ApiException;
import com.ledger.transactions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise atomic transfers and HTTP boundaries using the actual PostgreSQL schema. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class TransferTest {
    @Autowired TransferService transfers;
    @Autowired PostingService posting;
    @Autowired AccountService accounts;
    @Autowired RegistrationService registration;
    @Autowired AuthService auth;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired MockMvc mvc;
    private static final String PASSWORD = "TransferTest!2026";

    /** Create isolated owned data without resetting shared fixtures. */
    private UserResponse user() {
        return registration.register(new RegistrationRequest("Transfer customer", UUID.randomUUID() + "@example.com", PASSWORD));
    }
    /** Establish a genuine persisted session. */
    private String bearer(UserResponse owner) { return "Bearer " + auth.login(new LoginRequest(owner.email(), PASSWORD)).token(); }
    /** Generate a unique valid business reference. */
    private String ref() { return UUID.randomUUID().toString().replace("-", "").substring(0, 24); }
    /** Generate a new deliberate intent identity. */
    private String key() { return UUID.randomUUID().toString(); }
    /** Read a committed balance independently of the response. */
    private long balance(String id) { return jdbc.queryForObject("select balance_cents from accounts where id=?", Long.class, id); }
    /** Count only this test owner's operations. */
    private int operations(UUID owner) { return jdbc.queryForObject("select count(*) from operations where owner_id=?", Integer.class, owner); }
    /** Snapshot all committed owned rows, including stored results and physical journal identities. */
    private Map<String, List<String>> ledgerState(UUID owner) {
        Map<String, List<String>> state = new LinkedHashMap<>();
        for (String table : List.of("accounts", "operations", "journal")) {
            state.put(table, jdbc.queryForList("select to_jsonb(t)::text from " + table + " t where owner_id=? order by id", String.class, owner));
        }
        return state;
    }
    /** Assert explicit safe service rejection status and code. */
    private void rejected(UUID owner, String retry, TransferRequest body, int status, String code) {
        assertThatThrownBy(() -> transfers.transfer(owner, retry, body)).isInstanceOfSatisfying(ApiException.class, failure -> {
            assertThat(failure.getStatus().value()).isEqualTo(status);
            assertThat(failure.getCode()).isEqualTo(code);
        });
    }
    /** Create a real account and fund it through the posting service. */
    private String account(UserResponse owner, String amount) {
        var account = accounts.create(owner, new CreateAccountRequest("Transfer account"));
        if (!amount.equals("0")) posting.post(owner.id(), key(), new PostingRequest(account.id(), "DEPOSIT", amount, ref()));
        return account.id();
    }
    /** Verify conservation, exact amounts, linked physical legs and both account projections. */
    @Test void transferCreatesOneOperationTwoLegsAndConservesOwnedTotal() throws Exception {
        var owner = user();
        String source = account(owner, "2"), destination = account(owner, "0");
        String token = bearer(owner), reference = ref(), retry = key();
        var body = new TransferRequest(source, destination, "0000000001.2", reference);
        String response = mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(json.writeValueAsString(body)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var result = json.readValue(response, PostingService.Result.class);
        assertThat(result.reference()).isEqualTo(reference);
        assertThat(result.accounts()).extracting(a -> a.id()).containsExactly(source, destination);
        assertThat(result.accounts()).extracting(a -> a.balanceCents()).containsExactly(80L, 120L);
        assertThat(result.transactions()).extracting(PostingService.Leg::type).containsExactly("TRANSFER_OUT", "TRANSFER_IN");
        assertThat(result.transactions()).allSatisfy(leg -> {
            assertThat(leg.amountCents()).isEqualTo(120);
            assertThat(leg.reference()).isEqualTo(reference);
            assertThat(leg.status()).isEqualTo("COMPLETED");
            assertThat(leg.date()).isNotNull();
            assertThat(jdbc.queryForObject("select balance_after_cents from journal where id=?", Long.class, leg.id())).isEqualTo(leg.balanceAfterCents());
        });
        assertThat(result.transactions()).extracting(PostingService.Leg::accountId).containsExactly(source, destination);
        assertThat(jdbc.queryForObject("select count(distinct j.operation_id) from journal j join operations o on o.id=j.operation_id where o.reference=?", Integer.class, reference)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from journal j join operations o on o.id=j.operation_id where o.reference=?", Integer.class, reference)).isEqualTo(2);
        assertThat(balance(source) + balance(destination)).isEqualTo(200);
        for (var account : result.accounts()) {
            mvc.perform(get("/api/v1/accounts/" + account.id()).header("Authorization", token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.balanceCents").value(account.balanceCents()));
        }
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(json.writeValueAsString(body)))
                .andExpect(status().isCreated()).andExpect(content().json(response, true));
    }
    /** Reject malformed exact text and missing identity without reserving state. */
    @Test void directValidationRejectsAmountsReferencesIdentifiersAndKeys() {
        var owner = user(); String a = account(owner, "0"), b = account(owner, "0");
        for (String amount : Arrays.asList(null, "", "0", "0.00", "-1", "+1", "1e2", "1.001", "1.", ".50", " 1", "1 ", "NaN", "10000000000", "١")) {
            assertThatThrownBy(() -> transfers.transfer(owner.id(), key(), new TransferRequest(a, b, amount, ref()))).isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(400));
        }
        for (String reference : Arrays.asList(null, "", "x".repeat(25), "HAS SPACE", "PIPE|", "é", "\n")) {
            rejected(owner.id(), key(), new TransferRequest(a, b, "1", reference), 400, "VALIDATION_ERROR");
        }
        for (String id : Arrays.asList(null, "", "x".repeat(41), "bad/id", "é")) {
            rejected(owner.id(), key(), new TransferRequest(id, b, "1", ref()), 400, "VALIDATION_ERROR");
            rejected(owner.id(), key(), new TransferRequest(a, id, "1", ref()), 400, "VALIDATION_ERROR");
        }
        for (String retry : Arrays.asList(null, "", "1-1-1-1-1", " " + key(), "not-uuid")) rejected(owner.id(), retry, new TransferRequest(a, b, "1", ref()), 400, "INVALID_IDEMPOTENCY_KEY");
        rejected(owner.id(), key(), new TransferRequest(a, a, "1", ref()), 400, "IDENTICAL_ACCOUNTS");
        rejected(owner.id(), key(), null, 400, "VALIDATION_ERROR");
        rejected(null, key(), new TransferRequest(a, b, "1", ref()), 401, "UNAUTHENTICATED");
        assertThat(operations(owner.id())).isZero();
        assertThat(balance(a) + balance(b)).isZero();
    }
    /** Verify both frozen sides, insufficient funds, capacity and failed-intent reuse through HTTP. */
    @Test void businessFailuresLeaveBothBalancesAndJournalUntouched() throws Exception {
        var owner = user(); String a = account(owner, "1"), b = account(owner, "0");
        String token = bearer(owner), retry = key(), reference = ref();
        var body = new TransferRequest(a, b, "0.01", reference);
        for (String frozen : List.of(a, b)) {
            jdbc.update("update accounts set status='FROZEN' where id=?", frozen);
            rejected(owner.id(), retry, body, 409, "ACCOUNT_FROZEN");
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                    .contentType("application/json").content(json.writeValueAsString(body)))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ACCOUNT_FROZEN"));
            jdbc.update("update accounts set status='ACTIVE' where id=?", frozen);
        }
        for (String code : List.of("INSUFFICIENT_FUNDS", "BALANCE_LIMIT")) {
            var invalid = code.equals("INSUFFICIENT_FUNDS") ? new TransferRequest(a, b, "1.01", reference) : body;
            if (code.equals("BALANCE_LIMIT")) jdbc.update("update accounts set balance_cents=? where id=?", PostingService.MAX_CENTS, b);
            rejected(owner.id(), retry, invalid, 409, code);
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                    .contentType("application/json").content(json.writeValueAsString(invalid)))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(code));
        }
        assertThat(balance(a)).isEqualTo(100);
        assertThat(balance(b)).isEqualTo(PostingService.MAX_CENTS);
        assertThat(operations(owner.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(1);
        jdbc.update("update accounts set balance_cents=0 where id=?", b);
        transfers.transfer(owner.id(), retry, body);
        assertThat(balance(a)).isEqualTo(99);
        assertThat(balance(b)).isEqualTo(1);
    }
    /** Reject coercion on every field and make foreign and unknown accounts indistinguishable. */
    @Test void httpValidationAuthenticationAndOwnershipFailClosed() throws Exception {
        var owner = user(); var other = user();
        String a = account(owner, "1"), b = account(owner, "0"), foreign = account(other, "0"), token = bearer(owner);
        var body = new TransferRequest(a, b, "1", ref());
        String encoded = json.writeValueAsString(body);
        for (String unauthorized : List.of("", "Bearer forged")) {
            mvc.perform(post("/api/v1/transfers").header("Authorization", unauthorized).header("Idempotency-Key", key())
                    .contentType("application/json").content(encoded)).andExpect(status().isUnauthorized());
        }
        for (String field : List.of("sourceAccountId", "destinationAccountId", "amount", "reference")) {
            for (String scalar : List.of("1", "true", "{}", "[]", "null")) {
                var node = json.valueToTree(body);
                ((com.fasterxml.jackson.databind.node.ObjectNode) node).set(field, json.readTree(scalar));
                mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                        .contentType("application/json").content(json.writeValueAsString(node))).andExpect(status().isBadRequest());
            }
        }
        for (String invalid : List.of("{}", "null", "[]", "{", encoded + " {}", encoded.substring(0, encoded.length() - 1) + ",\"ownerId\":\"forged\"}")) {
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                    .contentType("application/json").content(invalid)).andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).contentType("application/json").content(encoded))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_IDEMPOTENCY_KEY"));
        for (String invalidKey : List.of("", "1-1-1-1-1", "not-uuid", " " + key())) {
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", invalidKey)
                    .contentType("application/json").content(encoded))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_IDEMPOTENCY_KEY"));
        }
        for (boolean source : List.of(true, false)) {
            String previous = null;
            for (String hidden : List.of(foreign, "MISSING")) {
                var hiddenBody = new TransferRequest(source ? hidden : a, source ? b : hidden, "1", ref());
                rejected(owner.id(), key(), hiddenBody, 404, "ACCOUNT_NOT_FOUND");
                String response = mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                        .contentType("application/json").content(json.writeValueAsString(hiddenBody)))
                        .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
                if (previous != null) assertThat(response).isEqualTo(previous);
                previous = response;
            }
        }
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                .contentType("application/json").content(json.writeValueAsString(new TransferRequest(a, a, "1", ref()))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("IDENTICAL_ACCOUNTS"));
        assertThat(balance(a)).isEqualTo(100);
        assertThat(balance(b)).isZero();
        assertThat(operations(owner.id())).isEqualTo(1);
    }
    /** Reject each independently omitted required field without changing any committed ledger row. */
    @Test void authenticatedMissingRequiredFieldsLeaveAccountsOperationsAndJournalUntouched() throws Exception {
        var owner = user();
        String a = account(owner, "2"), b = account(owner, "0"), token = bearer(owner);
        var body = new TransferRequest(a, b, "1", ref());
        var before = ledgerState(owner.id());
        for (String field : List.of("sourceAccountId", "destinationAccountId", "amount", "reference")) {
            var node = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(body);
            assertThat(node.remove(field)).isNotNull();
            assertThat(node.has(field)).isFalse();
            assertThat(node.size()).isEqualTo(3);
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                    .contentType("application/json").content(json.writeValueAsString(node)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.fields." + field).isString())
                    .andExpect(content().json(json.writeValueAsString(Map.of(
                            "code", "VALIDATION_ERROR", "message", "Check the highlighted fields.",
                            "fields", Map.of(field, "must not be null"))), true));
            assertThat(ledgerState(owner.id())).as("Ledger after omitted %s", field).isEqualTo(before);
        }
    }
    /** Treat SQL, script and path text as invalid input, never executable requests or money. */
    @Test void authenticatedSqlScriptAndPathPayloadsCannotChangeLedgerState() throws Exception {
        var owner = user();
        String a = account(owner, "2"), b = account(owner, "0"), token = bearer(owner);
        var body = new TransferRequest(a, b, "1", ref());
        var before = ledgerState(owner.id());
        for (String field : List.of("sourceAccountId", "destinationAccountId", "reference", "amount")) {
            for (String payload : List.of("' OR '1'='1", "1; DROP TABLE accounts--", "<script>1</script>", "../../etc/passwd")) {
                var node = json.valueToTree(body);
                ((com.fasterxml.jackson.databind.node.ObjectNode) node).put(field, payload);
                String response = mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                        .contentType("application/json").content(json.writeValueAsString(node)))
                        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                        .andExpect(jsonPath("$.fields." + field).isString())
                        .andReturn().getResponse().getContentAsString();
                assertThat(response).doesNotContain(payload);
                assertThat(ledgerState(owner.id())).as("Ledger after %s payload %s", field, payload).isEqualTo(before);
            }
        }
        // ASCII identifier-shaped text is valid syntax, but must resolve only to an actual owned account.
        for (String field : List.of("sourceAccountId", "destinationAccountId")) {
            for (String missing : List.of("DROP_TABLE_" + ref(), "etc_passwd_" + ref())) {
                assertThat(jdbc.queryForObject("select count(*) from accounts where id=?", Integer.class, missing)).isZero();
                var node = json.valueToTree(body);
                ((com.fasterxml.jackson.databind.node.ObjectNode) node).put(field, missing);
                mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                        .contentType("application/json").content(json.writeValueAsString(node)))
                        .andExpect(status().isNotFound())
                        .andExpect(content().json("{\"code\":\"ACCOUNT_NOT_FOUND\",\"message\":\"Account not found.\",\"fields\":{}}", true));
                assertThat(ledgerState(owner.id())).as("Ledger after nonexistent %s %s", field, missing).isEqualTo(before);
            }
        }
        assertThat(balance(a)).isEqualTo(200);
        assertThat(balance(b)).isZero();
        assertThat(operations(owner.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(1);
    }
    /** Fail closed on structurally unreadable JSONB replay, then recover the original response without moving twice. */
    @Test void unreadableStoredReplayReturnsSafe500AndRestoredReplayNeverMovesAgain() throws Exception {
        var owner = user();
        String a = account(owner, "2"), b = account(owner, "0"), token = bearer(owner), retry = key();
        var body = new TransferRequest(a, b, "0.25", ref());
        String encoded = json.writeValueAsString(body);
        String originalResponse = mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(encoded))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String saved = jdbc.queryForObject("select result::text from operations where owner_id=? and idempotency_key=?",
                String.class, owner.id(), UUID.fromString(retry));
        assertThat(json.readValue(saved, PostingService.Result.class)).isEqualTo(json.readValue(originalResponse, PostingService.Result.class));
        var committed = ledgerState(owner.id());
        var corrupt = (com.fasterxml.jackson.databind.node.ObjectNode) json.readTree(saved);
        corrupt.set("transactions", json.createObjectNode().put("corruption", "unreadable"));
        String unreadable = json.writeValueAsString(corrupt);
        assertThat(json.readTree(unreadable).isObject()).isTrue();
        assertThatThrownBy(() -> json.readValue(unreadable, PostingService.Result.class))
                .isInstanceOf(com.fasterxml.jackson.core.JsonProcessingException.class);
        try {
            assertThat(jdbc.update("update operations set result=cast(? as jsonb) where owner_id=? and idempotency_key=?",
                    unreadable, owner.id(), UUID.fromString(retry))).isEqualTo(1);
            var corruptedState = ledgerState(owner.id());
            assertThatThrownBy(() -> transfers.transfer(owner.id(), retry, body))
                    .isInstanceOf(IllegalStateException.class).hasMessage("Stored transfer response is unreadable.")
                    .hasCauseInstanceOf(com.fasterxml.jackson.core.JsonProcessingException.class);
            assertThat(ledgerState(owner.id())).isEqualTo(corruptedState);
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                    .contentType("application/json").content(encoded))
                    .andExpect(status().isInternalServerError())
                    .andExpect(content().json("{\"code\":\"INTERNAL_ERROR\",\"message\":\"Unable to complete the request. Try again later.\",\"fields\":{}}", true));
            assertThat(ledgerState(owner.id())).isEqualTo(corruptedState);
            assertThat(balance(a)).isEqualTo(175);
            assertThat(balance(b)).isEqualTo(25);
            assertThat(operations(owner.id())).isEqualTo(2);
            assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(3);
        } finally {
            assertThat(jdbc.update("update operations set result=cast(? as jsonb) where owner_id=? and idempotency_key=?",
                    saved, owner.id(), UUID.fromString(retry))).isEqualTo(1);
        }
        assertThat(ledgerState(owner.id())).isEqualTo(committed);
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(encoded))
                .andExpect(status().isCreated()).andExpect(content().json(originalResponse, true));
        assertThat(ledgerState(owner.id())).isEqualTo(committed);
    }
    /** Persist original replay and reject changed payloads, global references and cross-endpoint keys. */
    @Test void durableReplayAndSharedPostingNamespaceNeverConfuseOperations() throws Exception {
        var owner = user(); var other = user();
        String a = account(owner, "3"), b = account(owner, "0"), c = account(owner, "0");
        String retry = key(), reference = ref(), token = bearer(owner);
        var body = new TransferRequest(a, b, "1.00", reference);
        var original = transfers.transfer(owner.id(), retry, body);
        transfers.transfer(owner.id(), key(), new TransferRequest(b, c, "0.01", ref()));
        assertThat(transfers.transfer(owner.id(), retry.toUpperCase(Locale.ROOT), body)).isEqualTo(original);
        for (var changed : List.of(new TransferRequest(c, b, "1.00", reference), new TransferRequest(a, c, "1.00", reference), new TransferRequest(a, b, "1.0", reference), new TransferRequest(a, b, "1.00", ref()))) {
            rejected(owner.id(), retry, changed, 409, "IDEMPOTENCY_CONFLICT");
            mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", retry)
                    .contentType("application/json").content(json.writeValueAsString(changed)))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        }
        rejected(owner.id(), key(), body, 409, "DUPLICATE_REFERENCE");
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", key())
                .contentType("application/json").content(json.writeValueAsString(body)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DUPLICATE_REFERENCE"));
        String postingKey = key(), postingReference = ref();
        posting.post(owner.id(), postingKey, new PostingRequest(a, "DEPOSIT", "1", postingReference));
        rejected(owner.id(), postingKey, new TransferRequest(a, b, "1", ref()), 409, "IDEMPOTENCY_CONFLICT");
        mvc.perform(post("/api/v1/transfers").header("Authorization", token).header("Idempotency-Key", postingKey)
                .contentType("application/json").content(json.writeValueAsString(new TransferRequest(a, b, "1", ref()))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        rejected(owner.id(), key(), new TransferRequest(a, b, "1", postingReference), 409, "DUPLICATE_REFERENCE");
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(json.writeValueAsString(new PostingRequest(a, "DEPOSIT", "1.00", reference))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        String x = account(other, "1"), y = account(other, "0");
        rejected(other.id(), key(), new TransferRequest(x, y, "0.01", reference), 409, "DUPLICATE_REFERENCE");
        transfers.transfer(other.id(), retry, new TransferRequest(x, y, "0.01", ref()));
        assertThat(balance(a)).isEqualTo(300);
        assertThat(balance(b)).isEqualTo(99);
        assertThat(balance(c)).isEqualTo(1);
    }
    /** Transfer the full balance limit exactly and preserve case-sensitive global references. */
    @Test void exactMaximumTransferAndCaseSensitiveReferencesRespectBoundaries() {
        var owner = user(); String a = account(owner, "9999999999.99"), b = account(owner, "0");
        String reference = "Case-" + ref().substring(0, 18);
        var result = transfers.transfer(owner.id(), key(), new TransferRequest(a, b, "9999999999.99", reference));
        assertThat(balance(a)).isZero();
        assertThat(balance(b)).isEqualTo(PostingService.MAX_CENTS);
        assertThat(result.transactions()).allSatisfy(leg -> assertThat(leg.amountCents()).isEqualTo(PostingService.MAX_CENTS));
        transfers.transfer(owner.id(), key(), new TransferRequest(b, a, "0.01", reference.toLowerCase(Locale.ROOT)));
        assertThat(balance(a)).isEqualTo(1);
        assertThat(balance(b)).isEqualTo(PostingService.MAX_CENTS - 1);
    }
    /** Fail the second real journal insert after both balances and the outgoing leg were written. */
    @Test void secondLegFailureRollsBackEverythingAndAllowsSameIntentRetry() {
        var owner = user(); String a = account(owner, "1"), b = account(owner, "0");
        var body = new TransferRequest(a, b, "0.25", ref()); String retry = key();
        String constraint = "transfer_test_" + ref();
        jdbc.execute("alter table journal add constraint " + constraint + " check (account_id <> '" + b + "') not valid");
        try {
            assertThatThrownBy(() -> transfers.transfer(owner.id(), retry, body)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThat(balance(a)).isEqualTo(100);
            assertThat(balance(b)).isZero();
            assertThat(operations(owner.id())).isEqualTo(1);
            assertThat(jdbc.queryForObject("select count(*) from operations where reference=?", Integer.class, body.reference())).isZero();
            assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(1);
        } finally { jdbc.execute("alter table journal drop constraint " + constraint); }
        transfers.transfer(owner.id(), retry, body);
        assertThat(balance(a)).isEqualTo(75);
        assertThat(balance(b)).isEqualTo(25);
    }
    /** Release independent transactions simultaneously and bound deadlock detection time. */
    private List<Integer> race(List<Callable<Integer>> actions) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(actions.size())) {
            List<Future<Integer>> futures = new ArrayList<>();
            for (var action : actions) futures.add(pool.submit(() -> {
                if (!start.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("Race start timed out");
                return action.call();
            }));
            start.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (var future : futures) statuses.add(future.get(30, TimeUnit.SECONDS));
            return statuses;
        }
    }
    /** Convert expected business rejection only; propagate infrastructure and deadlock failures. */
    private int attempt(UUID owner, String retry, TransferRequest body) {
        try { transfers.transfer(owner, retry, body); return 201; }
        catch (ApiException failure) { return failure.getStatus().value(); }
    }
    /** Prove opposite directions avoid deadlock and racing requests cannot overdraw or double-post. */
    @Test void oppositeDirectionsOverdraftDuplicateAndIdenticalRetriesRemainAtomic() throws Exception {
        var owner = user(); String a = account(owner, "1"), b = account(owner, "1"), c = account(owner, "0");
        assertThat(race(List.of(
                () -> attempt(owner.id(), key(), new TransferRequest(a, b, "0.75", ref())),
                () -> attempt(owner.id(), key(), new TransferRequest(b, a, "0.75", ref()))))).containsExactly(201, 201);
        assertThat(balance(a)).isEqualTo(100);
        assertThat(balance(b)).isEqualTo(100);
        assertThat(race(List.of(
                () -> attempt(owner.id(), key(), new TransferRequest(a, b, "0.75", ref())),
                () -> attempt(owner.id(), key(), new TransferRequest(a, c, "0.75", ref()))))).containsExactlyInAnyOrder(201, 409);
        assertThat(balance(a)).isEqualTo(25);
        String duplicate = ref();
        assertThat(race(List.of(
                () -> attempt(owner.id(), key(), new TransferRequest(b, a, "0.01", duplicate)),
                () -> attempt(owner.id(), key(), new TransferRequest(b, c, "0.01", duplicate))))).containsExactlyInAnyOrder(201, 409);
        String retry = key(); var body = new TransferRequest(b, a, "0.01", ref());
        long beforeA = balance(a), beforeB = balance(b);
        List<Callable<Integer>> identical = new ArrayList<>();
        for (int i = 0; i < 6; i++) identical.add(() -> attempt(owner.id(), retry, body));
        assertThat(race(identical)).hasSize(6).containsOnly(201);
        assertThat(balance(a)).isEqualTo(beforeA + 1);
        assertThat(balance(b)).isEqualTo(beforeB - 1);
        assertThat(balance(a) + balance(b) + balance(c)).isEqualTo(200);
        assertThat(jdbc.queryForObject("select count(*) from operations where owner_id=? and idempotency_key=?", Integer.class, owner.id(), UUID.fromString(retry))).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from journal j join operations o on o.id=j.operation_id where o.reference=?", Integer.class, body.reference())).isEqualTo(2);
    }
}
