# Browser account workspace

Owner approved a browser UI for local running and later deployment, retaining
COBOL business logic. Owner selected a shared demo login and asked to keep this
first version focused. Documentation covers only operating this application.

## Delivery

Add a server-rendered Flask interface, served by Waitress in the existing Docker
environment. Pages: shared sign-in, overview/account search, account details,
deposit/withdraw form, and paginated transaction statement. Use responsive HTML
and local CSS, with no external asset service or frontend build toolchain.

Keep the existing COBOL executable and its business rules. A typed Python bridge
invokes fixed COBOL commands without a shell. It parses reports for display;
it never calculates balances, validates financial amounts or writes account and
journal records. One process-level lock serializes browser reads and postings
so simultaneous browser requests cannot race the single-user journal.

Retain accounts.dat and transactions.dat as persistence. A Docker named volume
keeps data across container restarts. Run one web instance and avoid terminal
commands or reset while the server is running. Adding a relational database,
account creation, transfers and multi-instance coordination is outside this unit.

## Value sources

Account IDs, customer names, statuses, opening/current balances and transaction
history come from COBOL reports. Account/transaction counts and total balance
come from COBOL summary output. New posting dates continue to come from COBOL's
runtime clock. Search, newest-first display and 20-row pagination are presentation
operations. New form references are random identifiers, validated by COBOL.

Local shared login: demo / LedgerDemo!2026. A public deployment must override
the default password. Flask signed sessions use a random persistent key unless
an operator supplies LEDGER_SECRET_KEY. Form posts use CSRF tokens, sign-out
requires POST, failed login attempts are bounded, and responses use restrictive
headers. Session lifetime: four hours. Deployment sits behind HTTPS; local
Compose binds to 127.0.0.1:8088. Waitress serves one process with four threads.

## Verification

Write integration tests before runtime implementation and observe failure.
Retain all 22 COBOL tests. New tests exercise HTTP login, exact COBOL-derived
balances, posting and rejection journeys, persisted readback, concurrent posts,
unknown accounts, frozen/empty/search/error states, CSRF, input boundaries,
escaped customer names and public configuration. Compile warnings remain errors.
Run the full standalone suite, then browser-check golden, empty and error paths,
desktop/mobile layout, and a container restart. Leave the app running locally
and restore original account/journal data after test postings.

No remote hosting target was supplied. Deliver a runnable local container and
deployment instructions; do not claim a remote deployment occurred.

## Verified result

The browser application is implemented. Forty integration tests passed, and a
real Chrome journey passed desktop/mobile states plus a container restart.
The overview, account, empty, rejection and sign-in screenshots were inspected.
See VERIFICATION.md for evidence and DEPLOYMENT.md for operating instructions.
