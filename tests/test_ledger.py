"""Exercise the actual compiled COBOL process against isolated seeded files."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / "bin" / ("ledger.exe" if os.name == "nt" else "ledger")


class LedgerTests(unittest.TestCase):
    """Verify business outcomes, persisted records, and rejected operations."""

    def setUp(self) -> None:
        """Give each scenario its own writable copy of both fixture files."""
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.data = Path(self.directory.name)
        for name in ("accounts.dat", "transactions.dat"):
            shutil.copyfile(ROOT / "seed" / name, self.data / name)
        self.environment = os.environ.copy()
        self.environment["LEDGER_DATA"] = str(self.data)

    def run_command(self, *arguments: str, expected: int = 0) -> str:
        """Run a fresh process and require the documented exit status."""
        result = subprocess.run([str(BINARY), *arguments], env=self.environment, capture_output=True, text=True, timeout=10, check=False)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout

    def test_seeded_accounts_and_balances(self) -> None:
        """Expose all seed accounts and their replayed balances."""
        output = self.run_command("accounts")
        for text in ("A1001|Asha Rao|ACTIVE|1000.00", "A1002|Ben Carter|ACTIVE|2750.00", "A1003|Carlos Silva|ACTIVE|800.00", "A1004|Dina Patel|FROZEN|5000.00", "A1005|Emma Wilson|ACTIVE|0.00"):
            self.assertIn(text, output)

    def test_deposit_withdraw_restart_and_statement(self) -> None:
        """Preserve cents and transaction history between separate processes."""
        self.assertIn("BALANCE|1250.00", self.run_command("deposit", "A1001", "250.00", "TEST-D1"))
        self.assertIn("BALANCE|1150.00", self.run_command("withdraw", "A1001", "100.00", "TEST-W1"))
        statement = self.run_command("statement", "A1001")
        for text in ("TEST-D1|DEPOSIT|250.00", "TEST-W1|WITHDRAW|100.00", "BALANCE|1150.00"):
            self.assertIn(text, statement)

    def test_rejected_withdrawal_does_not_change_journal(self) -> None:
        """Reject overdrafts without recording a transaction."""
        before = (self.data / "transactions.dat").read_bytes()
        self.assertIn("INSUFFICIENT_FUNDS", self.run_command("withdraw", "A1001", "2000.00", "OVERDRAFT", expected=2))
        self.assertEqual(before, (self.data / "transactions.dat").read_bytes())

    def test_amount_validation(self) -> None:
        """Reject malformed, nonpositive, and out-of-range money amounts."""
        before = (self.data / "transactions.dat").read_bytes()
        for index, amount in enumerate(("0", "-1", "+1", "1.001", "1e2", "NaN", "1,000", ".50", "1.", "10000000000.00", "abc")):
            with self.subTest(amount=amount):
                self.assertIn("INVALID_AMOUNT", self.run_command("deposit", "A1001", amount, f"BAD-{index}", expected=2))
        self.assertEqual(before, (self.data / "transactions.dat").read_bytes())

    def test_exact_decimal_arithmetic(self) -> None:
        """Add and remove decimal cents without floating point drift."""
        self.run_command("deposit", "A1005", "0.10", "CENTS-1")
        self.run_command("deposit", "A1005", "0.20", "CENTS-2")
        self.assertIn("BALANCE|0.30", self.run_command("account", "A1005"))
        self.assertIn("BALANCE|0.00", self.run_command("withdraw", "A1005", "0.30", "CENTS-3"))

    def test_unknown_and_frozen_accounts(self) -> None:
        """Reject missing accounts and all writes to frozen accounts."""
        self.assertIn("ACCOUNT_NOT_FOUND", self.run_command("account", "A9999", expected=2))
        for operation in ("deposit", "withdraw"):
            self.assertIn("ACCOUNT_FROZEN", self.run_command(operation, "A1004", "1.00", "FROZEN", expected=2))

    def test_duplicate_reference_is_not_replayed(self) -> None:
        """Require globally unique references to prevent accidental double posting."""
        self.run_command("deposit", "A1001", "10.00", "UNIQUE-REF")
        before = (self.data / "transactions.dat").read_bytes()
        self.assertIn("DUPLICATE_REFERENCE", self.run_command("deposit", "A1002", "10.00", "UNIQUE-REF", expected=2))
        self.assertEqual(before, (self.data / "transactions.dat").read_bytes())

    def test_invalid_reference(self) -> None:
        """Reject references that cannot safely fit the journal schema."""
        for reference in ("HAS|PIPE", "HAS SPACE", "X" * 25):
            self.assertIn("INVALID_REFERENCE", self.run_command("deposit", "A1001", "1", reference, expected=2))

    def test_capacity_and_balance_limit(self) -> None:
        """Reject arithmetic overflow before appending a journal record."""
        self.run_command("deposit", "A1005", "9999999999.99", "MAXIMUM")
        self.assertIn("BALANCE_LIMIT", self.run_command("deposit", "A1005", "0.01", "OVERFLOW", expected=2))

    def test_summary(self) -> None:
        """Report deterministic totals from seed records."""
        output = self.run_command("summary")
        for text in ("ACCOUNTS|5", "TRANSACTIONS|8", "TOTAL_BALANCE|9550.00"):
            self.assertIn(text, output)

    def test_bad_journal_fails_closed(self) -> None:
        """Reject a malformed persisted record before permitting further writes."""
        with (self.data / "transactions.dat").open("a", encoding="ascii") as journal:
            journal.write("BROKEN|A1001|DEPOSIT|not-money|2026-11-01\n")
        self.assertIn("DATA_ERROR", self.run_command("deposit", "A1001", "1.00", "BLOCKED", expected=1))

    def test_duplicate_seed_reference_fails_closed(self) -> None:
        """Detect duplicate history rather than silently applying it twice."""
        with (self.data / "transactions.dat").open("a", encoding="ascii") as journal:
            journal.write("SEED-001|A1001|DEPOSIT|100|2026-11-01\n")
        self.assertIn("DATA_ERROR", self.run_command("accounts", expected=1))

    def test_missing_storage_fails_closed(self) -> None:
        """Keep missing files distinct from an empty account or journal."""
        (self.data / "accounts.dat").unlink()
        self.assertIn("STORAGE_ERROR", self.run_command("accounts", expected=1))

    def test_command_argument_validation(self) -> None:
        """Reject unknown commands and missing or additional arguments."""
        for arguments in (("nonsense",), ("account",), ("accounts", "extra"), ("deposit", "A1001", "1")):
            self.assertIn("USAGE_ERROR", self.run_command(*arguments, expected=2))

    def test_interactive_menu_journey(self) -> None:
        """Drive the terminal entry point through a deposit and readback."""
        result = subprocess.run([str(BINARY), "menu"], input="2\nA1005\n0.25\nMENU-TEST\n1\n0\n", env=self.environment, capture_output=True, text=True, timeout=10, check=False)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("BALANCE|0.25", result.stdout)
        self.assertIn("A1005|Emma Wilson|ACTIVE|0.25", result.stdout)

    def test_closed_terminal_exits_menu(self) -> None:
        """Stop cleanly when terminal input closes instead of spinning forever."""
        result = subprocess.run([str(BINARY), "menu"], input="", env=self.environment, capture_output=True, text=True, timeout=2, check=False)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Goodbye.", result.stdout)

    def test_unterminated_journal_fails_closed(self) -> None:
        """Prevent concatenating a new posting onto an unterminated record."""
        path = self.data / "transactions.dat"
        path.write_bytes(path.read_bytes().rstrip(b"\r\n"))
        before = path.read_bytes()
        self.assertIn("DATA_ERROR", self.run_command("deposit", "A1001", "1", "UNTERMINATED", expected=1))
        self.assertEqual(before, path.read_bytes())

    def test_empty_journal_and_crlf_files(self) -> None:
        """Read common text line endings and allow a genuinely empty history."""
        path = self.data / "accounts.dat"
        path.write_bytes(path.read_bytes().replace(b"\n", b"\r\n"))
        (self.data / "transactions.dat").write_bytes(b"")
        self.assertIn("BALANCE|0.01", self.run_command("deposit", "A1005", "0.01", "FIRST"))
        self.assertIn("TRANSACTIONS|1", self.run_command("summary"))

    def test_invalid_persisted_data(self) -> None:
        """Reject unknown accounts, invalid dates, excess fields and overdraft history."""
        seed = (ROOT / "seed" / "transactions.dat").read_bytes()
        for record in ("BAD-1|A9999|DEPOSIT|100|2026-11-01", "BAD-2|A1001|DEPOSIT|100|2026-02-30", "BAD-3|A1001|DEPOSIT|100|2026-11-01|EXTRA", "BAD-4|A1001|WITHDRAW|99999999|2026-11-01"):
            with self.subTest(record=record):
                (self.data / "transactions.dat").write_bytes(seed + record.encode("ascii") + b"\n")
                self.assertIn("DATA_ERROR", self.run_command("accounts", expected=1))

    def test_duplicate_accounts_fail_closed(self) -> None:
        """Reject duplicate identities rather than assigning postings ambiguously."""
        with (self.data / "accounts.dat").open("a", encoding="ascii") as accounts:
            accounts.write("A1001|C1006|Another Customer|ACTIVE|0\n")
        self.assertIn("DATA_ERROR", self.run_command("accounts", expected=1))

    def test_reset_requires_confirmation(self) -> None:
        """Preserve current data until the reset command is explicitly confirmed."""
        self.run_command("deposit", "A1001", "5", "RESET-TEST")
        path = self.data / "transactions.dat"
        before = path.read_bytes()
        command = [os.sys.executable, str(ROOT / "scripts" / "demo.py"), "reset"]
        result = subprocess.run(command, env=self.environment, capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(before, path.read_bytes())
        result = subprocess.run(command + ["--yes"], env=self.environment, capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(path.read_bytes(), (ROOT / "seed" / "transactions.dat").read_bytes())

    def test_launcher_does_not_reseed_damaged_storage(self) -> None:
        """Keep a nonempty data directory with a missing file visibly broken."""
        (self.data / "accounts.dat").unlink()
        result = subprocess.run([os.sys.executable, str(ROOT / "scripts" / "demo.py"), "accounts"], env=self.environment, capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("STORAGE_ERROR", result.stdout)
        self.assertFalse((self.data / "accounts.dat").exists())


if __name__ == "__main__":
    unittest.main()
