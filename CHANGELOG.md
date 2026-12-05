# Changelog

## Modern Account Management modernization
This run modernizes the adopted COBOL ledger in place with a Java 21 / Spring Boot 3.5.11 Maven API, React TypeScript/Vite customer portal and real PostgreSQL persistence. Reviewed feature implementations were reused from `brownfield/t76digiai0000740930112621104614`, then adapted, tested and committed individually on this run's work branch. The original COBOL source, Python web reference, fixtures and tests remain intact.

### Features
- Validated customer registration, normalized unique emails and BCrypt password hashes.
- Opaque expiring bearer sessions, database token digests, identity restoration and server-side revocation on sign-out.
- Owner-isolated account overview/detail, account creation with zero opening balance, search/status filters and useful empty/error/loading states.
- Atomic deposits, withdrawals and transfers with exact cents, frozen-account and insufficient-funds rejection, globally unique case-sensitive references and durable UUID idempotency receipts.
- Recoverable uncertain requests: exact request body/key survives tab navigation/reload, remains scoped to the current session and is cleared only after a definite outcome. Corrupt pending storage is discarded safely; no automatic reposting occurs.
- Complete owned transaction statements and dashboard timeline with dates, types, amounts, references, status, resulting balances and URL-based search/filter/pagination.
- Transactional opt-in migration of all five original accounts and eight journal records. Each original customer retains their own account; Asha also has separate zero-balance demo savings for an owned transfer demonstration.
- Responsive teal banking portal, locally bundled typography, demo-account selector and sign-out throughout protected pages.

### Modified files and deployment
Existing `.gitignore` and `README.md` were extended. New `backend/` contains feature controllers/services/repositories, Flyway identity/session/ledger schema and real-PostgreSQL tests; `frontend/` contains routed pages, typed clients, component tests and eight Playwright feature specs. New tier Dockerfiles/nginx configuration and explicit `docker-compose.yml` deploy frontend, backend and PostgreSQL. Added parity and restart-proof scripts; preserved `compose.yaml` for the legacy runtime. Pipeline plan/test/metadata files stay outside git; final graph is tracked.

### Compatibility, migration and breaking changes
The modern runtime replaces the shared-login customer experience with per-customer identities and JSON APIs under `/api/v1`. Data is in PostgreSQL, not synchronized with legacy text journals. Original seed balances, references and dates are preserved. Use `docker compose -f docker-compose.yml` for modern deployment and `-f compose.yaml` for the legacy reference. Java configuration reads environment variables through application.yml; dummy examples are per tier. Seed conflicts fail startup rather than reset user data. The guarded offline demo reset removes only marked demo-owned data and preserves independently registered customers. Supply real secrets, HTTPS and backups for hosting; this remains fictional funds, not a production banking certification.

### Verification
Legacy baseline build and 40 tests passed. Final Java suite: 172 passed including two integration cases; React: 142 passed; real browser: 40 desktop/mobile journeys passed. Java packaging, strict TypeScript/Vite production build and Compose build/start passed. Restart proof preserved identity/session, balance, journal and identical retry without duplication. Independent test critic: PASS, score 1.0, zero high failures. Visual capture confirmed loaded fonts and no horizontal overflow across twelve representative states; inspected representative screenshots and fixed spacing/selector issues. The initial browser CORS mismatch was corrected with an explicit exact allowed origin; no security assertions were weakened.
