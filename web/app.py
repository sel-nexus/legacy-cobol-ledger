"""Serve authenticated browser pages backed by the COBOL ledger executable."""

from collections import OrderedDict, deque
from datetime import timedelta
from decimal import Decimal
import hmac
import os
from pathlib import Path
import re
import secrets
from threading import Lock
from time import monotonic

from flask import Flask, Response, abort, flash, jsonify, redirect, render_template, request, session, url_for
from werkzeug.exceptions import HTTPException

from web.bridge import LedgerBridge, LedgerError

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PASSWORD = "LedgerDemo!2026"


class RequestWindow:
    """Bound request frequency using small process-local sliding windows."""

    def __init__(self) -> None:
        """Create bounded per-client state for the single web process."""
        self.windows: OrderedDict[str, deque[float]] = OrderedDict()
        self.lock = Lock()

    def allowed(self, key: str, limit: int) -> bool:
        """Admit a request when its client has room in a 60-second window."""
        with self.lock:
            now = monotonic()
            window = self.windows.setdefault(key, deque())
            self.windows.move_to_end(key)
            while window and window[0] <= now - 60:
                window.popleft()
            while len(self.windows) > 2048:
                self.windows.popitem(last=False)
            if len(window) >= limit:
                return False
            window.append(now)
            return True


def session_secret(data: Path) -> str:
    """Load or create a private persistent signing key in the working volume."""
    data.mkdir(parents=True, exist_ok=True)
    key_file = data / ".web-session-key"
    try:
        value = secrets.token_hex(32)
        with key_file.open("x", encoding="ascii") as destination:
            destination.write(value)
        key_file.chmod(0o600)
    except FileExistsError:
        value = key_file.read_text(encoding="ascii").strip()
    if len(value) < 32:
        raise ValueError("The persisted session key is invalid")
    return value


def create_app(test_config: dict[str, object] | None = None) -> Flask:
    """Create the web transport with shared login and a serialized COBOL bridge.

    Args:
        test_config: Optional isolated settings for integration tests.

    Raises:
        ValueError: If public deployment keeps the local demonstration password.
        OSError: If the session signing key cannot be read or persisted.
    """
    app = Flask(__name__)
    app.config.update(
        LEDGER_DATA=os.environ.get("LEDGER_DATA", str(ROOT / "data")),
        DEMO_USERNAME=os.environ.get("LEDGER_DEMO_USERNAME", "demo"),
        DEMO_PASSWORD=os.environ.get("LEDGER_DEMO_PASSWORD", DEFAULT_PASSWORD),
        PUBLIC_MODE=os.environ.get("LEDGER_PUBLIC", "0") == "1",
        SECRET_KEY=os.environ.get("LEDGER_SECRET_KEY"),
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("LEDGER_HTTPS", "0") == "1",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=4),
        MAX_CONTENT_LENGTH=4096,
        MAX_FORM_MEMORY_SIZE=4096,
        MAX_FORM_PARTS=8,
        REQUEST_LIMIT=120,
    )
    app.config.update(test_config or {})
    if app.config["PUBLIC_MODE"] and (app.config["DEMO_PASSWORD"] == DEFAULT_PASSWORD or len(app.config["DEMO_PASSWORD"]) < 12):
        raise ValueError("Set LEDGER_DEMO_PASSWORD to your own password of at least 12 characters before public deployment")
    trusted_hosts = os.environ.get("LEDGER_TRUSTED_HOSTS")
    if trusted_hosts:
        app.config["TRUSTED_HOSTS"] = trusted_hosts.split(",")
    data = Path(app.config["LEDGER_DATA"]).resolve()
    if not app.config["SECRET_KEY"]:
        app.config["SECRET_KEY"] = session_secret(data)
    bridge = LedgerBridge(ROOT / "bin" / ("ledger.exe" if os.name == "nt" else "ledger"), data)
    app.extensions["ledger"] = bridge
    limiter = RequestWindow()

    def csrf_token() -> str:
        """Return the random token tied to this signed browser session."""
        if "csrf" not in session:
            session["csrf"] = secrets.token_urlsafe(32)
        return session["csrf"]

    @app.context_processor
    def template_context() -> dict[str, object]:
        """Expose only the session's form token and signed-in display name."""
        return {"csrf_token": csrf_token, "signed_in": session.get("authenticated", False), "username": app.config["DEMO_USERNAME"]}

    @app.template_filter("money")
    def money(value: str) -> str:
        """Add display grouping to exact decimal text already computed by COBOL."""
        return f"{Decimal(value):,.2f}"

    @app.before_request
    def guard_request() -> Response | None:
        """Apply bounded requests, shared authentication and form protection."""
        if request.endpoint == "static":
            return None
        client = request.remote_addr or "unknown"
        if not limiter.allowed(client, app.config["REQUEST_LIMIT"]):
            abort(429)
        if request.endpoint not in {"login", "health", None} and not session.get("authenticated"):
            return redirect(url_for("login"), code=303)
        if request.method == "POST":
            token = request.form.get("csrf_token", "")
            expected = session.get("csrf", "")
            if not expected or not hmac.compare_digest(token.encode(), expected.encode()):
                abort(403)
            if any(len(values) != 1 for _, values in request.form.lists()):
                abort(400)
        return None

    @app.after_request
    def response_headers(response: Response) -> Response:
        """Disable sensitive caching and constrain browser content execution."""
        response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["Cache-Control"] = "no-store"
        if response.status_code == 429:
            response.headers["Retry-After"] = "60"
        return response

    def exact_form(fields: set[str]) -> None:
        """Reject unknown or missing transport fields before dispatch."""
        if set(request.form) != fields | {"csrf_token"}:
            abort(400)

    @app.route("/login", methods=["GET", "POST"])
    def login() -> Response | str | tuple[str, int]:
        """Show the shared login and authenticate valid submitted credentials."""
        if request.method == "POST":
            exact_form({"username", "password"})
            client = request.remote_addr or "unknown"
            if not limiter.allowed("login:" + client, 5):
                abort(429)
            valid_user = hmac.compare_digest(request.form["username"].encode(), app.config["DEMO_USERNAME"].encode())
            valid_password = hmac.compare_digest(request.form["password"].encode(), app.config["DEMO_PASSWORD"].encode())
            if valid_user and valid_password:
                session.clear()
                session["authenticated"] = True
                session.permanent = True
                app.logger.info("Shared demo session signed in")
                return redirect(url_for("overview"), code=303)
            return render_template("login.html", error="Check your username and password and try again."), 401
        if session.get("authenticated"):
            return redirect(url_for("overview"), code=303)
        return render_template("login.html", error=None)

    @app.post("/logout")
    def logout() -> Response:
        """End the shared session through a protected form post."""
        exact_form(set())
        session.clear()
        return redirect(url_for("login"), code=303)

    @app.get("/")
    def overview() -> str:
        """Render COBOL summary values and a searchable account list."""
        summary, accounts = bridge.snapshot()
        query = request.args.get("q", "")[:100].strip()
        if query:
            accounts = tuple(item for item in accounts if query.casefold() in f"{item.id} {item.name} {item.status}".casefold())
        return render_template("overview.html", summary=summary, accounts=accounts, query=query)

    def account_page(account_id: str, error: LedgerError | None = None) -> tuple[str, int]:
        """Render one account and a page of newest-first journal entries."""
        statement = bridge.statement(account_id)
        page = request.args.get("page", 1, type=int)
        pages = max(1, (len(statement.transactions) + 19) // 20)
        page = min(max(1, page), pages)
        transactions = tuple(reversed(statement.transactions))[(page - 1) * 20:page * 20]
        draft = {"operation": "deposit", "amount": "", "reference": "WEB-" + secrets.token_hex(6).upper()}
        if request.method == "POST":
            draft.update({field: request.form.get(field, "") for field in draft})
        return render_template("account.html", statement=statement, transactions=transactions, page=page, pages=pages, error=error, draft=draft), 422 if error else 200

    @app.get("/accounts/<account_id>")
    def account(account_id: str) -> tuple[str, int]:
        """Display a selected account and its transaction form."""
        if not re.fullmatch(r"A[0-9]{4}", account_id):
            abort(404)
        return account_page(account_id)

    @app.post("/accounts/<account_id>/post")
    def posting(account_id: str) -> Response | tuple[str, int]:
        """Send one authenticated posting to COBOL without duplicating its rules."""
        exact_form({"operation", "amount", "reference"})
        operation = request.form["operation"]
        amount = request.form["amount"]
        reference = request.form["reference"]
        if operation not in {"deposit", "withdraw"} or not re.fullmatch(r"A[0-9]{4}", account_id) or any(len(value) > 128 for value in (amount, reference)):
            abort(400)
        try:
            bridge.post(account_id, operation, amount, reference)
        except LedgerError as error:
            if not error.business:
                raise
            if error.code == "ACCOUNT_NOT_FOUND":
                abort(404)
            return account_page(account_id, error)
        app.logger.info("Posting confirmed: account=%s operation=%s reference=%s", account_id, operation, reference)
        flash("Transaction posted successfully. Your balance and statement are up to date.", "success")
        return redirect(url_for("account", account_id=account_id), code=303)

    @app.get("/healthz")
    def health() -> Response:
        """Check ledger readiness without returning any customer data."""
        bridge.snapshot()
        return jsonify(status="ok")

    @app.errorhandler(LedgerError)
    def ledger_error(error: LedgerError) -> tuple[str, int]:
        """Keep storage and uncertain-command failures visible and unreplayed."""
        if error.business and error.code == "ACCOUNT_NOT_FOUND":
            return render_template("error.html", title="Account not found", detail="Choose an account from the overview.", code=404), 404
        app.logger.error("Ledger request failed: code=%s", error.code)
        return render_template("error.html", title="Unable to load the ledger", detail="The ledger is temporarily unavailable. If you submitted a transaction, check its statement before trying again.", code=503), 503

    @app.errorhandler(HTTPException)
    def http_error(error: HTTPException) -> tuple[str, int]:
        """Render useful request errors without exposing server internals."""
        descriptions = {403: "This form has expired. Reload the page and try again.", 404: "We could not find that page or account.", 429: "Too many requests. Wait a minute and try again."}
        return render_template("error.html", title=error.name, detail=descriptions.get(error.code, "Please check your request and try again."), code=error.code), error.code

    return app
