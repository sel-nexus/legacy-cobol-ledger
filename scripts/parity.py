"""Run the compiled COBOL oracle on private fixture copies for modern posting parity."""

import argparse
from decimal import Decimal
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ACTIONS = [
    ("deposit", "A1005", "0.10", "PARITY-D1", ""),
    ("deposit", "A1005", "0.20", "PARITY-D2", ""),
    ("withdraw", "A1005", "0.30", "PARITY-W1", ""),
    ("deposit", "A1001", "250.00", "PARITY-D3", ""),
    ("withdraw", "A1001", "100.00", "PARITY-W2", ""),
    ("withdraw", "A1001", "2000.00", "PARITY-OVER", "INSUFFICIENT_FUNDS"),
    ("deposit", "A1004", "1", "PARITY-FD", "ACCOUNT_FROZEN"),
    ("withdraw", "A1004", "1", "PARITY-FW", "ACCOUNT_FROZEN"),
    ("deposit", "A1002", "1", "PARITY-D3", "DUPLICATE_REFERENCE"),
    ("deposit", "A1005", "9999999999.99", "PARITY-MAX", ""),
    ("deposit", "A1005", "0.01", "PARITY-LIMIT", "BALANCE_LIMIT"),
]


def run(binary: Path, data: Path, *arguments: str) -> subprocess.CompletedProcess[str]:
    """Execute the actual native oracle with isolated storage and bounded runtime."""
    environment = os.environ.copy()
    environment["LEDGER_DATA"] = str(data)
    return subprocess.run([str(binary), *arguments], env=environment, capture_output=True,
                          text=True, encoding="utf-8", timeout=15, check=False)


def snapshot(binary: Path, data: Path) -> dict[str, object]:
    """Read native balances and reconstruct every physical journal leg in order."""
    result = run(binary, data, "accounts")
    if result.returncode != 0:
        raise RuntimeError(f"Oracle account read failed: {result.stdout}{result.stderr}")
    balances: dict[str, int] = {}
    for line in result.stdout.splitlines():
        parts = line.split("|")
        if len(parts) == 4 and parts[0].startswith("A100"):
            balances[parts[0]] = int(Decimal(parts[3]) * 100)
    if len(balances) != 5:
        raise RuntimeError("Oracle did not return all five fixture accounts")
    running = {row.split("|")[0]: int(row.split("|")[4])
               for row in (data / "accounts.dat").read_text(encoding="utf-8").splitlines()}
    history: list[dict[str, object]] = []
    for row in (data / "transactions.dat").read_text(encoding="utf-8").splitlines():
        reference, account, kind, amount, date = row.split("|")
        cents = int(amount)
        running[account] += cents if kind == "DEPOSIT" else -cents
        history.append({"accountId": account, "type": kind, "amountCents": cents,
                        "reference": reference, "date": date, "status": "COMPLETED",
                        "balanceAfterCents": running[account]})
    if running != balances:
        raise RuntimeError("Native balances disagree with the persisted journal")
    return {"balances": balances, "history": history}


def oracle(binary: Path) -> dict[str, object]:
    """Apply supported successful and rejected actions without modifying original fixtures.

    Raises:
        RuntimeError: If native setup, results, or rejected-write invariants fail.
    """
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise RuntimeError("Compiled ledger unavailable; run python scripts/demo.py build first")
    with tempfile.TemporaryDirectory(prefix="ledger-parity-") as directory:
        data = Path(directory)
        for name in ("accounts.dat", "transactions.dat"):
            shutil.copyfile(ROOT / "seed" / name, data / name)
        initial = snapshot(binary, data)
        outcomes: list[dict[str, object]] = []
        for command, account, amount, reference, error in ACTIONS:
            before = (data / "transactions.dat").read_bytes()
            result = run(binary, data, command, account, amount, reference)
            expected = 2 if error else 0
            if result.returncode != expected or (error and error not in result.stdout):
                raise RuntimeError(f"Unexpected oracle outcome: {command}: {result.stdout}{result.stderr}")
            if error and before != (data / "transactions.dat").read_bytes():
                raise RuntimeError("Rejected native request changed history")
            state = snapshot(binary, data)
            outcomes.append({"accountId": account, "type": command.upper(), "amount": amount,
                             "reference": reference, "code": error or "COMPLETED",
                             "balanceCents": state["balances"][account]})
        return {"initial": initial, "outcomes": outcomes, "final": snapshot(binary, data)}


def main() -> int:
    """Emit reproducible JSON evidence consumed by the real-database Java parity test."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, default=ROOT / "bin" / ("ledger.exe" if os.name == "nt" else "ledger"))
    options = parser.parse_args()
    try:
        print(json.dumps(oracle(options.binary.resolve()), sort_keys=True))
        return 0
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        parser.exit(2, f"Parity setup or verification failed: {error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
