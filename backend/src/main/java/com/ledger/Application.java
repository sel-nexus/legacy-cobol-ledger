package com.ledger;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Map;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Start the modern runtime without exposing customer or financial data. */
@SpringBootApplication
public class Application {
    /** Boot the API with environment-driven database settings. */
    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }

    /** Provision the database before any datasource or Flyway singleton is created. */
    @Bean
    static BeanFactoryPostProcessor databaseProvisioning(ConfigurableEnvironment environment) {
        return factory -> {
            var database = DatabaseConnection.resolve(
                    environment.getRequiredProperty("ledger.database.maintenance-url"),
                    environment.getProperty("spring.datasource.username", ""),
                    environment.getProperty("spring.datasource.password", ""));
            String base = database.jdbcUrl();
            String name = environment.getRequiredProperty("ledger.database.name");
            String target = datasourceUrl(base, name);
            provision(base, name, database.username(), database.password());
            environment.getPropertySources().addFirst(new MapPropertySource(
                    "provisionedDatabase", Map.of("spring.datasource.url", target,
                            "spring.datasource.username", database.username(),
                            "spring.datasource.password", database.password())));
        };
    }

    /** Replace only the database path, preserving JDBC host and query settings.
     * Args: maintenanceUrl is the PostgreSQL maintenance JDBC URL; name is the target identifier.
     * Returns: the application datasource URL.
     * Raises: IllegalArgumentException when configuration is unsafe or malformed.
     */
    static String datasourceUrl(String maintenanceUrl, String name) {
        if (name == null || !name.matches("[a-zA-Z_][a-zA-Z0-9_]{0,62}")) {
            throw new IllegalArgumentException("DB_NAME must be a PostgreSQL identifier of 1 to 63 ASCII characters");
        }
        if (maintenanceUrl == null || !maintenanceUrl.matches("jdbc:postgresql://[^/?#]+/[^?#]+(?:\\?[^#]*)?")) {
            throw new IllegalArgumentException("DATABASE_URL must be a PostgreSQL maintenance JDBC URL");
        }
        int query = maintenanceUrl.indexOf('?');
        int path = maintenanceUrl.indexOf('/', "jdbc:postgresql://".length());
        return maintenanceUrl.substring(0, path + 1) + name
                + (query < 0 ? "" : maintenanceUrl.substring(query));
    }

    /** Create an absent database in autocommit mode; tolerate concurrent creation.
     * Raises: IllegalStateException if maintenance connectivity or provisioning fails.
     */
    static void provision(String base, String name, String username, String password) {
        datasourceUrl(base, name);
        try (var connection = DriverManager.getConnection(base, username, password)) {
            connection.setAutoCommit(true);
            try (var query = connection.prepareStatement("SELECT 1 FROM pg_database WHERE datname = ?")) {
                query.setString(1, name);
                try (var result = query.executeQuery()) {
                    if (result.next()) {
                        return;
                    }
                }
            }
            try (var statement = connection.createStatement()) {
                statement.executeUpdate("CREATE DATABASE \"" + name + "\"");
            } catch (SQLException error) {
                if (!"42P04".equals(error.getSQLState())) {
                    throw error;
                }
            }
        } catch (SQLException error) {
            // Do not include JDBC URLs or credentials in startup diagnostics.
            throw new IllegalStateException("Database provisioning failed (SQL state " + error.getSQLState() + ")");
        }
    }

    /** Serve only public liveness information. */
    @RestController
    static class HealthController {
        /** Return liveness independently of customer identity and financial records. */
        @GetMapping("/api/health")
        Map<String, String> health() {
            return Map.of("status", "UP");
        }
    }
}
