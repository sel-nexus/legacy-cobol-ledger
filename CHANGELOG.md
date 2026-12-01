# Changelog

## Unreleased — modern customer workspace

### Added
- New `backend/` Java 21/Maven/Spring Boot REST service, real PostgreSQL with Flyway, bounded pooled persistence, safe DTOs and public `/api/health`.
- New `frontend/` React/Vite/TypeScript client with routed registration/sign-in/profile/accounts/account creation/money movement/history pages, responsive ledger styling, loading/error/empty/confirmation states, Vitest component tests and real-server Playwright specs.
- Registration, BCrypt credentials, revocable expiring database-backed bearer sessions, private owner-filtered accounts, ACTIVE zero-balance creation, deposit/withdrawal and atomic distinct own-account transfer.
- Decimal-string money policy: positive amounts with at most two fractional digits through 9999999999.99, exact cents/numeric storage, nonnegative bounded balances, frozen/insufficient-funds rejection, globally unique references and durable per-owner request-key deduplication. One unnamed demo currency, UTC dates, no rounding of excess precision, fees, interest or FX.
- Searchable bounded history with filters/pagination and transfer visibility from both owned accounts; unsuccessful postings do not create successful history.
- Validated digest-tracked original seed import: five accounts, total 9550.00, eight exact original historical entries, and a separate zero-balance demo customer. Startup import never silently restores live activity.

### Final demo/deployment slice
- Added `backend/src/main/java/com/ledger/demo/DemoReset.java` and `backend/src/test/java/com/ledger/demo/DemoResetTest.java`: explicit `--yes`, default-off environment gate, web-disabled CLI, status 0/2, verified owner-only restoration, session revocation, foreign-collision refusal and transaction rollback coverage on real PostgreSQL.
- Updated `backend/src/main/java/com/ledger/demo/SeedService.java`: import/reset share a transaction-scoped advisory lock and complete fixture validation; safe seed digest replacement on successful reset only.
- Updated `backend/src/main/resources/application.yml`, `backend/.env.example` and `frontend/.env.example` with the default-off reset/public demo hint contracts.
- Updated `frontend/src/identity/LoginPage.tsx` and `LoginPage.test.tsx`: exact public seeded credentials, configured/hidden hint cases and success/frozen/insufficient/independent-empty scenarios; added `frontend/e2e/demo.spec.ts`.
- Added `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, root `docker-compose.yml`: Java 21 multi-stage backend build from root context with original fixtures, unprivileged API runtime, independent frontend build, runtime nginx service-name proxy and SPA fallback, PostgreSQL 16 persistent volume and health-dependent startup.
- Replaced obsolete default-runtime instructions in root `README.md` with native Java/Maven/npm/PostgreSQL and explicit modern Compose usage, safe reset procedure and deployment caveats, retaining original COBOL commands and oracle documentation.

### Migration / breaking behavior
- The documented browser default is now the modern customer-specific app. Always use `docker compose -f docker-compose.yml`; the retained `compose.yaml`/root `Dockerfile` still select the legacy COBOL/Flask stack. Both browser stacks default to host port 8088.
- Modern sign-in uses email instead of legacy shared username. The primary demo customer owns all five imported accounts; legacy IDs/names remain provenance. New customer accounts are private and start at zero.
- PostgreSQL, Java 21 and Node 22 replace file-only/Python requirements for the modern path. Existing legacy working postings and sessions are **not automatically migrated**; modern and legacy state remain separate.
- Reset is CLI-only, requires stopping all backend servers, confirmation plus `DEMO_RESET_ENABLED=true`, and removes only verified demo owners' accounts/history/sessions. It never wipes all customers or converts PostgreSQL postings back into legacy files.
- Public demo hints are build-time Vite values, not secrets. Disable demo seed/hints for public deployments and externally override dummy credentials. Preserve persistent volumes and back up before migrations/reset; there is no automatic reverse migration.

### Review hardening
- Added identity omission/XSS and seed-limit tests, stale-session and logout race protection, URL-synchronized money forms, distinct activity landmarks, route titles and readable JSX.
- Added cross-feature HTTP integration tests, `verify_parity.py` for executable COBOL parity and restart readback, and desktop/mobile visual capture tooling.
- Corrected browser response waiters and the balance/status separator; switched container package mirrors to HTTPS after a sandbox network failure.

### Compatibility and verification
- Original COBOL sources, fixtures, Flask transport, tools, root legacy Dockerfile and compose.yaml remain unchanged as the parity oracle. New ownership/creation/transfers have no legacy equivalent.
- Test source additions do not imply executed results. Maven/PostgreSQL, integration/parity/restart, Playwright, desktop/mobile visual preflight and Compose verification are performed in final release verification; consult the current test report for actual commands/counts/results.
