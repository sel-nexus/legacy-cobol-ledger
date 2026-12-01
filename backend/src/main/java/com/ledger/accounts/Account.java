package com.ledger.accounts;

/** Expose only owned account display data, retaining exact decimal strings and legacy provenance. */
public record Account(String id, String name, String customerId, String customerName, String status, String balance) {}
