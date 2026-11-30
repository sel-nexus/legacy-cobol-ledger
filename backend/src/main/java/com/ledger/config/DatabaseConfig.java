package com.ledger.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URI;
import java.sql.DriverManager;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/** Provision the dedicated database before returning the pool consumed by Flyway. */
@Configuration
public class DatabaseConfig {
    /** Create an idempotently provisioned pool without logging connection secrets.
     * Args: env supplies maintenance credentials and the isolated database name.
     * Returns: the application pool, closed by Spring on shutdown.
     * Raises: SQLException when provisioning or connectivity fails.
     */
    @Bean(destroyMethod = "close")
    public DataSource dataSource(Environment env) throws SQLException {
        String base = env.getRequiredProperty("ledger.database-url");
        String name = env.getRequiredProperty("ledger.db-name");
        String user = env.getRequiredProperty("ledger.db-username");
        String password = env.getRequiredProperty("ledger.db-password");
        if (!name.matches("[a-z][a-z0-9_]{0,62}")) {
            throw new IllegalArgumentException("DB_NAME must be a lowercase database identifier.");
        }
        if (!base.startsWith("jdbc:postgresql://")) {
            throw new IllegalArgumentException("DATABASE_URL must be a PostgreSQL maintenance JDBC URL.");
        }
        URI uri = URI.create(base.substring(5));
        if (!"/postgres".equals(uri.getPath()) || uri.getUserInfo() != null) {
            throw new IllegalArgumentException("Use the postgres maintenance database and separate credentials.");
        }
        try (var connection = DriverManager.getConnection(base, user, password)) {
            connection.setAutoCommit(true);
            try (var query = connection.prepareStatement("SELECT 1 FROM pg_database WHERE datname = ?")) {
                query.setString(1, name);
                try (var rows = query.executeQuery()) {
                    if (!rows.next()) {
                        try (var create = connection.createStatement()) {
                            create.executeUpdate("CREATE DATABASE \"" + name + "\"");
                        } catch (SQLException ex) {
                            if (!"42P04".equals(ex.getSQLState())) {
                                throw ex;
                            }
                        }
                    }
                }
            }
        }
        String target = "jdbc:postgresql://" + uri.getRawAuthority() + "/" + name
                + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
        var config = new HikariConfig();
        config.setJdbcUrl(target);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(10);
        config.setMinimumIdle(1);
        config.setConnectionTimeout(10000);
        return new HikariDataSource(config);
    }
}
