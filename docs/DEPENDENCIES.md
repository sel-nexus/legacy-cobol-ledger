# Build and runtime dependencies

The Docker environment uses the official multi-platform Python 3.12 Debian
Bookworm slim image and installs Debian's `gnucobol` package over HTTPS.
GnuCOBOL supplies `cobc`, its COBOL runtime, decimal arithmetic support and the
C compiler toolchain. The browser transport installs Flask 3.1.3 and Waitress
3.0.2 from requirements.txt. No npm dependencies or frontend build tools are
required. Terminal tooling uses the Python standard library.

Configuration: Dockerfile, compose.yaml, requirements.txt and scripts/demo.py. The image tag follows
upstream maintenance and Debian package security updates; rebuilding later may
resolve updated versions. See VERIFICATION.md for the versions actually tested.

Flask is maintained by Pallets (BSD-3-Clause); Waitress by the Pylons Project
(ZPL-2.1). Both run on supported Windows, Linux and macOS Python environments.
Waitress runs one process with multiple threads. The application serializes
COBOL calls within that process. Flask supplies HTTP/session/template transport,
not financial decisions or a database. Reference documentation:
[Flask](https://flask.palletsprojects.com/en/stable/),
[Waitress deployment](https://flask.palletsprojects.com/en/stable/deploying/waitress/).

Optional browser verification uses Playwright 1.65.2 (Apache-2.0), pinned in
requirements-browser.txt. It is not installed in the production image. The
browser test uses an installed Chrome channel and temporary browser profiles.
See [Playwright](https://playwright.dev/python/docs/browsers) for supported browser
setup. This run used isolated temporary Windows packages without changing the
host's global Python environment.

Python: PSF license. GnuCOBOL compiler: GPL; runtime: LGPL. The application source
does not incorporate compiler/runtime source. Refer to installed package notices
and upstream licenses when distributing a compiled bundle.

The source and launcher use portable APIs. Docker runs Linux containers and its
upstream base image supplies architecture-specific builds. This run verifies
Linux x86_64 through Docker Desktop on Windows only; other OS/CPU combinations
remain unverified.
