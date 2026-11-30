# Verification

## Browser application — 2026-12-01

- Built the complete browser image with the unchanged COBOL business modules,
  Flask 3.1.3, Waitress 3.0.2 and unprivileged container user 10001:10001.
- All **40 integration tests passed**: 22 compiled COBOL tests and 18 web tests.
  The unprivileged run reported 2.121 seconds. Tests include authenticated HTTP
  posting/rejection, restart readback, simultaneous withdrawal serialization,
  reference uniqueness, frozen/empty/error states, CSRF and escaped records.
- Real headless Google Chrome tested the running local service: login, account
  overview, deposit 250.00, withdraw 100.00, rejection of 2000.00, empty and
  frozen accounts, empty search, desktop and 390px mobile layouts, and sign-out.
- The actual web container was restarted during that browser journey. The same
  browser session remained signed in and A1001 still showed **1150.00**.
- Screenshots of login, overview, account, rejected transaction, empty statement
  and mobile pages were visually inspected. They are machine-local verification
  artifacts, outside this standalone source project.
- The first browser run found phone-width horizontal overflow from a visually
  hidden table header escaping its scroll container. The CSS containing block
  was corrected; the real-browser width assertions and full journey then passed.
- A malformed overlong account URL initially returned an unavailable-service
  response. A regression test reproduced it; the route now rejects invalid IDs
  at its boundary before invoking COBOL.

The Docker data volume retains the two text files; there is no database server.
Only browser transport/authentication/presentation were added in Python.
Persistence, balances and posting rules remain in COBOL. Existing root-owned
demo data received user 10001 ownership without changing its contents.

Desktop UI automation encountered a Windows access restriction and a mismatched
window capture. No unverified desktop coordinates were used. Browser verification
instead used an isolated Playwright 1.65.2 package and installed Chrome, without
changing global host Python packages or production runtime dependencies.

No remote host/domain was supplied or deployed. Native Windows/macOS and ARM
runtime execution remain unverified; Docker Desktop/Linux x86_64 was tested.
No Git initialization, commit or push was performed.

## Original terminal application — 2026-11-30

Verified locally through Docker Desktop on Windows x86_64, using Linux
containers. Native Windows/macOS binaries and ARM execution were not tested.
No COBOL compiler was installed on the Windows host.

## Build and tests

- `docker compose build`: passed.
- GnuCOBOL `cobc` 3.1.2.0, GCC 12.2.0, Python 3.12.16 inside the image.
- Compiler flags: `-x -free -Wall -Wextra -Wno-terminator -Werror`.
  The optional explicit-terminator style warning is disabled; the source uses
  ordinary COBOL statement/paragraph termination. Other enabled warnings fail
  the build. Final compilation produced no warnings.
- `docker compose run --rm -T ledger test`: **22 tests passed**, 0.812 seconds
  for the reported suite run. This time is a small-fixture test observation,
  not a capacity/performance claim.
- The original 15 tests failed against the unimplemented stub. The first
  implementation passed them. Additional tests reproduced closed-input menu
  spinning and acceptance of an unterminated journal; both were corrected and
  passed in the final 22-test suite.

Coverage includes seeded balances, separate-process persistence, exact cents,
overdraft/frozen/missing-account rejection, malformed amounts, maximum balance,
unique references, summaries, malformed/duplicate persisted records, calendar
dates, unknown journal accounts, empty journals, CRLF inputs, terminal menu
entry-to-posting, EOF exit, explicit reset, and no silent reseeding of damaged
storage. Tests use temporary data and do not change the demonstration volume.

## Actual local demonstration

Executed these Compose commands in the standalone project:

1. `reset --yes`: five accounts and eight historical entries restored.
2. `demo`: A1001 balance 1000.00 → deposit 250.00 → 1250.00 → withdraw 100.00
   → 1150.00; attempted withdrawal of 2000.00 rejected with INSUFFICIENT_FUNDS.
3. `account A1001` in a fresh container: **1150.00**, proving persistence across
   command/container exit. Statement contained the two successful demo entries.
4. `summary`: 5 accounts, 10 transactions, total balance **9700.00**.
5. `reset --yes`, then `summary`: 5 accounts, 8 transactions, total **9550.00**.

The application was left at that final clean seed state. The Docker image is
`cobol-ledger-demo:local`, with the app's own Compose volume
`cobol-ledger-demo_ledger-data`. No unrelated Docker objects were removed.

## Boundaries

The initial Debian package download over HTTP was refused by this environment.
The final Dockerfile uses an official Python base containing certificate trust
and HTTPS Debian sources; no TLS verification was disabled.

No native compiler installation, Git initialization, commit, push, repository
publication or remote deployment was performed. Code review was performed in
this chat; no independent agent review was requested. No remaining known failures
in the executed checks.
