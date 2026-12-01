package com.ledger.transactions;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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

/** Verify two-account transactions and durable replays on real PostgreSQL through service and HTTP. */
@SpringBootTest
@AutoConfigureMockMvc
class TransferTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired IdentityService identity;
    @Autowired MovementService service;
    User owner;
    String token;
    String source;
    String destination;

    /** Select an isolated migrated database schema with no shipped demo fixtures. */
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        String schema = "transfers_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_transfers_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
    }
    /** Give every test its own owner, session and funded pair. */
    @BeforeEach void setup() {
        owner = identity.register(new RegistrationRequest("Transfer Customer", UUID.randomUUID() + "@example.com", "Transfer password 123!"));
        token = identity.login(new LoginRequest(owner.email(), "Transfer password 123!")).token();
        source = account(owner.id(), "100.00");
        destination = account(owner.id(), "50.00");
    }
    /** Insert a real owned account without touching application seeds. */
    String account(UUID user, String balance) {
        String id = "ACC-" + UUID.randomUUID();
        jdbc.update("INSERT INTO accounts (id,owner_id,name,customer_id,customer_name,status,opening_balance,balance) VALUES (?,?,'Transfer',?,'Customer','ACTIVE',CAST(? AS numeric),CAST(? AS numeric))",
            id, user, user.toString(), balance, balance);
        return id;
    }
    /** Create a unique exact transfer intent. */
    MovementRequest request(String amount) {
        return new MovementRequest(source, "TRANSFER", amount, UUID.randomUUID().toString().replace("-", "").substring(0,24), UUID.randomUUID().toString(), destination);
    }
    /** Query persisted cents rather than trusting returned snapshots. */
    void balance(String id, String expected) {
        assertThat(jdbc.queryForObject("SELECT balance FROM accounts WHERE id = ?", BigDecimal.class, id)).isEqualByComparingTo(expected);
    }
    /** Count only this customer's journal. */
    long count() { return jdbc.queryForObject("SELECT count(*) FROM transactions WHERE owner_id = ?", Long.class, owner.id()); }
    /** Exercise both direct and HTTP rejection and verify no partial financial state. */
    void rejects(MovementRequest input, int status) throws Exception {
        assertThatThrownBy(() -> service.post(owner.id(), input)).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(status));
        mvc.perform(post("/api/v1/transactions").header("Authorization", "Bearer " + token)
            .contentType("application/json").content(json.writeValueAsString(input))).andExpect(status().is(status));
        balance(source, "100.00"); balance(destination, "50.00"); assertThat(count()).isZero();
    }
    /** Persist debit, credit and exactly one journal with saved destination and balances. */
    @Test void directTransferPersistsBothBalancesAndOneJournal() throws Exception {
        var input = request("25.01");
        var posted = service.post(owner.id(), input);
        assertThat(posted.replay()).isFalse();
        assertThat(posted.movement().destinationId()).isEqualTo(destination);
        assertThat(posted.movement().balances()).containsExactlyInAnyOrderEntriesOf(Map.of(source,"74.99", destination,"75.01"));
        balance(source,"74.99"); balance(destination,"75.01"); assertThat(count()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT destination_id FROM transactions WHERE reference = ?", String.class,input.reference())).isEqualTo(destination);
        assertThat(json.readTree(jdbc.queryForObject("SELECT result::text FROM transactions WHERE reference = ?",String.class,input.reference())))
            .isEqualTo(json.valueToTree(posted.movement()));
        assertThat(jdbc.queryForObject("SELECT payload_hash FROM transactions WHERE reference = ?",String.class,input.reference())).matches("[a-f0-9]{64}");
    }
    /** Return real HTTP transfer content and the original replay even after later changes/freezes. */
    @Test void httpTransferAndFrozenReplayReturnOriginalResult() throws Exception {
        var input = request("10.01");
        String body = mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token)
            .contentType("application/json").content(json.writeValueAsString(input)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.destinationId").value(destination))
            .andExpect(jsonPath("$.balances['" + source + "']").value("89.99"))
            .andExpect(jsonPath("$.balances['" + destination + "']").value("60.01"))
            .andExpect(jsonPath("$.reference").value(input.reference())).andExpect(jsonPath("$.type").value("TRANSFER"))
            .andExpect(jsonPath("$.status").value("SUCCESS")).andReturn().getResponse().getContentAsString();
        balance(source,"89.99"); balance(destination,"60.01"); assertThat(count()).isEqualTo(1);
        service.post(owner.id(),request("1"));
        jdbc.update("UPDATE accounts SET status = 'FROZEN' WHERE id IN (?,?)", source,destination);
        mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token)
            .contentType("application/json").content(json.writeValueAsString(input))).andExpect(status().isOk()).andExpect(content().json(body,true));
        var replay = service.post(owner.id(),input);
        assertThat(replay.replay()).isTrue();
        com.fasterxml.jackson.databind.JsonNode replayBody = json.valueToTree(replay.movement());
        assertThat(replayBody).isEqualTo(json.readTree(body));
        balance(source,"88.99"); balance(destination,"61.01"); assertThat(count()).isEqualTo(2);
    }
    /** Reject either frozen participant, including both frozen, without writes. */
    @ParameterizedTest @ValueSource(strings={"source","destination","both"})
    void frozenParticipantsRollback(String frozen) throws Exception {
        if (!frozen.equals("destination")) jdbc.update("UPDATE accounts SET status='FROZEN' WHERE id=?",source);
        if (!frozen.equals("source")) jdbc.update("UPDATE accounts SET status='FROZEN' WHERE id=?",destination);
        rejects(request("1"),422);
    }
    /** Reject insufficient source funds on both interfaces. */
    @Test void insufficientFundsRollback() throws Exception { rejects(request("100.01"),422); }
    /** Reject destination overflow and keep the source debit rolled back. */
    @Test void destinationOverflowRollback() throws Exception {
        jdbc.update("UPDATE accounts SET balance=9999999999.99 WHERE id=?",destination);
        var input=request("0.01");
        assertThatThrownBy(() -> service.post(owner.id(),input)).isInstanceOfSatisfying(ResponseStatusException.class,error -> assertThat(error.getStatusCode().value()).isEqualTo(422));
        mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(json.writeValueAsString(input))).andExpect(status().isUnprocessableEntity());
        balance(source,"100.00"); balance(destination,"9999999999.99"); assertThat(count()).isZero();
    }
    /** Accept exact full debit and destination cap boundaries. */
    @Test void fullBalanceAndDestinationCapAreAllowed() {
        jdbc.update("UPDATE accounts SET balance=9999999899.99 WHERE id=?",destination);
        service.post(owner.id(),request("100"));
        balance(source,"0.00"); balance(destination,"9999999999.99"); assertThat(count()).isEqualTo(1);
    }
    /** Reject missing, blank and same destination before financial work. */
    @Test void malformedDestinationsReturn400() throws Exception {
        for (String id : new String[]{null,""," ",source,"x".repeat(41)}) {
            var input=request("1"); rejects(new MovementRequest(source,"TRANSFER","1",input.reference(),input.requestKey(),id),400);
        }
    }
    /** Reject foreign and nonexistent participants identically without exposing ownership. */
    @Test void foreignAndMissingParticipantsReturn404() throws Exception {
        var other=identity.register(new RegistrationRequest("Other",UUID.randomUUID()+"@example.com","Transfer password 123!"));
        String foreign=account(other.id(),"50.00");
        for (String id : new String[]{foreign,"missing"}) {
            var input=request("1"); rejects(new MovementRequest(source,"TRANSFER","1",input.reference(),input.requestKey(),id),404);
            input=request("1"); rejects(new MovementRequest(id,"TRANSFER","1",input.reference(),input.requestKey(),destination),404);
        }
        balance(foreign,"50.00");
    }
    /** Reject destination tokens that Jackson might otherwise coerce to strings. */
    @Test void invalidDestinationTypesReturn400() throws Exception {
        for (String value : new String[]{"1","true","{}","[]"}) {
            ObjectNode body=json.valueToTree(request("1")); body.set("destinationId",json.readTree(value));
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(body.toString())).andExpect(status().isBadRequest());
        }
        ObjectNode missing=json.valueToTree(request("1")); missing.remove("destinationId");
        mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(missing.toString())).andExpect(status().isBadRequest());
        balance(source,"100.00"); balance(destination,"50.00"); assertThat(count()).isZero();
    }
    /** Disallow destination even on otherwise valid deposits and withdrawals. */
    @ParameterizedTest @ValueSource(strings={"DEPOSIT","WITHDRAW"})
    void nonTransferDestinationReturns400(String type) throws Exception {
        var input=request("1"); rejects(new MovementRequest(source,type,"1",input.reference(),input.requestKey(),destination),400);
    }
    /** Changed destination or exact amount representation conflicts before frozen checks. */
    @Test void alteredPayloadConflicts() throws Exception {
        var input=request("1"); service.post(owner.id(),input);
        jdbc.update("UPDATE accounts SET status='FROZEN' WHERE id IN (?,?)",source,destination);
        for (var altered : List.of(new MovementRequest(source,"TRANSFER","1",input.reference(),input.requestKey(),"missing"),
            new MovementRequest(source,"TRANSFER","1.00",input.reference(),input.requestKey(),destination))) {
            assertThatThrownBy(() -> service.post(owner.id(),altered)).isInstanceOfSatisfying(ResponseStatusException.class,error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
            mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(json.writeValueAsString(altered))).andExpect(status().isConflict());
        }
        balance(source,"99.00"); balance(destination,"51.00"); assertThat(count()).isEqualTo(1);
    }
    /** A unique global reference failure after both updates rolls back debit and credit. */
    @Test void globalReferenceConflictRollsBackBothUpdates() throws Exception {
        var other=identity.register(new RegistrationRequest("Other",UUID.randomUUID()+"@example.com","Transfer password 123!"));
        String foreign=account(other.id(),"50.00"); var input=request("1");
        service.post(other.id(),new MovementRequest(foreign,"DEPOSIT","1",input.reference(),UUID.randomUUID().toString()));
        rejects(input,409); balance(foreign,"51.00");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions WHERE reference=?",Long.class,input.reference())).isEqualTo(1);
    }
    /** Different keys cannot reuse a transfer reference to debit twice. */
    @Test void differentKeySameReferenceConflicts() throws Exception {
        var input=request("1"); service.post(owner.id(),input);
        var repeated=new MovementRequest(source,"TRANSFER","1",input.reference(),UUID.randomUUID().toString(),destination);
        mvc.perform(post("/api/v1/transactions").header("Authorization","Bearer " + token).contentType("application/json").content(json.writeValueAsString(repeated))).andExpect(status().isConflict());
        balance(source,"99.00"); balance(destination,"51.00"); assertThat(count()).isEqualTo(1);
    }
    /** Race independent real transactions using a barrier and bounded future waits. */
    List<Integer> race(MovementRequest first, MovementRequest second) throws Exception {
        var start=new CountDownLatch(1);
        var pool=Executors.newFixedThreadPool(2);
        try {
            List<Future<Integer>> futures=new ArrayList<>();
            for (var input:List.of(first,second)) futures.add(pool.submit(() -> {
                start.await(5,TimeUnit.SECONDS);
                try { return service.post(owner.id(),input).replay()?200:201; }
                catch (ResponseStatusException error) { return error.getStatusCode().value(); }
            }));
            start.countDown();
            return List.of(futures.get(0).get(10,TimeUnit.SECONDS),futures.get(1).get(10,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
    }
    /** Stable row order permits opposite-direction transfers without deadlock or lost money. */
    @Test void concurrentOppositeTransfersComplete() throws Exception {
        var first=request("10"); var second=request("20");
        second=new MovementRequest(destination,"TRANSFER",second.amount(),second.reference(),second.requestKey(),source);
        assertThat(race(first,second)).containsExactly(201,201);
        balance(source,"110.00"); balance(destination,"40.00"); assertThat(count()).isEqualTo(2);
    }
    /** Same-key concurrency posts once and returns a saved replay. */
    @Test void concurrentIdenticalRequestsPostOnce() throws Exception {
        var input=request("1"); assertThat(race(input,input)).containsExactlyInAnyOrder(201,200);
        balance(source,"99.00"); balance(destination,"51.00"); assertThat(count()).isEqualTo(1);
    }
    /** Same key with a changed destination serializes before account locks and conflicts. */
    @Test void concurrentChangedDestinationConflicts() throws Exception {
        String third=account(owner.id(),"0.00"); var input=request("1");
        assertThat(race(input,new MovementRequest(source,"TRANSFER","1",input.reference(),input.requestKey(),third))).containsExactlyInAnyOrder(201,409);
        balance(source,"99.00"); assertThat(count()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT sum(balance) FROM accounts WHERE owner_id=?",BigDecimal.class,owner.id())).isEqualByComparingTo("150.00");
    }
}
