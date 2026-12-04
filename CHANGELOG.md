# Changelog

## Modernization in this run
- Preserved original COBOL source, immutable fixtures, terminal tools and legacy Python web application as the financial parity reference.
- Added a Java 21 / Spring Boot 3.5.11 Maven runtime with real pooled PostgreSQL persistence, environment-driven database provisioning and Flyway migrations.
- Added secure registration and login, BCrypt passwords, opaque expiring sessions stored as token digests, and server-side sign-out revocation.
- Reused reviewed feature code from branch brownfield/t76digiai0000740930112621104614; retained this run's tested bootstrap and patched dependencies rather than adopting old configuration or verification claims.
- Added a React TypeScript/Vite portal with locally bundled typography, signup/login, validation, loading/error states and service availability screen.
- Added owned account overview and direct-detail APIs, dashboard search/status filters and transactional import of all five original accounts and eight journal records. Each original customer has an isolated demo identity; Asha also has a clearly labeled zero-balance savings account for transfers. Repeated startup does not reset existing balances or adopt unrelated users.

## Compatibility and migration
The modern runtime stores data in PostgreSQL; it is not synchronized with legacy text files. All original five seed balances, eight references and historical dates are retained in the new schema. Demo import is explicitly controlled by SEED_ON_STARTUP; failed/conflicting imports stop startup. Java reads application.yml with environment values documented in backend/.env.example. No production secrets are committed.

## Verification so far
Legacy baseline: 40 tests and native COBOL build passed. Availability: 21 backend and 11 React tests passed. Registration: 19 backend tests and 11 React tests passed. Authentication: 22 backend and 19 React tests passed. Strict TypeScript/Vite build passed after identity adaptation; npm audit reports zero advisories after compatible dependency updates. Account import verification and remaining features are in progress; no final browser/deployment result is claimed yet.
