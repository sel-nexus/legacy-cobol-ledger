package com.ledger.identity;

import java.util.UUID;

/** Expose customer identity without credentials or storage internals. */
public record User(UUID id, String name, String email) {}
