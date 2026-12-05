package com.ledger;

import static org.assertj.core.api.Assertions.*;
import org.junit.jupiter.api.Test;

class DatabaseConnectionTest {
    @Test void uriCredentialsPreserveTlsAndDecodeOnlyOnce() {
        var db = DatabaseConnection.resolve("postgresql://demo:p%40ss%3Aword+%2521@db:5432/postgres?sslmode=require", "", "");
        assertThat(db.jdbcUrl()).isEqualTo("jdbc:postgresql://db:5432/postgres?sslmode=require");
        assertThat(db.username()).isEqualTo("demo");
        assertThat(db.password()).isEqualTo("p@ss:word+%21");
        assertThat(db.toString()).doesNotContain(db.password()).contains("redacted");
    }
    @Test void supportsPostgresAliasAndLegacyJdbcOverrides() {
        assertThat(DatabaseConnection.resolve("postgres://demo:dummy@db/postgres", "", "").username()).isEqualTo("demo");
        var db = DatabaseConnection.resolve("jdbc:postgresql://db/postgres?sslmode=verify-full", "legacy", "dummy");
        assertThat(db.username()).isEqualTo("legacy");
        assertThat(db.password()).isEqualTo("dummy");
        assertThat(db.jdbcUrl()).endsWith("?sslmode=verify-full");
    }
    @Test void supportsJdbcQueryCredentials() {
        var db = DatabaseConnection.resolve("jdbc:postgresql://db/postgres?user=demo&password=p%40ss&sslmode=require", "", "");
        assertThat(db.username()).isEqualTo("demo");
        assertThat(db.password()).isEqualTo("p@ss");
    }
    @Test void rejectsInvalidConfigurationWithoutLeakingInput() {
        for (String input : new String[]{"postgresql://demo:private@db", "http://demo:private@db/postgres", "postgresql://db/postgres", "postgresql://demo:private@db/postgres#bad"}) {
            assertThatThrownBy(() -> DatabaseConnection.resolve(input, "", ""))
                .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining("private");
        }
    }
}
