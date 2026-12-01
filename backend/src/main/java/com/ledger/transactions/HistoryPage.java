package com.ledger.transactions;

import java.util.List;

/** Pair a bounded zero-based journal window with its matching snapshot count. */
public record HistoryPage(List<HistoryRecord> items, long total, int page, int size) {}
