# Changelog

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
