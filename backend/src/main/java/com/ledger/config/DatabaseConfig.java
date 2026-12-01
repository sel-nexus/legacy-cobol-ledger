package com.ledger.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.DriverManager;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Provision the named database before constructing its bounded connection pool. */
@Configuration
public class DatabaseConfig {
    /** Validate an SQL identifier before using it in database or schema configuration. */
    private static String identifier(String value) {
        if (!value.matches("[a-zA-Z_][a-zA-Z0-9_]{0,62}")) {
            throw new IllegalArgumentException("Invalid database or schema name");
        }
        return value;
    }

    /** Compose a target JDBC URL while preserving maintenance URL connection options. */
    public static String targetUrl(String maintenanceUrl, String databaseName) {
        identifier(databaseName);
        if (!maintenanceUrl.startsWith("jdbc:postgresql://")) {
            throw new IllegalArgumentException("DATABASE_URL must be a PostgreSQL maintenance JDBC URL");
        }
        int query = maintenanceUrl.indexOf('?');
        String base = query < 0 ? maintenanceUrl : maintenanceUrl.substring(0, query);
        int slash = base.lastIndexOf('/');
        if (slash < "jdbc:postgresql://".length()) {
            throw new IllegalArgumentException("DATABASE_URL must include a maintenance database path");
        }
        return base.substring(0, slash + 1) + databaseName
            + (query < 0 ? "" : maintenanceUrl.substring(query));
    }

    /** Create only an absent database, then provide pooled connections for Flyway and JDBC. */
    @Bean
    public DataSource dataSource(
        @Value("${ledger.database-url}") String url,
        @Value("${ledger.database-name}") String name,
        @Value("${ledger.database-username}") String username,
        @Value("${ledger.database-password}") String password,
        @Value("${ledger.database-schema}") String schema) throws SQLException {
        String target = targetUrl(url, name);
        identifier(schema);
        try (var connection = DriverManager.getConnection(url, username, password)) {
            connection.setAutoCommit(true);
            try (var query = connection.prepareStatement("SELECT 1 FROM pg_database WHERE datname = ?")) {
                query.setString(1, name);
                try (var rows = query.executeQuery()) {
                    if (!rows.next()) {
                        try (var statement = connection.createStatement()) {
                            statement.executeUpdate("CREATE DATABASE "+ (char) 34 + name + (char) 34);
                        } catch (SQLException exception) {
                            if (!"42P04".equals(exception.getSQLState())) throw exception;
                        }
                    }
                }
            }
        }
        var config = new HikariConfig();
        config.setJdbcUrl(target);
        config.setUsername(username);
        config.setPassword(password);
        config.setSchema(schema);
        config.setMaximumPoolSize(8);
        config.setMinimumIdle(1);
        config.setConnectionTimeout(10000);
        return new HikariDataSource(config);
    }
}
