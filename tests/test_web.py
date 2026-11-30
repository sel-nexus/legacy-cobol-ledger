"""Exercise browser HTTP journeys against the actual COBOL executable."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from web.app import create_app

ROOT = Path(__file__).resolve().parents[1]


class BrowserTests(unittest.TestCase):
    """Verify web transport, sign-in, COBOL outcomes and persisted data."""

    def setUp(self) -> None:
        """Create an isolated seeded app with a known test-only password."""
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.data = Path(self.directory.name)
        for name in ("accounts.dat", "transactions.dat"):
            shutil.copyfile(ROOT / "seed" / name, self.data / name)
        self.config = {"TESTING": True, "LEDGER_DATA": str(self.data), "SECRET_KEY": "test-only-session-key", "DEMO_PASSWORD": "browser-test-password", "REQUEST_LIMIT": 1000}
        self.app = create_app(self.config)
        self.client = self.app.test_client()

    def token(self, response: object) -> str:
        """Extract the form token presented to an actual browser."""
        match = re.search(r'name="csrf_token" value="([^"]+)"', response.get_data(as_text=True))
        self.assertIsNotNone(match, response.get_data(as_text=True))
        return match.group(1)

    def login(self) -> None:
        """Authenticate through the real login form."""
        response = self.client.get("/login")
        self.assertEqual(response.status_code, 200)
        response = self.client.post("/login", data={"csrf_token": self.token(response), "username": "demo", "password": "browser-test-password"})
        self.assertEqual(response.status_code, 303, response.get_data(as_text=True))

    def post(self, account: str, amount: str, reference: str, operation: str = "deposit") -> object:
        """Submit a posting exactly as the account page's form does."""
        response = self.client.get(f"/accounts/{account}")
        return self.client.post(f"/accounts/{account}/post", data={"csrf_token": self.token(response), "operation": operation, "amount": amount, "reference": reference})

    def test_private_pages_require_login(self) -> None:
        """Keep account views unavailable before sign-in."""
        for path in ("/", "/accounts/A1001"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 303)
            self.assertTrue(response.headers["Location"].endswith("/login"))

    def test_login_rejects_wrong_password(self) -> None:
        """Reject invalid shared credentials without exposing either secret."""
        response = self.client.get("/login")
        response = self.client.post("/login", data={"csrf_token": self.token(response), "username": "demo", "password": "wrong"})
        self.assertEqual(response.status_code, 401)
        self.assertIn("Check your username and password", response.get_data(as_text=True))

    def test_dashboard_shows_cobol_summary_and_accounts(self) -> None:
        """Render the seed balances and customer records returned by COBOL."""
        self.login()
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        for text in ("9,550.00", "Asha Rao", "Ben Carter", "A1005", "Frozen"):
            self.assertIn(text, response.get_data(as_text=True))

    def test_browser_posting_entry_to_persisted_outcome(self) -> None:
        """Deposit, withdraw, reject an overdraft and read the saved result."""
        self.login()
        self.assertEqual(self.post("A1001", "250.00", "WEB-DEPOSIT").status_code, 303)
        self.assertEqual(self.post("A1001", "100.00", "WEB-WITHDRAW", "withdraw").status_code, 303)
        response = self.post("A1001", "2000.00", "WEB-REJECTED", "withdraw")
        self.assertEqual(response.status_code, 422)
        self.assertIn("INSUFFICIENT_FUNDS", response.get_data(as_text=True))
        response = self.client.get("/accounts/A1001")
        self.assertIn("1,150.00", response.get_data(as_text=True))
        journal = (self.data / "transactions.dat").read_text()
        self.assertIn("WEB-DEPOSIT|A1001|DEPOSIT|", journal)
        self.assertNotIn("WEB-REJECTED", journal)
        restarted = create_app(self.config)
        statement = restarted.extensions["ledger"].statement("A1001")
        self.assertEqual(statement.balance, "1150.00")

    def test_cobol_rejects_bad_amount_and_duplicate_reference(self) -> None:
        """Pass financial decisions to the COBOL executable."""
        self.login()
        self.assertEqual(self.post("A1001", "0.001", "BAD-MONEY").status_code, 422)
        self.assertEqual(self.post("A1001", "1.00", "SAME-REF").status_code, 303)
        response = self.post("A1001", "1.00", "SAME-REF")
        self.assertEqual(response.status_code, 422)
        self.assertIn("DUPLICATE_REFERENCE", response.get_data(as_text=True))

    def test_frozen_account_and_empty_history(self) -> None:
        """Explain frozen accounts and provide an empty statement state."""
        self.login()
        self.assertIn("This account is frozen", self.client.get("/accounts/A1004").get_data(as_text=True))
        self.assertEqual(self.post("A1004", "1", "FROZEN-WEB").status_code, 422)
        self.assertIn("No transactions yet", self.client.get("/accounts/A1005").get_data(as_text=True))

    def test_search_empty_state_and_missing_account(self) -> None:
        """Provide useful responses to an empty search and unknown account."""
        self.login()
        self.assertIn("No accounts match", self.client.get("/?q=nobody").get_data(as_text=True))
        for account_id in ("A9999", "bad-account", "A" + "9" * 150):
            self.assertEqual(self.client.get(f"/accounts/{account_id}").status_code, 404)

    def test_csrf_blocks_posting_and_signout(self) -> None:
        """Require a session-matching token before any state-changing request."""
        self.login()
        before = (self.data / "transactions.dat").read_bytes()
        response = self.client.post("/accounts/A1001/post", data={"operation": "deposit", "amount": "1", "reference": "NO-CSRF"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.post("/logout").status_code, 403)
        self.assertEqual(before, (self.data / "transactions.dat").read_bytes())

    def test_unknown_form_fields_and_operations_are_rejected(self) -> None:
        """Reject transport schema violations before calling COBOL."""
        self.login()
        response = self.client.get("/accounts/A1001")
        fields = {"csrf_token": self.token(response), "operation": "deposit", "amount": "1", "reference": "UNKNOWN-FIELD", "balance": "999"}
        self.assertEqual(self.client.post("/accounts/A1001/post", data=fields).status_code, 400)
        del fields["balance"]
        fields["operation"] = "reset"
        self.assertEqual(self.client.post("/accounts/A1001/post", data=fields).status_code, 400)

    def test_names_are_html_escaped(self) -> None:
        """Render persisted customer text safely instead of interpreting markup."""
        path = self.data / "accounts.dat"
        path.write_text(path.read_text().replace("Asha Rao", "<script>alert(1)</script>"))
        self.login()
        text = self.client.get("/").get_data(as_text=True)
        self.assertNotIn("<script>alert(1)</script>", text)
        self.assertIn("&lt;script&gt;", text)

    def test_corrupted_storage_has_error_page(self) -> None:
        """Display a service error while preserving damaged data for inspection."""
        self.login()
        path = self.data / "transactions.dat"
        path.write_text("broken record\n")
        response = self.client.get("/")
        self.assertEqual(response.status_code, 503)
        self.assertIn("Unable to load the ledger", response.get_data(as_text=True))
        self.assertEqual(path.read_text(), "broken record\n")

    def test_timeout_is_not_retried(self) -> None:
        """Keep an uncertain command outcome visible without replaying it."""
        self.login()
        with patch("web.bridge.subprocess.run", side_effect=subprocess.TimeoutExpired("ledger", 10)) as command:
            response = self.client.get("/")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(command.call_count, 1)

    def test_concurrent_browser_posts_are_serialized(self) -> None:
        """Allow only one of two withdrawals that together would overdraw."""
        bridge = self.app.extensions["ledger"]

        def withdraw(index: int) -> str:
            """Return a posting outcome without swallowing unexpected failures."""
            try:
                bridge.post("A1001", "withdraw", "700", f"CONCURRENT-{index}")
                return "OK"
            except RuntimeError as error:
                if getattr(error, "code", None) == "INSUFFICIENT_FUNDS":
                    return "INSUFFICIENT_FUNDS"
                raise

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = sorted(pool.map(withdraw, (1, 2)))
        self.assertEqual(outcomes, ["INSUFFICIENT_FUNDS", "OK"])
        self.assertEqual(bridge.statement("A1001").balance, "300.00")

    def test_history_is_paginated(self) -> None:
        """Limit statement rows while retaining all persisted postings."""
        bridge = self.app.extensions["ledger"]
        for index in range(25):
            bridge.post("A1005", "deposit", "1", f"PAGE-{index:02d}")
        self.login()
        first = self.client.get("/accounts/A1005").get_data(as_text=True)
        second = self.client.get("/accounts/A1005?page=2").get_data(as_text=True)
        self.assertIn("PAGE-24", first)
        self.assertNotIn("PAGE-00", first)
        self.assertIn("PAGE-00", second)

    def test_signout_requires_post_and_ends_access(self) -> None:
        """End the shared session only through its protected sign-out form."""
        self.login()
        self.assertEqual(self.client.get("/logout").status_code, 405)
        response = self.client.get("/")
        self.assertEqual(self.client.post("/logout", data={"csrf_token": self.token(response)}).status_code, 303)
        self.assertEqual(self.client.get("/").status_code, 303)

    def test_request_limit_and_security_headers(self) -> None:
        """Bound public request frequency and restrict browser content execution."""
        app = create_app({**self.config, "REQUEST_LIMIT": 2})
        client = app.test_client()
        response = client.get("/login")
        self.assertIn("default-src 'self'", response.headers["Content-Security-Policy"])
        self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
        client.get("/login")
        self.assertEqual(client.get("/login").status_code, 429)

    def test_public_mode_rejects_default_credentials(self) -> None:
        """Require an operator-selected password before public deployment."""
        with self.assertRaises(ValueError):
            create_app({**self.config, "PUBLIC_MODE": True, "DEMO_PASSWORD": "LedgerDemo!2026"})

    def test_health_does_not_expose_accounts(self) -> None:
        """Expose readiness without leaking customer records before login."""
        response = self.client.get("/healthz")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"status": "ok"})


if __name__ == "__main__":
    unittest.main()
