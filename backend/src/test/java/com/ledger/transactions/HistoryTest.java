package com.ledger.transactions;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ledger.accounts.*;
import com.ledger.identity.*;
import java.util.*;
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

/** Exercise real PostgreSQL history through direct services and authenticated HTTP. */
@SpringBootTest
@AutoConfigureMockMvc
class HistoryTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired IdentityService identity;
    @Autowired AccountService accounts;
    @Autowired MovementService movements;
    @Autowired HistoryService history;
    User owner;
    String token, source, destination, empty, foreign;
    Movement deposit, withdrawal, transfer;
    /** Isolate the migrated PostgreSQL database and disable demo import. */
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        String schema = "history_" + UUID.randomUUID().toString().replace("-", "");
        registry.add("ledger.database-name", () -> "ledger_history_test");
        registry.add("ledger.database-schema", () -> schema);
        registry.add("spring.flyway.schemas", () -> schema);
        registry.add("spring.flyway.default-schema", () -> schema);
        registry.add("ledger.seed-enabled", () -> false);
    }
    /** Seed distinct owners and all movement types using real application services. */
    @BeforeEach void setup() {
        owner = identity.register(new RegistrationRequest("History Customer", UUID.randomUUID()+"@example.com", "History password 123!"));
        token = identity.login(new LoginRequest(owner.email(), "History password 123!")).token();
        source = accounts.create(owner.id(), new CreateAccountRequest("Everyday_100% ' OR 1=1 --")).id();
        destination = accounts.create(owner.id(), new CreateAccountRequest("Savings")).id();
        empty = accounts.create(owner.id(), new CreateAccountRequest("Empty")).id();
        deposit = post(source, "DEPOSIT", null, "100.01");
        withdrawal = post(source, "WITHDRAW", null, "1.01");
        transfer = post(source, "TRANSFER", destination, "25.01");
        var other = identity.register(new RegistrationRequest("Foreign", UUID.randomUUID()+"@example.com", "History password 123!"));
        foreign = accounts.create(other.id(), new CreateAccountRequest("Everyday")).id();
        movements.post(other.id(), new MovementRequest(foreign,"DEPOSIT","9.99",reference(),UUID.randomUUID().toString()));
        jdbc.update("UPDATE transactions SET created_at = '2026-01-01T00:00:00Z' WHERE id = ?",deposit.id());
        jdbc.update("UPDATE transactions SET created_at = '2026-01-02T00:00:00Z' WHERE id = ?",withdrawal.id());
        jdbc.update("UPDATE transactions SET created_at = '2026-01-03T00:00:00Z' WHERE id = ?",transfer.id());
    }
    /** Generate a globally unique legal reference. */
    String reference() { return UUID.randomUUID().toString().replace("-", "").substring(0,24); }
    /** Persist a successful intent using the existing exact-money service. */
    Movement post(String account, String type, String destinationId, String amount) {
        return movements.post(owner.id(),new MovementRequest(account,type,amount,reference(),UUID.randomUUID().toString(),destinationId)).movement();
    }
    /** Compare the entire HTTP page to the direct service result, not just its status. */
    HistoryPage check(String account, String query, String type, int page, int size) throws Exception {
        var result = history.list(owner.id(),account,query,type,page,size);
        var request = get("/api/v1/transactions").header("Authorization","Bearer " + token).param("page",String.valueOf(page)).param("size",String.valueOf(size));
        if (account != null) request.param("accountId",account);
        if (query != null) request.param("query",query);
        if (type != null) request.param("type",type);
        String body = mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        // Parse both wire representations so long totals and int pagination use the same integer nodes.
        assertThat(json.readTree(body)).isEqualTo(json.readTree(json.writeValueAsString(result)));
        assertThat(result.page()).isEqualTo(page); assertThat(result.size()).isEqualTo(size);
        return result;
    }
    /** Assert both interfaces reject invalid selections with the same deliberate code. */
    void reject(String account, String query, String type, int page, int size, int code) throws Exception {
        assertThatThrownBy(() -> history.list(owner.id(),account,query,type,page,size)).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(code));
        var request = get("/api/v1/transactions").header("Authorization","Bearer " + token).param("page",String.valueOf(page)).param("size",String.valueOf(size));
        if (account != null) request.param("accountId",account);
        if (query != null) request.param("query",query);
        if (type != null) request.param("type",type);
        mvc.perform(request).andExpect(status().is(code));
    }
    /** Return complete safe facts ordered by creation time and exclude all foreign records. */
    @Test void completeFieldsAndOwnerIsolation() throws Exception {
        var result = check(null,null,null,0,20);
        assertThat(result.total()).isEqualTo(3);
        assertThat(result.items()).extracting(HistoryRecord::id).containsExactly(transfer.id(),withdrawal.id(),deposit.id());
        assertThat(result.items().getFirst()).isEqualTo(new HistoryRecord(transfer.id(),transfer.date(),"TRANSFER","25.01",transfer.reference(),"SUCCESS",source,destination));
        JsonNode record = json.valueToTree(result.items().getFirst());
        assertThat(record.properties().stream().map(Map.Entry::getKey).toList()).containsExactlyInAnyOrder("id","date","type","amount","reference","status","accountId","destinationId");
        assertThat(result.items().getLast().destinationId()).isNull();
        assertThat(accounts.get(owner.id(),source).balance()).isEqualTo("73.99");
    }
    /** Filter every enum independently on direct and HTTP reads. */
    @ParameterizedTest @ValueSource(strings={"DEPOSIT","WITHDRAW","TRANSFER"})
    void individualType(String type) throws Exception {
        var result = check(null,null,type,0,20);
        assertThat(result.total()).isEqualTo(1);
        assertThat(result.items()).extracting(HistoryRecord::type).containsExactly(type);
    }
    /** Search a literal case-insensitive reference without requiring other filters. */
    @Test void referenceQuery() throws Exception {
        assertThat(check(null,deposit.reference().toUpperCase(),null,0,20).items()).extracting(HistoryRecord::id).containsExactly(deposit.id());
    }
    /** Search source and destination account IDs and names without multiplying transfer rows. */
    @Test void accountQuery() throws Exception {
        assertThat(check(null,"eVeRyDaY",null,0,20).total()).isEqualTo(3);
        assertThat(check(null,source,null,0,20).total()).isEqualTo(3);
        assertThat(check(null,"Savings",null,0,20).items()).extracting(HistoryRecord::id).containsExactly(transfer.id());
        assertThat(check(null,destination,null,0,20).total()).isEqualTo(1);
    }
    /** A transfer occurs once globally and once in each participant view. */
    @Test void accountFilterAndTransferVisibility() throws Exception {
        assertThat(check(source,null,null,0,20).total()).isEqualTo(3);
        assertThat(check(destination,null,null,0,20).items()).extracting(HistoryRecord::id).containsExactly(transfer.id());
        assertThat(check(null,null,"TRANSFER",0,20).total()).isEqualTo(1);
    }
    /** Apply account, query and enum as an intersection including a nonmatching intersection. */
    @Test void intersectFilters() throws Exception {
        assertThat(check(destination,transfer.reference(),"TRANSFER",0,1).items()).extracting(HistoryRecord::id).containsExactly(transfer.id());
        assertThat(check(destination,deposit.reference(),"DEPOSIT",0,20).total()).isZero();
    }
    /** Return valid empty results for an owned empty account and unmatched search. */
    @Test void emptySelections() throws Exception {
        assertThat(check(empty,null,null,0,20).items()).isEmpty();
        assertThat(check(null,"not-present",null,0,20).total()).isZero();
    }
    /** Preserve literal wildcards, apostrophes and SQL-looking account names as data. */
    @ParameterizedTest @ValueSource(strings={"%","_","' OR 1=1 --"})
    void sqlLiteral(String query) throws Exception {
        assertThat(check(null,query,null,0,20).total()).isEqualTo(3);
        assertThat(check(null,query,"TRANSFER",0,20).total()).isEqualTo(1);
    }
    /** Never broaden an injection-shaped query absent from owned references and accounts. */
    @Test void injectionDoesNotMatch() throws Exception {
        assertThat(check(null,"' UNION SELECT password_hash FROM users --",null,0,20).total()).isZero();
    }
    /** Return all rows once over first, middle, final, empty and upper-bound pages. */
    @Test void paginationBoundaries() throws Exception {
        List<UUID> ids = new ArrayList<>();
        for (int page=0;page<3;page++) {
            var result = check(null,null,null,page,1); assertThat(result.total()).isEqualTo(3); ids.add(result.items().getFirst().id());
        }
        assertThat(ids).containsExactly(transfer.id(),withdrawal.id(),deposit.id());
        assertThat(check(null,null,null,3,1).items()).isEmpty();
        assertThat(check(null,null,null,1000000,100).items()).isEmpty();
        assertThat(check(null,null,null,0,100).items()).hasSize(3);
        assertThat(check(null,null,null,1,2).items()).hasSize(1);
    }
    /** Break equal timestamps deterministically by descending UUID, even across page boundaries. */
    @Test void stableTieOrder() throws Exception {
        jdbc.update("UPDATE transactions SET created_at = '2026-01-01T00:00:00Z' WHERE owner_id = ?",owner.id());
        var expected = jdbc.query("SELECT id FROM transactions WHERE owner_id = ? ORDER BY id DESC",(row,index) -> row.getObject(1,UUID.class),owner.id());
        assertThat(check(null,null,null,0,20).items()).extracting(HistoryRecord::id).containsExactlyElementsOf(expected);
        assertThat(check(null,null,null,1,1).items().getFirst().id()).isEqualTo(expected.get(1));
    }
    /** Reject foreign, missing and explicitly blank account filters identically. */
    @Test void foreignMissingAccount() throws Exception {
        for (String account : new String[]{foreign,"missing",""}) reject(account,null,null,0,20,404);
    }
    /** Reject pagination outside both bounds on direct and HTTP paths. */
    @Test void invalidBounds() throws Exception {
        for (int page : new int[]{-1,1000001,Integer.MAX_VALUE}) reject(null,null,null,page,20,400);
        for (int size : new int[]{-1,0,101,Integer.MAX_VALUE}) reject(null,null,null,0,size,400);
    }
    /** Reject invalid enums and oversize query/account selections without writes. */
    @Test void invalidFilters() throws Exception {
        for (String type : new String[]{"deposit","INVALID"," TRANSFER "}) reject(null,null,type,0,20,400);
        reject(null,"x".repeat(101),null,0,20,400);
        reject("x".repeat(41),null,null,0,20,400);
        assertThat(check(null," ","",0,20).total()).isEqualTo(3);
        assertThat(check(null,"x".repeat(100),null,0,20).total()).isZero();
    }
    /** Default HTTP pagination is zero-based with twenty rows, and noninteger tokens reject. */
    @Test void httpDefaultsAndMalformedNumbers() throws Exception {
        mvc.perform(get("/api/v1/transactions").header("Authorization","Bearer " + token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.page").value(0)).andExpect(jsonPath("$.size").value(20)).andExpect(jsonPath("$.total").value(3));
        for (String key : new String[]{"page","size"}) for (String value : new String[]{"abc","1.5","2147483648"})
            mvc.perform(get("/api/v1/transactions").header("Authorization","Bearer " + token).param(key,value)).andExpect(status().isBadRequest());
    }
    /** Fail closed without a session or with absent direct authority. */
    @Test void unauthenticated() throws Exception {
        assertThatThrownBy(() -> history.list(null,null,null,null,0,20)).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(401));
        mvc.perform(get("/api/v1/transactions")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/transactions").header("Authorization","Bearer invalid")).andExpect(status().isUnauthorized());
    }
}
