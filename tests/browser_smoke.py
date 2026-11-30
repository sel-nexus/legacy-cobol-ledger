"""Verify the running demo in Chrome using explicitly reset demonstration data."""

import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    """Check browser journeys, responsive layout and a real service restart.

    Notes:
        Start the web service against reset seed data first. This test posts two
        transactions to A1001 and restarts the web service when requested. It
        never resets or deletes working data. Credentials can be supplied through
        LEDGER_DEMO_USERNAME and LEDGER_DEMO_PASSWORD.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8088")
    parser.add_argument("--screenshots", type=Path, required=True)
    parser.add_argument("--restart", action="store_true")
    options = parser.parse_args()
    options.screenshots.mkdir(parents=True, exist_ok=True)
    reference = "QA-" + secrets.token_hex(4).upper()
    errors: list[str] = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, device_scale_factor=1)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(options.url, wait_until="networkidle")
        expect(page.get_by_role("heading", name="Good to see you.")).to_be_visible()
        page.screenshot(path=str(options.screenshots / "ledger-login.png"), full_page=True)
        page.get_by_label("Username", exact=True).fill(os.environ.get("LEDGER_DEMO_USERNAME", "demo"))
        page.get_by_label("Password", exact=True).fill(os.environ.get("LEDGER_DEMO_PASSWORD", "LedgerDemo!2026"))
        page.get_by_role("button", name="Sign in to workspace").click()
        expect(page.get_by_role("heading", name="Account overview")).to_be_visible()
        expect(page.get_by_text("9,550.00", exact=True)).to_be_visible()
        page.screenshot(path=str(options.screenshots / "ledger-overview.png"), full_page=True)
        page.get_by_role("link", name="View Asha Rao account").click()
        expect(page.get_by_role("heading", name="Asha Rao", exact=True)).to_be_visible()
        page.get_by_label("Amount", exact=True).fill("250.00")
        page.get_by_label("Transaction reference", exact=True).fill(reference + "-D")
        page.get_by_role("button", name="Post transaction").click()
        expect(page.get_by_text("1,250.00", exact=True)).to_be_visible()
        page.get_by_label("Withdraw", exact=True).check()
        page.get_by_label("Amount", exact=True).fill("100.00")
        page.get_by_label("Transaction reference", exact=True).fill(reference + "-W")
        page.get_by_role("button", name="Post transaction").click()
        expect(page.get_by_text("1,150.00", exact=True)).to_be_visible()
        page.screenshot(path=str(options.screenshots / "ledger-account.png"), full_page=True)
        page.get_by_label("Withdraw", exact=True).check()
        page.get_by_label("Amount", exact=True).fill("2000.00")
        page.get_by_label("Transaction reference", exact=True).fill(reference + "-NO")
        page.get_by_role("button", name="Post transaction").click()
        expect(page.get_by_role("alert")).to_contain_text("INSUFFICIENT_FUNDS")
        expect(page.get_by_text("1,150.00", exact=True)).to_be_visible()
        page.screenshot(path=str(options.screenshots / "ledger-rejected.png"), full_page=True)
        page.goto(options.url + "/accounts/A1005")
        expect(page.get_by_role("heading", name="No transactions yet")).to_be_visible()
        page.screenshot(path=str(options.screenshots / "ledger-empty.png"), full_page=True)
        page.goto(options.url + "/accounts/A1004")
        expect(page.get_by_text("This account is frozen.", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Post transaction")).to_be_disabled()
        page.goto(options.url + "/?q=nonexistent")
        expect(page.get_by_role("heading", name="No accounts match your search")).to_be_visible()
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(options.url)
        expect(page.get_by_role("heading", name="Account overview")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Mobile page overflows horizontally"
        page.screenshot(path=str(options.screenshots / "ledger-mobile.png"), full_page=True)
        page.goto(options.url + "/accounts/A1001")
        expect(page.get_by_role("button", name="Post transaction")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Mobile account page overflows horizontally"
        page.screenshot(path=str(options.screenshots / "ledger-mobile-account.png"), full_page=True)
        if options.restart:
            subprocess.run(["docker", "compose", "restart", "web"], cwd=ROOT, check=True, timeout=60)
            deadline = time.monotonic() + 30
            while True:
                try:
                    with urlopen(options.url + "/healthz", timeout=3) as response:
                        assert response.status == 200
                    break
                except (URLError, TimeoutError, ConnectionError):
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(0.5)
            page.goto(options.url + "/accounts/A1001")
            expect(page.get_by_text("1,150.00", exact=True)).to_be_visible()
        page.get_by_role("button", name="Sign out").click()
        expect(page.get_by_role("heading", name="Good to see you.")).to_be_visible()
        browser.close()
    assert not errors, errors
    print(json.dumps({"browser": "Chrome", "journeys": "passed", "restart": options.restart, "mobile_width": 390, "screenshots": str(options.screenshots)}))


if __name__ == "__main__":
    main()
