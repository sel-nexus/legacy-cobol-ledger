# Ledger account workspace

A fictional banking demonstration with a browser interface, a COBOL account
engine, five seeded accounts and eight historical transactions.

## Open the browser app locally

From this project directory:

```text
docker compose up --build -d web
```

On this Windows machine the project directory is
`C:\Work\code\cobol-ledger-demo`. Docker Desktop must be running with Linux
containers. Open **http://localhost:8088**.

- Username: **demo**
- Password: **LedgerDemo!2026**

The browser provides an account overview and search, account details, deposits,
withdrawals and paginated transaction statements. Frozen accounts are marked,
rejected transactions show an explanation, and empty statements have an empty
state. Sign out using the control at the top right.

All financial decisions and file storage remain in COBOL. Python provides web
transport, authentication, report formatting and developer utilities. Balances
and summary totals come from the COBOL executable.

## What database does it use?

**There is no database server.** COBOL reads two text files:

- `accounts.dat`: account/customer details, status and opening balance.
- `transactions.dat`: append-only transaction history in integer cents.

COBOL replays the journal to calculate current balances. Docker's named data
volume keeps these files across container restarts. Native execution uses
`data/`. An existing nonempty data directory is never silently reset.

Use one web instance. Do not run terminal postings or reset the working files
while the web service is running. The browser server serializes its own
requests, including simultaneous posting attempts.

## Seeded accounts

| Account | Customer | Status | Current seeded balance |
| --- | --- | --- | ---: |
| A1001 | Asha Rao | ACTIVE | 1000.00 |
| A1002 | Ben Carter | ACTIVE | 2750.00 |
| A1003 | Carlos Silva | ACTIVE | 800.00 |
| A1004 | Dina Patel | FROZEN | 5000.00 |
| A1005 | Emma Wilson | ACTIVE | 0.00 |

Total seeded balance: **9550.00**. All values use a single demonstration currency.
The source fixtures live in `seed/` and are not edited during normal use.

Try A1001: deposit 250.00, withdraw 100.00, then attempt to withdraw 2000.00.
The final balance is **1150.00**; the last withdrawal is rejected and does not
appear in history. Use a different reference for each intended new transaction.

## Run tests

```text
docker compose run --rm ledger test
```

The suite exercises the actual compiled COBOL executable and the authenticated
HTTP routes against temporary fixture copies. It does not modify your working
demonstration volume. See [verification](docs/VERIFICATION.md) for actual evidence.

## Terminal interface

With the web service stopped, the original terminal interface remains available:

```text
docker compose stop web
docker compose run --rm ledger menu
docker compose run --rm ledger accounts
docker compose run --rm ledger statement A1001
```

The `ledger` utility service is in the `tools` Compose profile. Explicit
`docker compose run ledger ...` commands activate it automatically.

Restore seed data and reopen the browser app:

```text
docker compose run --rm ledger reset --yes
docker compose up -d web
```

Reset intentionally replaces the two working data files and your new
transactions. For a narrated terminal scenario after reset, run
`docker compose run --rm ledger demo` while the web service is stopped.

## Native running and deployment

The [deployment guide](docs/DEPLOYMENT.md) covers native execution with GnuCOBOL
and Python, environment settings, container hosting, shared credentials and HTTPS.
For public hosting, set your own shared password and enable public mode. Local
demo credentials are not accepted in public mode.

## Source layout

```text
src/                 COBOL commands, storage, posting rules and reports
copybooks/           Shared COBOL state/request/result layouts
web/bridge.py        Fixed executable calls and typed report parsing
web/app.py           Authenticated HTTP routes and form/session protection
web/server.py        Portable Waitress launch
web/templates/       Server-rendered browser pages
web/static/          Local styles and icon
seed/                Original account and transaction fixtures
scripts/demo.py      Build, seed, reset, terminal/browser launch and tests
tests/               COBOL and web integration suites
docs/                Data contract, expected results, operation and evidence
```

See [DATA_FORMAT.md](docs/DATA_FORMAT.md) for file layouts and posting rules,
[EXPECTED_RESULTS.md](docs/EXPECTED_RESULTS.md) for the exact demonstration
outcomes, and [DEPENDENCIES.md](docs/DEPENDENCIES.md) for runtime packages.

This is a focused demonstration application with fictional data. Account
creation, transfers and multiple independently running servers are outside its
current scope. A failed command with an uncertain outcome must be checked in
the statement before resubmitting. Generated binaries and native working data
are excluded by `.gitignore`.
