"""Translate fixed COBOL commands and reports for the browser transport."""

from dataclasses import dataclass
import logging
import os
from pathlib import Path
import re
import subprocess
from threading import RLock

LOGGER = logging.getLogger(__name__)
MONEY = re.compile(r"\d+\.\d{2}\Z")


class LedgerError(RuntimeError):
    """Describe a COBOL rejection or an unavailable command outcome."""

    def __init__(self, code: str, detail: str, business: bool = False) -> None:
        """Retain a public error code, explanation and rejection classification."""
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.business = business


@dataclass(frozen=True)
class Account:
    """Carry an account row produced by a COBOL report."""

    id: str
    name: str
    status: str
    balance: str


@dataclass(frozen=True)
class Transaction:
    """Carry a journal row in its COBOL-reported physical order."""

    reference: str
    operation: str
    amount: str
    date: str


@dataclass(frozen=True)
class Statement:
    """Carry the fields and history of one COBOL account statement."""

    account: Account
    customer_id: str
    opening: str
    transactions: tuple[Transaction, ...]

    @property
    def balance(self) -> str:
        """Return the current balance already calculated by COBOL."""
        return self.account.balance


@dataclass(frozen=True)
class Summary:
    """Carry counts and total balance already calculated by COBOL."""

    accounts: int
    transactions: int
    balance: str


class LedgerBridge:
    """Serialize browser access to the existing single-user COBOL executable."""

    def __init__(self, binary: Path, data: Path) -> None:
        """Bind one executable, one data directory and one process-local lock."""
        self.binary = binary
        self.data = data
        self.lock = RLock()

    def _run(self, *arguments: str) -> list[list[str]]:
        """Run one fixed command without a shell or automatic replay.

        Raises:
            LedgerError: If COBOL rejects input, reports damaged storage, returns
                an invalid report, or has an uncertain execution outcome.
        """
        environment = os.environ.copy()
        environment["LEDGER_DATA"] = str(self.data)
        LOGGER.debug("COBOL command=%s account=%s", arguments[0], arguments[1] if len(arguments) > 1 else "")
        try:
            result = subprocess.run([str(self.binary), *arguments], env=environment, cwd=self.binary.parent.parent, capture_output=True, text=True, encoding="utf-8", timeout=10, check=False)
        except (OSError, UnicodeError, subprocess.TimeoutExpired) as error:
            LOGGER.exception("COBOL execution outcome unavailable: %s", arguments[0])
            raise LedgerError("COMMAND_UNAVAILABLE", "The command outcome could not be confirmed. Check the statement before submitting again.") from error
        rows = [line.split("|") for line in result.stdout.splitlines() if line]
        if result.returncode != 0:
            error_row = next((row for row in rows if len(row) >= 3 and row[0] == "ERROR"), None)
            if error_row is None:
                LOGGER.error("COBOL failed without a structured error: command=%s status=%s", arguments[0], result.returncode)
                raise LedgerError("COMMAND_FAILED", "The ledger could not complete this command.")
            LOGGER.debug("COBOL rejection: code=%s", error_row[1])
            raise LedgerError(error_row[1], "|".join(error_row[2:]), business=result.returncode == 2)
        if not rows:
            raise LedgerError("INVALID_REPORT", "The ledger returned an empty report.")
        return rows

    def snapshot(self) -> tuple[Summary, tuple[Account, ...]]:
        """Read summary and account reports within one browser access lock."""
        with self.lock:
            summary_rows = self._run("summary")
            values = {row[0]: row[1] for row in summary_rows if len(row) == 2}
            rows = self._run("accounts")
            try:
                summary = Summary(int(values["ACCOUNTS"]), int(values["TRANSACTIONS"]), values["TOTAL_BALANCE"])
                accounts = tuple(Account(*row) for row in rows[1:] if len(row) == 4)
            except (KeyError, ValueError, TypeError) as error:
                raise LedgerError("INVALID_REPORT", "The ledger report could not be read.") from error
            if rows[0] != ["ACCOUNT", "NAME", "STATUS", "BALANCE"] or len(accounts) != summary.accounts or not MONEY.fullmatch(summary.balance):
                raise LedgerError("INVALID_REPORT", "The ledger report has an unexpected shape.")
            return summary, accounts

    def statement(self, account: str) -> Statement:
        """Read one account statement without calculating financial values."""
        with self.lock:
            rows = self._run("statement", account)
            labels: dict[str, list[str]] = {}
            transactions: list[Transaction] = []
            for row in rows:
                if row[0] in {"ACCOUNT", "CUSTOMER", "STATUS", "OPENING_BALANCE", "BALANCE"}:
                    labels[row[0]] = row[1:]
                elif row[0] == "REFERENCE":
                    continue
                elif len(row) == 4 and row[1] in {"DEPOSIT", "WITHDRAW"}:
                    transactions.append(Transaction(*row))
                else:
                    raise LedgerError("INVALID_REPORT", "The ledger statement has an unexpected row.")
            try:
                item = Account(labels["ACCOUNT"][0], labels["CUSTOMER"][1], labels["STATUS"][0], labels["BALANCE"][0])
                return Statement(item, labels["CUSTOMER"][0], labels["OPENING_BALANCE"][0], tuple(transactions))
            except (KeyError, IndexError) as error:
                raise LedgerError("INVALID_REPORT", "The ledger statement is incomplete.") from error

    def post(self, account: str, operation: str, amount: str, reference: str) -> None:
        """Delegate a posting to COBOL while serializing browser requests."""
        if operation not in {"deposit", "withdraw"}:
            raise ValueError("Unsupported posting operation")
        with self.lock:
            rows = self._run(operation, account, amount, reference)
            if len(rows) != 2 or rows[0] != ["OK", "POSTED", reference] or rows[1][0] != "BALANCE":
                raise LedgerError("INVALID_REPORT", "The posting outcome could not be read. Check the statement before submitting again.")
