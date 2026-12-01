# Changelog

## Release verification and deployment

- Added separate backend/frontend container builds, nginx same-origin API proxy and SPA history fallback, explicit modern `docker-compose.yml`, and persistent PostgreSQL volume. Legacy `compose.yaml` remains available explicitly.
- Added guarded offline demo restoration and tests proving independent customer preservation; added real application restart/retry proof.
- Updated README with modern native/container setup, per-tier environment contracts, exact demo credentials/scenarios, safe restoration, API behavior and legacy rollback limitations.
- Expanded security, replay corruption, field-omission and browser isolation coverage; reformatted JSX without behavior changes.
- Final verification passed: 94 backend cases, 98 frontend cases, 32 desktop/mobile live journeys, Maven package, frontend production build and compose build. Twelve desktop/mobile images and accessibility/style/HTML evidence were inspected. Restart proof passed without duplicate movement.

### Breaking changes and migration notes
The new live application uses per-customer identities and PostgreSQL instead of shared legacy credentials and file journals. Original five accounts and eight records are imported only with explicit demo seeding, assigned to named owners; no ongoing file/database synchronization exists. New movements require UUID retry keys, and transfers are own-account only. Use the explicit modern compose filename, change local demo secrets before hosting, and stop writers before confirmed restoration. Original source/fixtures remain unchanged for parity and rollback. This fictional ledger does not claim payment-network integration or regulated-bank compliance.

## Modernization — searchable activity and statements

- Added owned transaction-history API with bounded zero-based paging, literal search, type/account filters and nondisclosing ownership checks.
- Preserves full seed and new-posting history fields and orders recent activity by journal sequence, not historical dates; count/page use a consistent PostgreSQL snapshot.
- Added account details, complete statement rows and recent dashboard timeline with URL-based filters, responsive layouts, loading/empty/error/retry states and working account/movement navigation.
- Verified five real-PostgreSQL history cases, seven activity/detail component cases, eight dashboard cases and strict TypeScript/Vite production build. Live history journeys are written but not yet executed.

All seven feature slices are implemented. Cross-feature integration, live browser/visual verification, container verification and publication remain release gates, not claimed results.

## Modernization — atomic own-account transfers

- Added owned-account transfer API and form with distinct source/destination validation and protections for frozen states, insufficient funds and destination balance capacity.
- Locks both accounts in stable order; one PostgreSQL transaction updates both balances, one globally unique operation reference, two linked history legs and its durable replay result.
- Shares the persistent retry-key namespace with deposits/withdrawals while preventing cross-endpoint fingerprint collisions.
- Added transfer confirmation showing both balances and linked legs, retained key/body after ambiguous failures, and working dashboard navigation.
- Verified eight transfer cases plus nine posting/parity regression cases, 25 transfer UI and eight dashboard cases, and strict TypeScript/Vite build. Live E2E specs remain deferred until final testing.

Transfers are restricted to accounts owned by the signed-in user. Searchable history views remain the final feature slice.

## Modernization — atomic deposits and withdrawals

- Added authenticated posting API, exact integer-cent arithmetic, frozen/overdraft/capacity protection, globally unique case-sensitive references and PostgreSQL-backed retry fingerprints/results retained indefinitely.
- Balance, operation, journal and saved response commit atomically; transaction-scoped locking protects concurrent withdrawals and identical requests. Failed operations leave no movement or journal record.
- Added retry-safe movement form, owned account selection, immediate reference/leg/balance confirmation and dashboard wiring.
- Added actual compiled-COBOL parity utility and comparison test using private fixture copies; original ledger files are unchanged.
- Verified eight PostgreSQL posting tests plus one parity comparison, 15 movement UI cases and eight dashboard cases, standalone oracle utility and strict TypeScript/Vite build. Fixed source JSON coercion to require string tokens without weakening validation tests.

Transfers and searchable history views remain subsequent planned slices. New submissions require a UUID Idempotency-Key; identical successful retries replay the original 201 response, changed payloads or new-key duplicate references return 409.

## Modernization — first-account creation

- Added authenticated `POST /api/v1/accounts` with validated text labels, generated noncolliding identifiers, owner-derived customer identity, ACTIVE status and zero balances.
- Added protected creation form and working dashboard entry links, confirmed account snapshot, validation/loading/retry and cancellation feedback.
- Fixed source defects detected by tests: field-local Jackson deserialization rejects boolean/numeric label coercion; conflict-safe inserts arbitrate both account unique indexes during concurrent ID collisions without masking CHECK or FK violations.
- Verified seven real-PostgreSQL account-creation cases and 11 frontend cases, plus eight dashboard and 19 login regression cases and the strict TypeScript/Vite build. Browser journey spec is written for later execution.

Money movement and searchable statements remain pending; legacy application and fixtures are preserved.

## Modernization — owned account overview

- Added owner-scoped account list/detail APIs and dashboard with total balance, individual statuses, URL-based search/filter, loading, empty and retry states.
- Added Flyway V3 PostgreSQL accounts, operations and journal integrity constraints, indexes and durable seed-import marker.
- Added opt-in transactional seed import: five named customer identities retain original accounts, openings and all eight historical records; Asha receives a separate zero-opening savings account. Repeated import does not reset data or adopt unrelated identities.
- Packaged unchanged original fixtures for standalone deployment; demo configuration and hints are opt-in.
- Verified 10 real-PostgreSQL migration/account tests, eight dashboard component cases, 19 affected login regression cases and the strict TypeScript/Vite build. Corrected a test mock to return a fresh Response per request rather than reuse a consumed body.

Original COBOL sources and fixtures remain unchanged. Account creation and posting/history UI are still planned subsequent slices; no live synchronization with legacy files is implied.

## Modernization — authentication slice

- Added login, current-user and logout routes under `/api/v1/auth` with opaque random bearer sessions, SHA-256 token hashes, eight-hour expiry and PostgreSQL-backed revocation.
- Added Flyway V2 session schema, bearer filtering and generic credential failures; public auth/health routes remain usable with stale tokens.
- Extended frontend routing, identity API client and session provider for sign-in, validated restoration and sign-out; added accessible login feedback and working signup/login navigation.
- Added 22 backend authentication cases and 19 frontend login/session cases plus a real-backend authentication E2E spec (written, not yet executed).
- Verified the combined 41 backend registration/authentication cases, 30 frontend cases and strict TypeScript/Vite build. Corrected MockMvc context-path request construction and a Testing Library type-invalid selector option without weakening expected results.

Accounts, seed migration and money movement remain subsequent planned slices. Backend expiry is authoritative; the frontend does not restore its optional local expiry timer on reload and instead validates the session through `/auth/me` and authenticated-request failures.

## Modernization — registration slice

- Added a Java 21 / Spring Boot 3.4.4 Maven backend in `backend/` with PostgreSQL/Hikari persistence and Flyway identity schema migration.
- Added validated registration at `POST /api/v1/auth/register`, normalized unique emails, salted BCrypt password hashing, public identity responses and structured validation/conflict errors.
- Added public health and fail-closed protected HTTP boundaries with configurable explicit CORS origins.
- Added a Vite/React/TypeScript frontend in `frontend/` with working home and signup routes, locally packaged Geist fonts, accessible validation, loading, success and recoverable error states.
- Added 19 real-PostgreSQL service/API registration tests and 11 frontend component tests, plus a registration Playwright spec for later live execution.
- Extended `.gitignore` for build outputs, dependencies, secrets and pipeline working files.

### Compatibility and migration
The original COBOL sources, web application, fixtures and baseline tests remain unchanged as the parity oracle. This slice creates only the identity schema; it does not yet migrate legacy accounts or history. Registration does not issue a session or create a financial account. Login, accounts and money movement are subsequent planned slices, not delivered capabilities yet.

Backend credentials and database settings are supplied through environment variables documented in `backend/.env.example`; Java reads `application.yml`, not a `.env` file. Tests use a separate `ledger_test` database. Passwords must meet both the 12–72 character rule and BCrypt's 72 UTF-8 byte ceiling.
