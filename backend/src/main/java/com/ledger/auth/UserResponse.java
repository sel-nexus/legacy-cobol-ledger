package com.ledger.auth;

import java.util.UUID;

/** Expose only identity fields; never serialize a password or hash. */
public record UserResponse(UUID id, String name, String email) {
    /** Project an identity while its persistence transaction is open. */
    public static UserResponse from(User user) {
        return new UserResponse(user.getId(), user.getName(), user.getEmail());
    }
}
