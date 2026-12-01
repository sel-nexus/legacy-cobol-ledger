# Ledger account workspace

A fictional customer banking demonstration. The modern browser app is a **Java 21 / Spring Boot REST backend + React / Vite / TypeScript frontend**, backed by **real PostgreSQL**. Registration, tab-private sessions, owned accounts, exact deposits/withdrawals, own-account transfers and searchable history are supported. The original COBOL engine, Flask browser transport and fixture tests remain untouched as the legacy compatibility oracle; they do not store the modern application's live data.

## Modern Compose demo

Docker with Linux containers and Compose v2 is required. From the repository root:

```sh
docker compose -f docker-compose.yml up --build -d
```

Open **http://localhost:8088** (override `FRONTEND_PORT`). Always specify `-f docker-compose.yml`: the retained `compose.yaml` selects the legacy stack instead.

- Email: **demo@ledger.example**
- Password: **LedgerDemo!2026**
- Independent customer: **other@ledger.example**, same demo password, one ACTIVE zero-balance account and empty history.

Frontend nginx listens on container port 80, proxies `/api/` to `backend:8080`, and provides SPA deep-link fallback. `BACKEND_UPSTREAM` overrides nginx's runtime upstream. Backend health is public `GET /api/health`; frontend health is `/healthz`. PostgreSQL 16 uses named volume `ledger-postgres`. `docker compose -f docker-compose.yml down` retains data; **do not add `--volumes` unless intentionally destroying every customer's data**. Database and backend ports are not published by this Compose file.

Compose defaults are deliberately public dummy demo credentials. Override `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME`, and optionally maintenance `DATABASE_URL`, `DB_SCHEMA`, `DEMO_EMAIL` and `DEMO_PASSWORD` through your shell or an untracked environment file. Changing `POSTGRES_PASSWORD` does not rotate an existing volume's database password. Compose aligns demo hints with backend demo credentials at frontend build time.

## Native modern development

Install Java 21, Maven 3.9+, Node 22 and PostgreSQL 16. Start a local PostgreSQL server, with a role that can access its maintenance database and create the named application database if absent. Backend uses a bounded Hikari pool; Flyway applies the committed migrations. No H2/in-memory substitute is used.

Backend example (POSIX shell; PowerShell users set equivalent `$env:NAME` values):

```sh
cd backend
export DATABASE_URL=jdbc:postgresql://localhost:5432/postgres
export DB_NAME=ledger
export DB_USERNAME=postgres
export DB_PASSWORD=postgres
export DB_SCHEMA=public
export SEED_ON_STARTUP=true
export LEDGER_SEED_DIR=../seed
mvn spring-boot:run
```

Backend listens on **8080** (`PORT`). Spring reads environment variables via `application.yml`; it does **not** automatically load `.env`. See `backend/.env.example` for the complete contract. `DATABASE_URL` identifies the maintenance connection; `DB_NAME` chooses the actual application database. `CORS_ALLOWED_ORIGINS` defaults to `http://localhost:5173`; `SESSION_TTL_SECONDS` defaults to 28800. Startup seeding defaults false unless explicitly enabled, validates both files, records a digest, and never resets already imported live balances. Changed fixture contents fail closed.

In another terminal:

```sh
cd frontend
npm ci
npm run dev
```

Open **http://localhost:5173**. `VITE_PORT` selects the dev listener; align backend CORS if changed. `API_PROXY_TARGET` is development-only, default `http://localhost:8080`. Built clients default to same-origin `VITE_API_BASE_URL=/api/v1`, never a baked backend host. Optional `frontend/.env.local` uses the names in `frontend/.env.example`. `VITE_DEMO_ENABLED=false` hides hints; `VITE_DEMO_EMAIL` / `VITE_DEMO_PASSWORD` are **public build-time strings** and must match seed credentials. Never put real customer credentials in Vite variables.

Independent builds and tests:

```sh
mvn -f backend/pom.xml test
mvn -f backend/pom.xml -DskipTests package
npm --prefix frontend test
npm --prefix frontend run build
# After real backend/frontend startup, using a disposable seeded database:
cd frontend
npm run test:e2e
```

JUnit tests require real PostgreSQL credentials and create distinct test databases/schemas. Playwright expects a fresh demo seed for seed-baseline journeys; posting journeys modify state. Restore between baseline-dependent runs, not against real customer data. Commands above are instructions, not a claim that every suite or deployment has been verified; use the current test report for execution evidence. Cross-feature integration, parity, persistence/restart and desktop/mobile visual verification belong to final release verification.

## Seeded accounts and scenarios

All five original accounts belong to the primary demo login; legacy names/IDs are provenance, not separate modern login identities.

| Account | Legacy customer | Status | Restored balance |
| --- | --- | --- | ---: |
| A1001 | Asha Rao | ACTIVE | 1000.00 |
| A1002 | Ben Carter | ACTIVE | 2750.00 |
| A1003 | Carlos Silva | ACTIVE | 800.00 |
| A1004 | Dina Patel | FROZEN | 5000.00 |
| A1005 | Emma Wilson | ACTIVE | 0.00 |

Total: **9550.00**, with the exact **eight** original history records from untouched `seed/`. A1005 has zero balance but still retains its original history. The independent `DEMO-OTHER` account starts at zero with no history.

After restore, deposit 250.00 to A1001, withdraw 100.00, then transfer 50.00 from A1001 to your own A1005: final balances **1100.00** and **50.00**. Withdraw 2000.00 from A1001 to demonstrate insufficient funds. Deposit/withdraw/transfer involving frozen A1004 is rejected unchanged. Give every intended posting a unique reference.

Amounts are positive decimal **strings**, at most two fractional digits, maximum **9999999999.99**; integer cents and PostgreSQL numeric avoid floating-point rounding. Balances cannot be negative or exceed that maximum. There is one unnamed demonstration currency, UTC posting dates, no fees, interest or FX. Transfers require distinct ACTIVE accounts owned by the signed-in customer and update both atomically. References are globally unique, 1–24 ASCII letters/digits/underscore/hyphen. Same-owner request-key + identical intent returns the saved result; changing intent with the same key conflicts. Rejected financial operations return 422 and create no successful-history row. For an uncertain network outcome, inspect history and retry unchanged details using the same key, never invent a fresh duplicate intent.

## Explicit modern demo reset (destructive, CLI only)

**Stop every backend instance before resetting**; the CLI cannot prove that remote servers are stopped. Back up the database first. There is **no public reset API**. Both exact `--yes` confirmation and `DEMO_RESET_ENABLED=true` are required. CLI disables web startup and startup seeding, uses the same PostgreSQL pool/config/Flyway, closes its context and exits **0** on success or **2** on denial/failure.

Compose, retaining the existing database container/volume:

```sh
docker compose -f docker-compose.yml stop frontend backend
docker compose -f docker-compose.yml run --rm --no-deps \
  -e DEMO_RESET_ENABLED=true --entrypoint java backend \
  -Dloader.main=com.ledger.demo.DemoReset \
  -cp /app/ledger.jar org.springframework.boot.loader.launch.PropertiesLauncher --yes
docker compose -f docker-compose.yml up -d backend frontend
```

Native, after stopping the running backend (run from `backend/`, same exported DB/demo settings):

```sh
DEMO_RESET_ENABLED=true java -Dloader.main=com.ledger.demo.DemoReset \
  -cp target/ledger-1.0.0.jar org.springframework.boot.loader.launch.PropertiesLauncher --yes
```

A completed original import and matching fixture digest/demo credentials are required. Reset removes accounts/transactions and sessions **only for the two verified demonstration owners**, retains their user rows, reimports five original balances/eight history plus independent zero account, and preserves unrelated customers/accounts/history/sessions/global references and other seed markers. Foreign identifier/reference collisions are refused. Validation precedes deletion; failed reimport rolls back deletion and seed bookkeeping. Original fixture files and legacy working files are never replaced. Keep `DEMO_RESET_ENABLED=false` normally. Changing demo passwords is not a credential migration or reset bypass.

## Deployment and migration caveats

The browser-facing default documented here is now modern, but legacy filenames remain. This is a fictional demo, not production banking software. Disable startup seed and demo hints on public deployments; do not expose shared demo credentials or reset tooling. Deploy HTTPS with appropriate proxy headers, a restricted CORS allowlist, managed secrets, database TLS and backups. Database provisioning currently needs maintenance connectivity and permission to create an absent target; pre-provision the target and grant least necessary privileges where possible. Review Flyway migrations before applying them. Preserve the named volume and verify recovery separately.

There is no automated migration of legacy working-file postings or legacy shared login sessions. Only original fixtures are imported with an explicit demo ownership mapping. Modern sessions are database-backed bearer tokens in browser `sessionStorage`, with expiry and sign-out revocation. Legacy and modern databases/volumes are separate. To revert the UI, stop the modern stack and launch the legacy stack explicitly; this does not convert PostgreSQL activity back into COBOL files. Do not drop modern databases as a rollback shortcut.

## Retained legacy COBOL path and parity oracle

The original `src/`, `copybooks/`, `web/`, `scripts/`, `tests/`, root `Dockerfile`, `compose.yaml` and `seed/` remain the legacy implementation. Its two UTF-8 data files use integer-cent openings and journal replay, with native working files under `data/`; it has no database server. Legacy web uses shared username **demo** / password **LedgerDemo!2026**, not modern email registration.

```sh
docker compose -f compose.yaml up --build -d web
docker compose -f compose.yaml run --rm ledger test
docker compose -f compose.yaml stop web
docker compose -f compose.yaml run --rm ledger menu
docker compose -f compose.yaml run --rm ledger accounts
docker compose -f compose.yaml run --rm ledger statement A1001
docker compose -f compose.yaml run --rm ledger reset --yes
docker compose -f compose.yaml run --rm ledger demo
docker compose -f compose.yaml up -d web
```

The legacy `ledger` utility is in the `tools` profile; explicit `run ledger` activates it. Stop legacy web before terminal postings or legacy reset. Legacy reset replaces its working files and new transactions, unlike the owner-scoped modern reset. Both stacks default to host port 8088: do not launch both browser services on that port simultaneously.

With GnuCOBOL and Python installed, original native commands remain:

```sh
python scripts/demo.py build
python scripts/demo.py menu
python scripts/demo.py accounts
python scripts/demo.py statement A1001
python scripts/demo.py test
python scripts/demo.py reset --yes
python scripts/demo.py demo
python scripts/demo.py serve
```

The compiled COBOL executable and original fixture copies are the parity oracle for exact replay and supported deposit/withdrawal outcomes; new registration/account creation/own-transfer policies have no legacy equivalent. See [data formats](docs/DATA_FORMAT.md), [expected outcomes](docs/EXPECTED_RESULTS.md), [legacy deployment](docs/DEPLOYMENT.md) and [legacy verification](docs/VERIFICATION.md). Those legacy guides describe the old runtime, not PostgreSQL setup.

## Source layout

- `backend/`: independent Spring/Maven API, PostgreSQL repositories, Flyway, seed/reset CLI and JUnit tests.
- `frontend/`: independent React/Vite SPA, component tests, Playwright specs, nginx deployment.
- `docker-compose.yml`: modern frontend/backend/PostgreSQL stack.
- `src/`, `copybooks/`, `web/`, `scripts/`, `tests/`: retained COBOL/Flask tooling and oracle tests.
- `seed/`: untouched original fixtures shared as read-only import input.
- `compose.yaml`, root `Dockerfile`: retained legacy stack.
- `CHANGELOG.md`: replacement features, migration/breaking behavior and changed paths.
