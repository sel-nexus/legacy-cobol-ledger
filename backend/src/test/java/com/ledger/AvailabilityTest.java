package com.ledger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.zaxxer.hikari.HikariDataSource;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

/** Verify public liveness and startup configuration against guest PostgreSQL. */
@SpringBootTest(properties = {
    "ledger.database.maintenance-url=jdbc:postgresql://localhost:5432/postgres?connectTimeout=3&ApplicationName=ledger_test",
    "ledger.database.name=ledger_test",
    "spring.datasource.username=postgres",
    "spring.datasource.password=postgres"
})
@AutoConfigureMockMvc
class AvailabilityTest {
    @Autowired MockMvc mvc;
    @Autowired DataSource datasource;
    @Autowired Flyway flyway;

    /** Confirm unauthenticated health returns only the agreed public response. */
    @Test
    void healthReturnsOnlyPublicLiveness() throws Exception {
        mvc.perform(get("/api/health"))
            .andExpect(status().isOk())
            .andExpect(content().contentTypeCompatibleWith("application/json"))
            .andExpect(content().json("{\"status\":\"UP\"}", true));
    }

    /** Reject unsupported HTTP methods rather than inventing a write endpoint. */
    @Test
    void healthRejectsPost() throws Exception {
        mvc.perform(post("/api/health")).andExpect(status().isMethodNotAllowed());
        mvc.perform(get("/api/v1/accounts")).andExpect(status().isNotFound());
    }

    /** Confirm the pooled connection and Flyway both target the isolated real database. */
    @Test
    void datasourceUsesRealIsolatedPostgres() throws Exception {
        assertThat(datasource).isInstanceOf(HikariDataSource.class);
        try (var connection = datasource.getConnection(); var statement = connection.createStatement();
                var result = statement.executeQuery("SELECT current_database(), 1")) {
            assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("PostgreSQL");
            assertThat(connection.getMetaData().getURL()).contains("/ledger_test").contains("connectTimeout=3");
            assertThat(result.next()).isTrue();
            assertThat(result.getString(1)).isEqualTo("ledger_test");
            assertThat(result.getInt(2)).isEqualTo(1);
        }
        assertThat(flyway.getConfiguration().getLocations()[0].getDescriptor()).isEqualTo("classpath:db/migration");
        assertThat(flyway.info().pending()).isEmpty();
    }

    /** Preserve TLS and other driver settings while composing a target database URL. */
    @Test
    void datasourceUrlPreservesSettingsAndIdentifierCase() {
        assertThat(Application.datasourceUrl("jdbc:postgresql://db:5432/postgres?sslmode=require&connectTimeout=3", "Ledger_42"))
            .isEqualTo("jdbc:postgresql://db:5432/Ledger_42?sslmode=require&connectTimeout=3");
        assertThat(Application.datasourceUrl("jdbc:postgresql://localhost/postgres", "ledger_test"))
            .isEqualTo("jdbc:postgresql://localhost/ledger_test");
    }

    /** Reject missing, oversized and SQL-injection-shaped names before any connection. */
    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"9ledger", "ledger-test", "ledger;DROP DATABASE postgres", "a\"b", " ",
        "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijkl"})
    void rejectsUnsafeDatabaseNames(String name) {
        assertThatThrownBy(() -> Application.datasourceUrl("jdbc:postgresql://localhost/postgres", name))
            .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("DB_NAME");
    }

    /** Reject URLs for other engines or URLs without an explicit database path. */
    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"jdbc:h2:mem:test", "postgresql://localhost/postgres", "jdbc:postgresql://localhost", "jdbc:postgresql://localhost/"})
    void rejectsInvalidMaintenanceUrls(String url) {
        assertThatThrownBy(() -> Application.datasourceUrl(url, "ledger_test"))
            .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("DATABASE_URL");
    }

    /** Re-provision an existing database without changing its identity or data. */
    @Test
    void provisioningIsIdempotent() throws Exception {
        Application.provision("jdbc:postgresql://localhost:5432/postgres", "ledger_test", "postgres", "postgres");
        Application.provision("jdbc:postgresql://localhost:5432/postgres", "ledger_test", "postgres", "postgres");
        try (var connection = datasource.getConnection()) {
            assertThat(connection.getCatalog()).isEqualTo("ledger_test");
        }
    }

    /** Fail closed on invalid credentials without printing the supplied secret. */
    @Test
    void invalidCredentialsStopProvisioning() {
        assertThatThrownBy(() -> Application.provision("jdbc:postgresql://localhost:5432/postgres?connectTimeout=3",
                "ledger_test", "postgres", "invalid-test-password"))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("Database provisioning failed")
            .hasMessageNotContaining("invalid-test-password");
    }

    /** Prove unsafe configuration aborts actual Spring startup before datasource initialization. */
    @Test
    void invalidConfigurationPreventsBoot() {
        var application = new SpringApplication(Application.class);
        application.setWebApplicationType(WebApplicationType.NONE);
        assertThatThrownBy(() -> application.run(
                "--ledger.database.name=unsafe-name", "--ledger.database.maintenance-url=jdbc:postgresql://localhost:5432/postgres",
                "--spring.datasource.username=postgres", "--spring.datasource.password=postgres"))
            .hasStackTraceContaining("DB_NAME must be");
    }
}
