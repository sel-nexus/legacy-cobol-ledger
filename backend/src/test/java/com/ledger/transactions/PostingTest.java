package com.ledger.transactions;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.accounts.*;
import com.ledger.auth.*;
import com.ledger.common.ApiException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise posting, strict HTTP input, rollback and races against real PostgreSQL. */
@SpringBootTest(properties = "ledger.seed-on-startup=false")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PostingTest {
    @Autowired PostingService posting;
    @Autowired AccountService accounts;
    @Autowired RegistrationService registration;
    @Autowired AuthService auth;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    private static final String PASSWORD = "PostingTest!2026";
    /** Create an independent owner without resetting anyone else's data. */
    private UserResponse user() {
        return registration.register(new RegistrationRequest("Posting customer", UUID.randomUUID() + "@example.com", PASSWORD));
    }
    /** Establish a real persisted bearer session. */
    private String bearer(UserResponse owner) { return "Bearer " + auth.login(new LoginRequest(owner.email(), PASSWORD)).token(); }
    /** Generate a globally unique valid business reference. */
    private String ref() { return UUID.randomUUID().toString().replace("-", "").substring(0, 24); }
    /** Generate an independent deliberate request key. */
    private String key() { return UUID.randomUUID().toString(); }
    /** Read committed balances independently of the posting response. */
    private long balance(String id) { return jdbc.queryForObject("select balance_cents from accounts where id=?", Long.class, id); }
    /** Count only this owner's durable successful operations. */
    private int operations(UUID owner) { return jdbc.queryForObject("select count(*) from operations where owner_id=?", Integer.class, owner); }
    /** Assert safe status and reason on direct service rejections. */
    private void rejected(UUID owner, String key, PostingRequest request, int status, String code) {
        assertThatThrownBy(() -> posting.post(owner, key, request)).isInstanceOfSatisfying(ApiException.class, failure -> {
            assertThat(failure.getStatus().value()).isEqualTo(status);
            assertThat(failure.getCode()).isEqualTo(code);
        });
    }
    /** Verify exact cents, all confirmation fields and real database readback. */
    @Test void depositsAndWithdrawalsHaveExactBalancesAndCompletedHistory() throws Exception {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Exact cents"));
        String token = bearer(owner);
        long expected = 0;
        for (String amount : List.of("0.10", "0.20", "0000000001.2")) {
            expected += new java.math.BigDecimal(amount).movePointRight(2).longValueExact();
            var body = new PostingRequest(account.id(), "DEPOSIT", amount, ref());
            var response = mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", key())
                    .contentType("application/json").content(json.writeValueAsString(body)))
                    .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
            var result = json.readTree(response);
            assertThat(result.size()).isEqualTo(3);
            assertThat(result.get("reference").asText()).isEqualTo(body.reference());
            var leg = result.get("transactions").get(0);
            assertThat(leg.size()).isEqualTo(8);
            assertThat(leg.get("accountId").asText()).isEqualTo(account.id());
            assertThat(leg.get("type").asText()).isEqualTo("DEPOSIT");
            assertThat(leg.get("reference").asText()).isEqualTo(body.reference());
            assertThat(leg.get("status").asText()).isEqualTo("COMPLETED");
            assertThat(leg.get("date").asText()).matches("[0-9]{4}-[0-9]{2}-[0-9]{2}");
            assertThat(leg.get("amountCents").asLong()).isEqualTo(new java.math.BigDecimal(amount).movePointRight(2).longValueExact());
            assertThat(leg.get("balanceAfterCents").asLong()).isEqualTo(expected);
            assertThat(result.get("accounts").get(0).get("balanceCents").asLong()).isEqualTo(expected);
            assertThat(balance(account.id())).isEqualTo(expected);
            assertThat(jdbc.queryForObject("select balance_after_cents from journal where id=?", Long.class, leg.get("id").asLong())).isEqualTo(expected);
        }
        posting.post(owner.id(), key(), new PostingRequest(account.id(), "WITHDRAW", "1.50", ref()));
        assertThat(balance(account.id())).isZero();
        assertThat(operations(owner.id())).isEqualTo(4);
        mvc.perform(get("/api/v1/accounts/" + account.id()).header("Authorization", token)).andExpect(status().isOk()).andExpect(jsonPath("$.balanceCents").value(0));
    }
    /** Reject invalid strings and direct calls without reserving keys or references. */
    @Test void strictAmountsReferencesTypesAndKeysRejectWithoutWrites() {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Validation"));
        for (String amount : Arrays.asList(null, "", "0", "0.00", "-1", "+1", "1e2", "1.001", "1.", ".50", " 1", "1 ", "NaN", "10000000000", "١")) {
            assertThatThrownBy(() -> posting.post(owner.id(), key(), new PostingRequest(account.id(), "DEPOSIT", amount, ref()))).isInstanceOf(ApiException.class);
        }
        for (String reference : Arrays.asList(null, "", "x".repeat(25), "HAS SPACE", "PIPE|", "é", "\n")) {
            assertThatThrownBy(() -> posting.post(owner.id(), key(), new PostingRequest(account.id(), "DEPOSIT", "1", reference))).isInstanceOf(ApiException.class);
        }
        for (String retry : Arrays.asList(null, "", "1-1-1-1-1", " " + key(), "not-uuid")) rejected(owner.id(), retry, new PostingRequest(account.id(), "DEPOSIT", "1", ref()), 400, "INVALID_IDEMPOTENCY_KEY");
        rejected(null, key(), new PostingRequest(account.id(), "DEPOSIT", "1", ref()), 401, "UNAUTHENTICATED");
        rejected(owner.id(), key(), null, 400, "VALIDATION_ERROR");
        rejected(owner.id(), key(), new PostingRequest(account.id(), "TRANSFER", "1", ref()), 400, "VALIDATION_ERROR");
        assertThat(operations(owner.id())).isZero();
        assertThat(balance(account.id())).isZero();
    }
    /** Test frozen states, both arithmetic limits, and failed-request key/reference reuse. */
    @Test void businessFailuresAreAtomicAndDoNotReserveIntent() {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Limits"));
        String retry = key(), reference = ref();
        rejected(owner.id(), retry, new PostingRequest(account.id(), "WITHDRAW", "0.01", reference), 409, "INSUFFICIENT_FUNDS");
        posting.post(owner.id(), retry, new PostingRequest(account.id(), "DEPOSIT", "9999999999.99", reference));
        assertThat(balance(account.id())).isEqualTo(PostingService.MAX_CENTS);
        rejected(owner.id(), key(), new PostingRequest(account.id(), "DEPOSIT", "0.01", ref()), 409, "BALANCE_LIMIT");
        jdbc.update("update accounts set status='FROZEN' where id=?", account.id());
        for (String type : List.of("DEPOSIT", "WITHDRAW")) rejected(owner.id(), key(), new PostingRequest(account.id(), type, "0.01", ref()), 409, "ACCOUNT_FROZEN");
        assertThat(operations(owner.id())).isEqualTo(1);
        assertThat(balance(account.id())).isEqualTo(PostingService.MAX_CENTS);
    }
    /** Replay the original result even after later movements and reject every changed body field. */
    @Test void replayIsDurableAndReferencesAreGlobalCaseSensitive() {
        var owner = user(); var other = user();
        var a = accounts.create(owner, new CreateAccountRequest("Replay"));
        var b = accounts.create(owner, new CreateAccountRequest("Second"));
        var foreign = accounts.create(other, new CreateAccountRequest("Foreign"));
        String retry = key(), reference = ref();
        var body = new PostingRequest(a.id(), "DEPOSIT", "1.00", reference);
        var original = posting.post(owner.id(), retry, body);
        posting.post(owner.id(), key(), new PostingRequest(a.id(), "DEPOSIT", "2", ref()));
        assertThat(posting.post(owner.id(), retry.toUpperCase(Locale.ROOT), body)).isEqualTo(original);
        for (var changed : List.of(new PostingRequest(b.id(), "DEPOSIT", "1.00", reference), new PostingRequest(a.id(), "WITHDRAW", "1.00", reference),
                new PostingRequest(a.id(), "DEPOSIT", "1.0", reference), new PostingRequest(a.id(), "DEPOSIT", "1.00", ref()))) rejected(owner.id(), retry, changed, 409, "IDEMPOTENCY_CONFLICT");
        rejected(owner.id(), key(), body, 409, "DUPLICATE_REFERENCE");
        rejected(other.id(), key(), new PostingRequest(foreign.id(), "DEPOSIT", "1", reference), 409, "DUPLICATE_REFERENCE");
        String caseRef = "Case-" + ref().substring(0, 18);
        posting.post(owner.id(), key(), new PostingRequest(a.id(), "DEPOSIT", "1", caseRef));
        posting.post(other.id(), retry, new PostingRequest(foreign.id(), "DEPOSIT", "1", caseRef.toLowerCase(Locale.ROOT)));
        assertThat(balance(a.id())).isEqualTo(400);
        assertThat(balance(foreign.id())).isEqualTo(100);
    }
    /** Exercise authentication, nondisclosing ownership and scalar JSON rejection via MockMvc. */
    @Test void httpSecurityValidationReplayAndConflictStatuses() throws Exception {
        var owner = user(); var other = user();
        var account = accounts.create(owner, new CreateAccountRequest("HTTP"));
        String token = bearer(owner), retry = key();
        String body = json.writeValueAsString(new PostingRequest(account.id(), "DEPOSIT", "1", ref()));
        for (String unauthorized : List.of("", "Bearer forged")) mvc.perform(post("/api/v1/transactions").header("Authorization", unauthorized).header("Idempotency-Key", retry).contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        String foreign = mvc.perform(post("/api/v1/transactions").header("Authorization", bearer(other)).header("Idempotency-Key", key()).contentType("application/json").content(body)).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        String missing = mvc.perform(post("/api/v1/transactions").header("Authorization", bearer(other)).header("Idempotency-Key", key()).contentType("application/json").content(body.replace(account.id(), "MISSING"))).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        assertThat(foreign).isEqualTo(missing);
        for (String invalid : List.of("{}", "null", "[]", "{", body.replace("\"amount\":\"1\"", "\"amount\":1"), body.replace("\"amount\":\"1\"", "\"amount\":true"), body.replace("\"amount\":\"1\"", "\"amount\":{}"), body.substring(0, body.length()-1) + ",\"ownerId\":\"forged\"}", body + " {}")) {
            mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry).contentType("application/json").content(invalid)).andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).contentType("application/json").content(body)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_IDEMPOTENCY_KEY"));
        String first = mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry).contentType("application/json").content(body)).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry).contentType("application/json").content(body)).andExpect(status().isCreated()).andExpect(content().json(first, true));
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry).contentType("application/json").content(body.replace("\"amount\":\"1\"", "\"amount\":\"2\""))).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", key()).contentType("application/json").content(body)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DUPLICATE_REFERENCE"));
        assertThat(balance(account.id())).isEqualTo(100);
        assertThat(operations(owner.id())).isEqualTo(1);
    }
    /** Compare committed account, operation and journal rows around a rejected HTTP request. */
    private void httpRejectedWithoutWrites(UserResponse owner, String token, String retry, String body,
                                           int expectedStatus, String expectedCode, String expectedMessage) throws Exception {
        var balances = jdbc.queryForList("select * from accounts where owner_id=? order by id", owner.id());
        var saved = jdbc.queryForList("select * from operations where owner_id=? order by id", owner.id());
        var history = jdbc.queryForList("select * from journal where owner_id=? order by id", owner.id());
        var response = mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(body))
                .andExpect(status().is(expectedStatus)).andExpect(content().contentTypeCompatibleWith("application/json"))
                .andReturn().getResponse().getContentAsString();
        var error = json.readTree(response);
        assertThat(error.isObject()).as(body).isTrue();
        assertThat(error.size()).as(body).isEqualTo(3);
        assertThat(error.path("code").asText()).as(body).isEqualTo(expectedCode);
        assertThat(error.path("message").asText()).as(body).isEqualTo(expectedMessage);
        assertThat(error.path("fields").isObject()).as(body).isTrue();
        if (expectedCode.equals("VALIDATION_ERROR") || expectedCode.equals("INVALID_AMOUNT")) {
            assertThat(error.path("fields").size()).as(body).isEqualTo(1);
            error.path("fields").fieldNames().forEachRemaining(field -> {
                assertThat(field).isIn("accountId", "type", "amount", "reference");
                assertThat(error.path("fields").path(field).asText()).isIn("must not be null", "Choose an account.",
                        "Choose DEPOSIT or WITHDRAW.", "Use a positive decimal amount with at most two decimal places.",
                        "Use 1–24 ASCII letters, digits, underscores or hyphens.", "Use 0.01–9999999999.99 units.");
            });
        } else {
            assertThat(error.path("fields").size()).as(body).isZero();
        }
        assertThat(jdbc.queryForList("select * from accounts where owner_id=? order by id", owner.id())).as(body).isEqualTo(balances);
        assertThat(jdbc.queryForList("select * from operations where owner_id=? order by id", owner.id())).as(body).isEqualTo(saved);
        assertThat(jdbc.queryForList("select * from journal where owner_id=? order by id", owner.id())).as(body).isEqualTo(history);
    }
    /** Omit and independently mistype every required field through authenticated real-database HTTP. */
    @Test void eachRequiredPostingFieldRejectsOmissionAndEveryNonStringJsonTypeWithoutWrites() throws Exception {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Field matrix"));
        String token = bearer(owner);
        for (String field : List.of("accountId", "type", "amount", "reference")) {
            var omitted = json.valueToTree(new PostingRequest(account.id(), "DEPOSIT", "1", ref()));
            ((com.fasterxml.jackson.databind.node.ObjectNode) omitted).remove(field);
            httpRejectedWithoutWrites(owner, token, key(), json.writeValueAsString(omitted), 400,
                    "VALIDATION_ERROR", "Check the highlighted fields.");
            for (String replacement : List.of("1", "true", "[]", "{}", "null")) {
                var mistyped = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(
                        new PostingRequest(account.id(), "DEPOSIT", "1", ref()));
                mistyped.set(field, json.readTree(replacement));
                boolean isNull = replacement.equals("null");
                httpRejectedWithoutWrites(owner, token, key(), json.writeValueAsString(mistyped), 400,
                        isNull ? "VALIDATION_ERROR" : "INVALID_JSON",
                        isNull ? "Check the highlighted fields." : "Provide a valid JSON object.");
            }
        }
        assertThat(balance(account.id())).isZero();
        assertThat(operations(owner.id())).isZero();
    }
    /** Bound input and reject executable-looking text without echoing it or modifying ledger rows. */
    @Test void postingBoundsAndSecurityTextHaveSafeHttpErrorsAndNoWrites() throws Exception {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Security matrix"));
        String token = bearer(owner);
        Map<String, List<String>> invalid = Map.of(
                "accountId", List.of("", "x".repeat(41), "' OR 1=1 --", "<script>alert(1)</script>", "../../etc/passwd"),
                "type", List.of("", "DEPOSIT ", "TRANSFER", "' OR 1=1 --", "<script>alert(1)</script>", "../../etc/passwd"),
                "amount", List.of("", "10000000000", "9999999999.999", "1e2", "-1", " 1", "1+1", "' OR 1=1 --", "<script>alert(1)</script>", "../../etc/passwd"),
                "reference", List.of("", "x".repeat(25), "' OR 1=1 --", "<script>alert(1)</script>", "../../etc/passwd"));
        for (var entry : invalid.entrySet()) {
            for (String value : entry.getValue()) {
                var body = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(
                        new PostingRequest(account.id(), "DEPOSIT", "1", ref()));
                body.put(entry.getKey(), value);
                httpRejectedWithoutWrites(owner, token, key(), json.writeValueAsString(body), 400,
                        "VALIDATION_ERROR", "Check the highlighted fields.");
            }
        }
        for (String amount : List.of("0", "0.00")) {
            httpRejectedWithoutWrites(owner, token, key(), json.writeValueAsString(
                    new PostingRequest(account.id(), "DEPOSIT", amount, ref())), 400,
                    "INVALID_AMOUNT", "Use a positive amount within the ledger limit.");
        }
        // These SQL-looking identifiers satisfy the documented ASCII syntax: look them up literally, not as SQL.
        for (String identifier : List.of("OR_1_1--", "UNION_SELECT", "x".repeat(40))) {
            assertThat(jdbc.queryForObject("select count(*) from accounts where id=?", Integer.class, identifier)).isZero();
            httpRejectedWithoutWrites(owner, token, key(), json.writeValueAsString(
                    new PostingRequest(identifier, "DEPOSIT", "1", ref())), 404,
                    "ACCOUNT_NOT_FOUND", "Account not found.");
        }
        assertThat(balance(account.id())).isZero();
        assertThat(operations(owner.id())).isZero();
    }
    /** Corrupt only a real persisted result's typed value and prove retry fails safely without reposting. */
    @Test void unreadableStoredPostingResultFailsSafelyWithoutSecondMovement() throws Exception {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("Unreadable replay"));
        String token = bearer(owner), retry = key();
        var request = new PostingRequest(account.id(), "DEPOSIT", "1.00", ref());
        String body = json.writeValueAsString(request);
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(body)).andExpect(status().isCreated());
        UUID retryId = UUID.fromString(retry);
        String original = jdbc.queryForObject("select result::text from operations where owner_id=? and idempotency_key=?",
                String.class, owner.id(), retryId);
        var corrupted = (com.fasterxml.jackson.databind.node.ObjectNode) json.readTree(original);
        ((com.fasterxml.jackson.databind.node.ObjectNode) corrupted.path("transactions").get(0)).put("amountCents", "not-a-number");
        String invalidResult = json.writeValueAsString(corrupted);
        try {
            assertThat(jdbc.update("update operations set result=cast(? as jsonb) where owner_id=? and idempotency_key=?",
                    invalidResult, owner.id(), retryId)).isEqualTo(1);
            String stored = jdbc.queryForObject("select result::text from operations where owner_id=? and idempotency_key=?",
                    String.class, owner.id(), retryId);
            assertThat(json.readTree(stored)).isEqualTo(corrupted);
            assertThatThrownBy(() -> posting.post(owner.id(), retry, request))
                    .isInstanceOf(IllegalStateException.class).hasMessage("Stored posting response is unreadable.")
                    .hasCauseInstanceOf(com.fasterxml.jackson.core.JsonProcessingException.class);
            for (int attempt = 0; attempt < 2; attempt++) {
                httpRejectedWithoutWrites(owner, token, retry, body, 500, "INTERNAL_ERROR",
                        "Unable to complete the request. Try again later.");
            }
            assertThat(balance(account.id())).isEqualTo(100);
            assertThat(operations(owner.id())).isEqualTo(1);
            assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(1);
            assertThat(jdbc.queryForObject("select amount_cents from journal where account_id=?", Long.class, account.id())).isEqualTo(100);
        } finally {
            jdbc.update("update operations set result=cast(? as jsonb) where owner_id=? and idempotency_key=?",
                    original, owner.id(), retryId);
        }
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry)
                .contentType("application/json").content(body)).andExpect(status().isCreated()).andExpect(content().json(original, true));
        assertThat(balance(account.id())).isEqualTo(100);
        assertThat(operations(owner.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from journal where owner_id=?", Integer.class, owner.id())).isEqualTo(1);
    }
    /** Verify key validation and frozen, overdraft and capacity conflicts through authenticated HTTP. */
    @Test void httpBusinessConflictsAndKeyValidationHaveExplicitStatusesAndNoExtraHistory() throws Exception {
        var owner = user();
        var account = accounts.create(owner, new CreateAccountRequest("HTTP limits"));
        String token = bearer(owner);
        String body = json.writeValueAsString(new PostingRequest(account.id(), "DEPOSIT", "0.01", ref()));
        for (String retry : List.of("", "1-1-1-1-1", "not-a-uuid", " " + key())) {
            mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", retry)
                    .contentType("application/json").content(body)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_IDEMPOTENCY_KEY"));
        }
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", key())
                .contentType("application/json").content(body.replace("DEPOSIT", "WITHDRAW")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSUFFICIENT_FUNDS"));
        jdbc.update("update accounts set status='FROZEN' where id=?", account.id());
        for (String type : List.of("DEPOSIT", "WITHDRAW")) {
            mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", key())
                    .contentType("application/json").content(body.replace("DEPOSIT", type)))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ACCOUNT_FROZEN"));
        }
        assertThat(operations(owner.id())).isZero();
        jdbc.update("update accounts set status='ACTIVE',balance_cents=? where id=?", PostingService.MAX_CENTS, account.id());
        mvc.perform(post("/api/v1/transactions").header("Authorization", token).header("Idempotency-Key", key())
                .contentType("application/json").content(body)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("BALANCE_LIMIT"));
        assertThat(operations(owner.id())).isZero();
        assertThat(jdbc.queryForObject("select count(*) from journal where account_id=?", Integer.class, account.id())).isZero();
        assertThat(balance(account.id())).isEqualTo(PostingService.MAX_CENTS);
    }
    /** Inject a real journal constraint failure after balance/operation writes and prove rollback. */
    @Test void databaseFailureRollsBackBalanceOperationAndJournal() {
        var owner = user(); var account = accounts.create(owner, new CreateAccountRequest("Rollback"));
        String reference = ref(), retry = key();
        String constraint = "posting_test_" + ref();
        jdbc.execute("alter table journal add constraint " + constraint + " check (account_id <> '" + account.id() + "') not valid");
        try {
            assertThatThrownBy(() -> posting.post(owner.id(), retry, new PostingRequest(account.id(), "DEPOSIT", "1", reference))).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThat(balance(account.id())).isZero();
            assertThat(operations(owner.id())).isZero();
            assertThat(jdbc.queryForObject("select count(*) from journal where account_id=?", Integer.class, account.id())).isZero();
        } finally { jdbc.execute("alter table journal drop constraint " + constraint); }
        posting.post(owner.id(), retry, new PostingRequest(account.id(), "DEPOSIT", "1", reference));
        assertThat(balance(account.id())).isEqualTo(100);
    }
    /** Release independent transactional callers together and return their statuses. */
    private List<Integer> race(List<Callable<Integer>> actions) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(actions.size())) {
            List<Future<Integer>> results = new ArrayList<>();
            for (var action : actions) results.add(pool.submit(() -> { if (!start.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("Race start timed out"); return action.call(); }));
            start.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (var result : results) statuses.add(result.get(30, TimeUnit.SECONDS));
            return statuses;
        }
    }
    /** Convert only expected business rejection to a race outcome; propagate infrastructure failures. */
    private int attempt(UUID owner, String retry, PostingRequest body) {
        try { posting.post(owner, retry, body); return 201; }
        catch (ApiException error) { return error.getStatus().value(); }
    }
    /** Prove concurrent withdrawals cannot overdraw, duplicates cannot append and retries post once. */
    @Test void concurrentOverdraftDuplicateAndIdenticalRetryRemainExactlyOnce() throws Exception {
        var owner = user();
        var a = accounts.create(owner, new CreateAccountRequest("Race"));
        posting.post(owner.id(), key(), new PostingRequest(a.id(), "DEPOSIT", "1", ref()));
        assertThat(race(List.of(() -> attempt(owner.id(), key(), new PostingRequest(a.id(), "WITHDRAW", "0.75", ref())), () -> attempt(owner.id(), key(), new PostingRequest(a.id(), "WITHDRAW", "0.75", ref()))))).containsExactlyInAnyOrder(201, 409);
        assertThat(balance(a.id())).isEqualTo(25);
        var b = accounts.create(owner, new CreateAccountRequest("Other race"));
        String reference = ref();
        assertThat(race(List.of(() -> attempt(owner.id(), key(), new PostingRequest(a.id(), "DEPOSIT", "1", reference)), () -> attempt(owner.id(), key(), new PostingRequest(b.id(), "DEPOSIT", "1", reference))))).containsExactlyInAnyOrder(201, 409);
        String retry = key(); var body = new PostingRequest(b.id(), "DEPOSIT", "0.01", ref());
        long before = balance(b.id());
        List<Callable<Integer>> identical = new ArrayList<>();
        for (int i=0; i<6; i++) identical.add(() -> attempt(owner.id(), retry, body));
        assertThat(race(identical)).containsOnly(201).hasSize(6);
        assertThat(balance(b.id())).isEqualTo(before + 1);
        assertThat(jdbc.queryForObject("select count(*) from operations where owner_id=? and idempotency_key=?", Integer.class, owner.id(), UUID.fromString(retry))).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from journal j join operations o on o.id=j.operation_id where o.reference=?", Integer.class, body.reference())).isEqualTo(1);
    }
}
