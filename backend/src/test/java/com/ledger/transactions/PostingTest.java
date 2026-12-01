package com.ledger.transactions;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.identity.*;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercise real PostgreSQL posting transactions through business methods and authenticated HTTP. */
@SpringBootTest
@AutoConfigureMockMvc
class PostingTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired IdentityService identity;
    @Autowired MovementService service;
    User owner;
    String token;
    String account;

    /** Select isolated migrated PostgreSQL state without mocking the financial repository. */
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        String schema = "postings_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_postings_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
    }
    /** Give each case an independent real owner, session and account. */
    @BeforeEach void setup() {
        owner = identity.register(new RegistrationRequest("Posting Customer", UUID.randomUUID() + "@example.com", "Posting password 123!"));
        token = identity.login(new LoginRequest(owner.email(), "Posting password 123!")).token();
        account = addAccount(owner.id(), "100.00", "ACTIVE");
    }
    /** Insert explicit test fixtures without changing shipped seeds. */
    String addAccount(UUID user, String balance, String status) {
        String id = "ACC-" + UUID.randomUUID();
        jdbc.update("INSERT INTO accounts (id,owner_id,name,customer_id,customer_name,status,opening_balance,balance) VALUES (?,?,'Test',?,'Customer',?,CAST(? AS numeric),CAST(? AS numeric))",
            id, user, user.toString(), status, balance, balance);
        return id;
    }
    /** Build unique posting intent so references cannot clash across cases. */
    MovementRequest request(String type, String amount) {
        return new MovementRequest(account, type, amount, UUID.randomUUID().toString().replace("-", "").substring(0,24), UUID.randomUUID().toString());
    }
    /** Requery committed balance on a separate JDBC operation. */
    void balance(String id, String expected) {
        assertThat(jdbc.queryForObject("SELECT balance FROM accounts WHERE id = ?", BigDecimal.class, id)).isEqualByComparingTo(expected);
    }
    /** Count this owner's successful journal only. */
    long count() { return jdbc.queryForObject("SELECT count(*) FROM transactions WHERE owner_id = ?", Long.class, owner.id()); }
    /** Assert safe business rejection with no owner journal write. */
    void rejects(MovementRequest request, int code) {
        assertThatThrownBy(() -> service.post(owner.id(), request)).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(code));
        assertThat(count()).isZero();
    }
    /** Verify full persisted HTTP success and exact original replay body. */
    @Test void httpDepositAndReplayReturnOriginalResult() throws Exception {
        var request = request("DEPOSIT", "25.01");
        String body = mvc.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + token)
            .contentType("application/json").content(json.writeValueAsString(request)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.reference").value(request.reference()))
            .andExpect(jsonPath("$.status").value("SUCCESS")).andExpect(jsonPath("$.amount").value("25.01"))
            .andExpect(jsonPath("$.balances['" + account + "']").value("125.01"))
            .andExpect(jsonPath("$.date").isNotEmpty()).andExpect(jsonPath("$.createdAt").isNotEmpty())
            .andExpect(header().string("Cache-Control", "no-store")).andReturn().getResponse().getContentAsString();
        mvc.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + token)
            .contentType("application/json").content(json.writeValueAsString(request)))
            .andExpect(status().isOk()).andExpect(content().json(body, true));
        balance(account, "125.01");
        assertThat(count()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT payload_hash FROM transactions WHERE reference = ?", String.class, request.reference())).matches("[a-f0-9]{64}");
        assertThat(json.readTree(jdbc.queryForObject("SELECT result::text FROM transactions WHERE reference = ?", String.class, request.reference()))).isEqualTo(json.readTree(body));
    }
    /** Exact cents survive deposit and withdrawal without binary rounding. */
    @Test void directServicePostsExactCents() {
        service.post(owner.id(), request("DEPOSIT", "0.10"));
        service.post(owner.id(), request("DEPOSIT", "0.20"));
        var result = service.post(owner.id(), request("WITHDRAW", "0.01"));
        assertThat(result.replay()).isFalse();
        assertThat(result.movement().balances()).containsEntry(account, "100.29");
        balance(account, "100.29"); assertThat(count()).isEqualTo(3);
    }
    /** Withdrawing the exact balance is allowed and commits zero. */
    @Test void fullWithdrawalAllowsZero() { service.post(owner.id(), request("WITHDRAW", "100")); balance(account, "0.00"); assertThat(count()).isEqualTo(1); }
    /** Reject frozen operations without journaling either type. */
    @Test void frozenRejectsBothTypes() {
        jdbc.update("UPDATE accounts SET status = 'FROZEN' WHERE id = ?", account);
        rejects(request("DEPOSIT", "1"), 422); rejects(request("WITHDRAW", "1"), 422); balance(account, "100.00");
    }
    /** Reject overdraft without a partial balance change or successful record. */
    @Test void insufficientFundsRollsBack() { rejects(request("WITHDRAW", "100.01"), 422); balance(account, "100.00"); }
    /** Accept the amount/balance maximum but reject the next cent of balance overflow. */
    @Test void maximumAndOverflowBoundary() {
        jdbc.update("UPDATE accounts SET balance = 0.00 WHERE id = ?", account);
        service.post(owner.id(), request("DEPOSIT", "9999999999.99"));
        assertThatThrownBy(() -> service.post(owner.id(), request("DEPOSIT", "0.01"))).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(422));
        balance(account, "9999999999.99"); assertThat(count()).isEqualTo(1);
    }
    /** Reject every legacy money syntax violation in direct business calls. */
    @ParameterizedTest @ValueSource(strings={"0","0.00","-1","+1","1e2",".01","1.","1.001","10000000000"," 1","1 ","1,00","NaN","","１２"})
    void invalidMoney(String amount) { rejects(request("DEPOSIT", amount), 400); balance(account, "100.00"); }
    /** Enforce reference ASCII alphabet and bounds without trimming. */
    @ParameterizedTest @ValueSource(strings={""," ","a b","é","a/b","a.b","abcdefghijklmnopqrstuvwxy","a\n"})
    void invalidReferences(String reference) {
        var input = request("DEPOSIT", "1"); rejects(new MovementRequest(account, input.type(), input.amount(), reference, input.requestKey()), 400); balance(account, "100.00");
    }
    /** Preserve accepted leading zeros, fractional precision and ASCII reference boundaries. */
    @Test void acceptsLegacySyntaxAndReferenceEdges() {
        service.post(owner.id(), new MovementRequest(account,"DEPOSIT","0000000001.2","a",UUID.randomUUID().toString()));
        service.post(owner.id(), new MovementRequest(account,"WITHDRAW","0.01","Ab_9-abcdefghijklmnopqrs",UUID.randomUUID().toString()));
        balance(account,"101.19"); assertThat(count()).isEqualTo(2);
    }
    /** Reject null input, missing authority, blank/oversized keys and missing transfer destination. */
    @Test void rejectsInvalidBusinessInputs() {
        rejects(null,400);
        for (String key : new String[]{null,""," ","x".repeat(101)}) rejects(new MovementRequest(account,"DEPOSIT","1","valid",key),400);
        // A transfer without destination is malformed, not an unavailable operation.
        rejects(new MovementRequest(account,"TRANSFER","1","valid","key"),400);
        rejects(new MovementRequest(account,null,"1","valid","key"),400);
        rejects(new MovementRequest(account,"DEPOSIT",null,"valid","key"),400);
        rejects(new MovementRequest(null,"DEPOSIT","1","valid","key"),400);
        assertThatThrownBy(() -> service.post(null,request("DEPOSIT","1"))).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(401));
        balance(account,"100.00");
    }
    /** Malformed/missing bodies and non-string tokens fail through real HTTP. */
    @Test void httpInvalidAndMissingBodies() throws Exception {
        var input = json.valueToTree(request("DEPOSIT","1"));
        for (String field : new String[]{"accountId","type","amount","reference","requestKey"}) {
            var missing = input.deepCopy(); ((com.fasterxml.jackson.databind.node.ObjectNode) missing).remove(field);
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(missing.toString())).andExpect(status().isBadRequest());
            var numeric = input.deepCopy(); ((com.fasterxml.jackson.databind.node.ObjectNode) numeric).put(field,1);
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(numeric.toString())).andExpect(status().isBadRequest());
        }
        for (String body : new String[]{"","null","{}","{broken","[]"}) mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(body)).andExpect(status().isBadRequest());
        assertThat(count()).isZero(); balance(account,"100.00");
    }
    /** Auth filter rejects no token before financial or body checks. */
    @Test void httpAnonymousRejected() throws Exception {
        mvc.perform(post("/api/v1/transactions").contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        assertThat(count()).isZero();
    }
    /** Foreign and missing account IDs are indistinguishable even with forged owner JSON. */
    @Test void httpForeignAndMissingReturn404() throws Exception {
        var other = identity.register(new RegistrationRequest("Other","other-" + UUID.randomUUID() + "@example.com","Posting password 123!"));
        String foreign = addAccount(other.id(),"50.00","ACTIVE");
        for (String id : new String[]{foreign,"missing"}) {
            var body = (com.fasterxml.jackson.databind.node.ObjectNode) json.valueToTree(request("DEPOSIT","1"));
            body.put("accountId",id);
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(body.toString())).andExpect(status().isNotFound());
            body.put("ownerId",other.id().toString());
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(body.toString())).andExpect(status().isBadRequest());
        }
        balance(foreign,"50.00"); balance(account,"100.00"); assertThat(count()).isZero();
    }
    /** Surface financial rejection codes on HTTP without email conflict fields. */
    @Test void httpFinancialRejections() throws Exception {
        mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(json.writeValueAsString(request("WITHDRAW","101")))).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.message").value("Posting rejected: insufficient funds"));
        jdbc.update("UPDATE accounts SET status = 'FROZEN' WHERE id = ?",account);
        mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(json.writeValueAsString(request("DEPOSIT","1")))).andExpect(status().isUnprocessableEntity());
        assertThat(count()).isZero(); balance(account,"100.00");
    }
    /** Retrieve the original result even after subsequent posting and freezing. */
    @Test void retryOnNowFrozenAccountReturnsOriginalBalance() {
        var input = request("DEPOSIT","1"); var original = service.post(owner.id(),input).movement();
        service.post(owner.id(),request("DEPOSIT","2"));
        jdbc.update("UPDATE accounts SET status = 'FROZEN' WHERE id = ?",account);
        var replay = service.post(owner.id(),input);
        assertThat(replay.replay()).isTrue(); assertThat(replay.movement()).isEqualTo(original);
        balance(account,"103.00"); assertThat(count()).isEqualTo(2);
    }
    /** Changed payload under a saved key conflicts before account or financial validation. */
    @Test void alteredPayloadConflicts() throws Exception {
        var input = request("DEPOSIT","1"); service.post(owner.id(),input);
        for (var altered : List.of(new MovementRequest("missing",input.type(),input.amount(),input.reference(),input.requestKey()),
            new MovementRequest(account,"WITHDRAW",input.amount(),input.reference(),input.requestKey()),
            new MovementRequest(account,input.type(),"1.00",input.reference(),input.requestKey()),
            new MovementRequest(account,input.type(),input.amount(),"changed",input.requestKey()))) {
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(json.writeValueAsString(altered)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.errors.email").doesNotExist());
        }
        balance(account,"101.00"); assertThat(count()).isEqualTo(1);
    }
    /** A database unique reference failure rolls back the already updated account across owners. */
    @Test void globallyReusedReferenceRollsBackBalance() {
        var input = request("DEPOSIT","1"); service.post(owner.id(),input);
        var other = identity.register(new RegistrationRequest("Other","global-" + UUID.randomUUID() + "@example.com","Posting password 123!"));
        String foreign = addAccount(other.id(),"50.00","ACTIVE");
        assertThatThrownBy(() -> service.post(other.id(),new MovementRequest(foreign,"DEPOSIT","3",input.reference(),UUID.randomUUID().toString())))
            .isInstanceOfSatisfying(ResponseStatusException.class,error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
        balance(foreign,"50.00"); balance(account,"101.00"); assertThat(count()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions WHERE owner_id = ?",Long.class,other.id())).isZero();
    }
    /** Reusing a reference with a different key for the same owner never posts twice. */
    @Test void differentKeySameReferenceConflicts() {
        var input = request("DEPOSIT","1"); service.post(owner.id(),input);
        assertThatThrownBy(() -> service.post(owner.id(),new MovementRequest(account,"DEPOSIT","1",input.reference(),"other-key")))
            .isInstanceOfSatisfying(ResponseStatusException.class,error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
        balance(account,"101.00"); assertThat(count()).isEqualTo(1);
    }
    /** Race independent service transactions with bounded waits rather than relying on sleeps. */
    List<Integer> race(MovementRequest first, MovementRequest second) throws Exception {
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            List<Future<Integer>> futures = new ArrayList<>();
            for (var input : List.of(first,second)) futures.add(pool.submit(() -> {
                start.await(5,TimeUnit.SECONDS);
                try { return service.post(owner.id(),input).replay() ? 200 : 201; }
                catch (ResponseStatusException error) { return error.getStatusCode().value(); }
            }));
            start.countDown();
            return List.of(futures.get(0).get(10,TimeUnit.SECONDS),futures.get(1).get(10,TimeUnit.SECONDS));
        }
    }
    /** Row locks prevent simultaneous withdrawals from exceeding available balance. */
    @Test void concurrentWithdrawalsCannotOverdraw() throws Exception {
        assertThat(race(request("WITHDRAW","80"),request("WITHDRAW","80"))).containsExactlyInAnyOrder(201,422);
        balance(account,"20.00"); assertThat(count()).isEqualTo(1);
    }
    /** Concurrent identical payloads produce one durable result and one replay. */
    @Test void concurrentIdenticalRequestsPostOnce() throws Exception {
        var input = request("DEPOSIT","1"); assertThat(race(input,input)).containsExactlyInAnyOrder(201,200);
        balance(account,"101.00"); assertThat(count()).isEqualTo(1);
    }
    /** Owner/key locks serialize altered cross-account payloads before either can double post. */
    @Test void concurrentSameKeyDifferentAccountsPostOnce() throws Exception {
        String second = addAccount(owner.id(),"100.00","ACTIVE"); var input = request("DEPOSIT","1");
        assertThat(race(input,new MovementRequest(second,"DEPOSIT","1","cross-account",input.requestKey()))).containsExactlyInAnyOrder(201,409);
        assertThat(count()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT sum(balance) FROM accounts WHERE owner_id = ?",BigDecimal.class,owner.id())).isEqualByComparingTo("201.00");
    }
}
