# Modern Account Management

Java 21 / Spring Boot 3.5.11, Maven, PostgreSQL and Vite/React/TypeScript replace the live COBOL ledger while preserving its fixtures and runnable parity oracle. Fictional demo funds only; no external bank or payment integration or compliance certification.

## Run the modern application

```sh
docker compose -f docker-compose.yml up --build -d
```

Open http://localhost:8088. The explicit compose filename is important: `compose.yaml` still describes the legacy application. Modern data persists in the separate `modern-ledger-data` named volume. Do not delete volumes to reset a demo.

Demo users: `asha@example.com`, `ben@example.com`, `carlos@example.com`, `dina@example.com`, `emma@example.com`. Local demo password: `LedgerDemo!2026`. Each sees only their own original account/history; Asha also owns separate zero-opening demo savings. Original balances are 1000.00, 2750.00, 800.00, 5000.00 (frozen), and 0.00 units; original eight historical records retain dates and references. Change demo/database passwords before hosting. Disable `SEED_ON_STARTUP` for non-demo environments; frontend hint build flag must match.

### Native development

Install Java 21, Maven, Node 24 and PostgreSQL 16. Supply `DATABASE_URL=jdbc:postgresql://localhost:5432/postgres`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD`, `CORS_ALLOWED_ORIGINS=http://127.0.0.1:5173`, and optionally `SEED_ON_STARTUP=true` in the process environment. Java reads `backend/src/main/resources/application.yml`, not `.env`. The startup datasource provisions DB_NAME if absent (requires CREATE DATABASE), then Flyway applies schema migrations. For production, preprovision with separate migration authority and least-privilege runtime credentials.

```sh
mvn -f backend/pom.xml spring-boot:run
# separate terminal
cd frontend
npm ci --no-bin-links
node node_modules/vite/bin/vite.js --host 127.0.0.1
```

Per-tier configuration contracts: `backend/.env.example` and `frontend/.env.example`. Vite client uses same-origin `/api/v1`; dev proxy target is `API_PROXY_TARGET`. Docker nginx proxies to backend:8080 and provides SPA deep-link fallback. Set `LEDGER_PORT`, database settings, demo flags/password and explicit `CORS_ALLOWED_ORIGINS` through the host environment. Put HTTPS in front for public hosting, use secret management and database backups; no production banking guarantees are claimed.

### Demonstrate

Register a new profile, sign in, create two accounts, deposit 250.00, withdraw 100.00, transfer 25.00 and review both statements. Attempt an overdraft and duplicate reference; neither moves funds. Sign in as Dina to demonstrate frozen rejections. Search accounts and filter activity. All amounts are fictional single-currency units with exact integer cents, no floating-point rounding. References are globally case-sensitive unique 1–24 ASCII letters/digits/underscore/hyphen. Transfers require two distinct owned active accounts.

Every movement needs a UUID `Idempotency-Key`. Identical successful retries return the original 201 response without another movement; changed body with the same key or an existing reference with a new key returns 409. Retry records persist indefinitely. Failed operations roll back balance, operation and journal together. UI retains the exact non-secret key/body in tab storage scoped to the current session after an ambiguous response, including navigation/reload; it never automatically reposts. Sessions use random opaque bearer tokens stored only as hashes in PostgreSQL; sign-out revokes the server session.

### Restore demo data safely

Stop application writers first. This command deletes only data owned by the five marked demo identities, including their newly created accounts and sessions; independently registered customers remain untouched. It requires the completed import marker and five known owners and refuses ambiguous ownership.

```sh
docker compose -f docker-compose.yml stop backend
# rebuild images after pulling source changes
# run offline; set SEED_ON_STARTUP=false to avoid a concurrent bootstrap
 docker compose -f docker-compose.yml run --rm -e SEED_ON_STARTUP=false -e DEMO_RESET_ENABLED=true backend --spring.main.web-application-type=none --reset-demo --confirm-demo-reset
docker compose -f docker-compose.yml up -d backend
```

For native execution, build the JAR then run the same arguments with DEMO_RESET_ENABLED=true and database env settings. Never reset while another app instance writes. Back up PostgreSQL before intentional restoration. Rollback of modernization uses the preserved legacy compose and fixtures; PostgreSQL updates are not synchronized back to COBOL file journals.

### Verify

```sh
python3 scripts/demo.py build
python3 scripts/demo.py test  # needs Python requirements in a fresh venv
mvn -f backend/pom.xml test   # supply test DB credentials; the test profile fixes the isolated database as ledger_test
cd frontend
node node_modules/vitest/vitest.mjs run
npm run build
# real Postgres and credentials required, disposable ledger_e2e database per run
TMPDIR=/tmp node node_modules/@playwright/test/cli.js test
```

Playwright 1.58.2 uses full Chromium; provision its matching browser with the local CLI if absent. `scripts/parity.py` invokes actual compiled COBOL on private fixture copies; Maven LegacyParityTest compares equivalent results and complete histories. `python3 scripts/restart-proof.py verify` runs a dedicated container before/restart/after proof against localhost:8088 without duplicate movement. The Python proof stores its temporary bearer evidence outside the repository; do not publish that file.

Verified in this revision: 40 original baseline tests; 172 modern Java tests including two cross-feature integration cases; 142 React component tests; 40 real desktop/mobile browser journeys; production Java and TypeScript/Vite builds; three-service Compose build/start; and restart persistence of user/session, balance, journal and identical retry. Captured desktop/mobile login, loading, dashboard, empty, statement and validation-error states with accessibility, font and overflow evidence; inspected representative screenshots and corrected header spacing and mobile selector overflow. Browser checks use TMPDIR=/tmp in the sandbox and the matching Chromium cache. See the stage test report for exact counts and command evidence. API health is `/api/health`; business routes are `/api/v1/auth`, `/accounts`, `/transactions`, `/transfers`. No admin/status-change endpoint exists.

## Preserved legacy application and oracle

The following original operating notes apply only to the preserved COBOL application. Use `docker compose -f compose.yaml` for every legacy compose command below to avoid the modern services.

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
