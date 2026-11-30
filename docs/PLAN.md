# Seeded COBOL account ledger

Owner requested a runnable COBOL application with seed data, selecting
`C:\Work\code\cobol-ledger-demo` as the standalone source location.

Implement a single-user terminal account ledger: five seeded accounts,
eight historical transactions, lookup, deposits, withdrawals, statements,
summary, explicit reset, native GnuCOBOL and Docker execution. Amounts are
decimal integer cents, with two fractional digits and a maximum balance of
9,999,999,999.99. References are globally unique. Rejected commands do not
append journal entries. Storage corruption must stop reads and writes.

Opening balances and customer names come from `seed/accounts.dat`; history
comes from `seed/transactions.dat`. The executable replays history for current
balances. New posting dates come from the runtime clock. All names/data are
fictional. Balances are a single demonstration currency with no FX conversion.

COBOL owns command handling, loading/validating records, monetary rules,
journal persistence and reports. Python builds, seeds/resets, launches and tests
the executable, and provides authenticated browser transport. External integration,
Git publication, concurrency or production banking guarantees are included.

Sequence: write integration tests and stub; observe failures; implement
COBOL modules and copybooks; compile with warnings; run tests and an actual
Docker persistent-volume demonstration; document commands and expected outputs.

Review the standalone project in this chat. No delegated review requested.

## Delivered

The planned COBOL app and developer utilities are implemented. The Docker build,
40 integration tests and a persistent-volume demo passed. Browser scope is
recorded in WEB_APP_PLAN.md. See VERIFICATION.md for commands, versions,
results and remaining platform verification boundaries.
