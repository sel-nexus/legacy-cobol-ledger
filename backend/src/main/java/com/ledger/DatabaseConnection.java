package com.ledger;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

/** Normalize privately supplied PostgreSQL URIs without logging credentials. */
record DatabaseConnection(String jdbcUrl, String username, String password) {
    static DatabaseConnection resolve(String input, String fallbackUser, String fallbackPassword) {
        try {
            String raw = input.startsWith("jdbc:") ? input.substring(5) : input;
            URI uri = URI.create(raw);
            if (!("postgresql".equals(uri.getScheme()) || "postgres".equals(uri.getScheme()))
                    || uri.getHost() == null || uri.getFragment() != null
                    || uri.getRawPath() == null || uri.getRawPath().length() < 2) {
                throw new IllegalArgumentException();
            }
            String user = fallbackUser == null ? "" : fallbackUser;
            String password = fallbackPassword == null ? "" : fallbackPassword;
            if (uri.getRawUserInfo() != null) {
                String[] credentials = uri.getRawUserInfo().split(":", 2);
                user = decode(credentials[0]);
                password = credentials.length == 2 ? decode(credentials[1]) : "";
            }
            String host = uri.getHost();
            if (host.contains(":") && !host.startsWith("[")) host = "[" + host + "]";
            String jdbc = "jdbc:postgresql://" + host + (uri.getPort() < 0 ? "" : ":" + uri.getPort())
                    + uri.getRawPath() + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
            // JDBC query credentials are supported by the PostgreSQL driver too.
            if (uri.getRawQuery() != null) {
                for (String field : uri.getRawQuery().split("&")) {
                    String[] pair = field.split("=", 2);
                    if (pair.length == 2 && decode(pair[0]).equals("user")) user = decode(pair[1]);
                    if (pair.length == 2 && decode(pair[0]).equals("password")) password = decode(pair[1]);
                }
            }
            if (user.isBlank()) throw new IllegalArgumentException();
            return new DatabaseConnection(jdbc, user, password);
        } catch (RuntimeException error) {
            throw new IllegalArgumentException("DATABASE_URL must be a valid PostgreSQL URI with credentials or JDBC URL with database credentials");
        }
    }

    private static String decode(String value) {
        // URI user-info uses literal plus, not form-encoded spaces.
        return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8);
    }

    @Override public String toString() { return "DatabaseConnection[redacted]"; }
}
