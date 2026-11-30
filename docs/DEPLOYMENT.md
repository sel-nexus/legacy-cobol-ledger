# Run and share the browser application

## Local Docker startup

From this project directory, run:

```text
docker compose up --build -d web
```

Visit http://localhost:8088 and sign in with username **demo** and password
**LedgerDemo!2026**. These are local demonstration credentials. The default port
is bound to this computer only. Docker Desktop must use Linux containers.

Stop the browser server with `docker compose stop web`. The named `ledger-data`
volume retains accounts, transactions and the session signing key. Normal app
startup seeds missing/empty working data once, without resetting existing data.

## Container hosting

Use a host that runs Linux Docker containers with persistent volumes. Copy this
project there and configure the following values in the host's environment or
deployment platform. Do not put actual passwords in source control.

| Variable | Purpose |
| --- | --- |
| LEDGER_PUBLIC=1 | Require a changed shared password at startup. |
| LEDGER_DEMO_PASSWORD | Your own shared password, at least 12 characters. |
| LEDGER_DEMO_USERNAME | Optional shared username; default demo. |
| LEDGER_BIND | Keep 127.0.0.1 when an HTTPS proxy is on the same host. For a container host requiring a public interface, set its required bind address. |
| LEDGER_PORT | Host-side port; default 8088. |
| LEDGER_HTTPS=1 | Mark browser session cookies Secure when the public URL uses HTTPS. |
| LEDGER_TRUSTED_HOSTS | Optional comma-separated exact hostnames, without scheme/port. Include 127.0.0.1 for the container health check. |
| LEDGER_SECRET_KEY | Optional random signing key; otherwise a random key is persisted in the data volume. |

Put an HTTPS reverse proxy in front of the application. Forward requests to
port 8088 and preserve the intended Host header. The application does not trust
forwarded client-identity headers. Request limits behind a proxy therefore apply
to the proxy address. Use one server process and one app instance for this demo.

Run the same startup command:

```text
docker compose up --build -d web
docker compose ps
docker compose logs --tail 50 web
```

The image uses Waitress rather than Flask's development server and runs as the
unprivileged container user 10001:10001. `/healthz` checks the actual COBOL ledger
without returning customer data. No public host/domain is configured by this
project; select one in your hosting environment.

The current persistence layer is two text files, **not a database server**.
`accounts.dat` stores account opening records, and `transactions.dat` is the
append-only journal. Back up the working volume with the web service stopped.
Do not launch multiple app instances against one volume, or issue terminal
postings/reset while the web service is running. Browser requests are serialized
within the single app process.

## Native startup

With Python 3.10+ and GnuCOBOL available, run:

```text
python -m pip install -r requirements.txt
python scripts/demo.py build
python scripts/demo.py serve
```

Use `python3` or `py` if that is the Python command on your platform. Native
execution uses `data/` instead of the Docker volume. The default native server
binds to 127.0.0.1:8088. Public native hosting should use a dedicated OS user
and an HTTPS proxy, with the same environment settings above.

## Reset the demonstration

Stop the app before restoring seed data:

```text
docker compose stop web
docker compose run --rm ledger reset --yes
docker compose up -d web
```

Reset replaces the two working data files, including new transactions. It
preserves the session signing key. Tests use temporary copies and do not reset
your running demonstration.

## Optional real-browser test

Install requirements-browser.txt into a separate test environment with Google
Chrome available. Start the app against explicitly reset demonstration data,
then run:

```text
python tests/browser_smoke.py --screenshots /path/to/screenshots --restart
```

Supply a valid screenshot destination for your OS. The test runs real Chrome
headlessly, posts 250.00 and withdraws 100.00 from A1001, checks rejection/empty/
frozen/search states and phone layout, and optionally restarts the Compose web
service. It does not reset data. Stop the app and restore the seed explicitly
afterwards if you want the original balances back.

## Upgrading an older root-owned demo volume

Fresh volumes receive the correct ownership automatically. A volume created by
the older terminal image may contain root-owned files. With the app stopped,
the owner must assign that volume's directory and its two data files to user
10001:10001 before starting this image. This changes file ownership only; retain
the contents. This machine's existing demo volume was adjusted during setup.
