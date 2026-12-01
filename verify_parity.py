"""Compare the real HTTP ledger against compiled COBOL and verify process restart readback."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parent
BASE = os.environ.get("VERIFY_API_URL", "http://127.0.0.1:8080")


def request(path, payload=None, token=None):
    """Return actual HTTP status and decoded application response."""
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=None if payload is None else json.dumps(payload).encode(), headers=headers)
    try:
        with urllib.request.urlopen(req) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def start():
    """Start the packaged backend against an isolated persistent verification database."""
    env = dict(os.environ, DB_USERNAME="postgres", DB_PASSWORD="postgres", DB_NAME="ledger_parity_check", SEED_ON_STARTUP="true", LEDGER_SEED_DIR=str(ROOT / "seed"))
    process = subprocess.Popen(["java", "-Xmx384m", "-jar", str(ROOT / "backend/target/ledger-1.0.0.jar")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            if request("/api/health")[0] == 200:
                return process
        except OSError:
            time.sleep(.2)
    process.terminate()
    raise RuntimeError("Backend did not start")


def main():
    """Assert seed parity, postings/rejections and database state after a real application restart."""
    process = start()
    try:
        time.sleep(2)
        status, login = request("/api/v1/auth/login", {"email": "demo@ledger.example", "password": "LedgerDemo!2026"})
        assert status == 200
        token = login["token"]
        with tempfile.TemporaryDirectory() as folder:
            for name in ("accounts.dat", "transactions.dat"):
                shutil.copyfile(ROOT / "seed" / name, Path(folder) / name)
            env = dict(os.environ, LEDGER_DATA=folder)
            def cobol(*args):
                """Run the original executable on a disposable copy of its fixtures."""
                return subprocess.run([str(ROOT / "bin/ledger"), *args], env=env, capture_output=True, text=True)
            _, accounts = request("/api/v1/accounts", token=token)
            expected = {"A1001": "1000.00", "A1002": "2750.00", "A1003": "800.00", "A1004": "5000.00", "A1005": "0.00"}
            assert {a["id"]: a["balance"] for a in accounts["items"]} == expected
            for account, balance in expected.items():
                assert balance in cobol("account", account).stdout
            operations = [("deposit", "250.00", "PARITY-DEPOSIT", 201), ("withdraw", "100.00", "PARITY-WITHDRAW", 201), ("withdraw", "2000.00", "PARITY-OVERDRAFT", 422)]
            for kind, amount, reference, code in operations:
                legacy = cobol(kind, "A1001", amount, reference)
                status, result = request("/api/v1/transactions", {"accountId": "A1001", "type": kind.upper(), "amount": amount, "reference": reference, "requestKey": reference}, token)
                assert status == code
                assert legacy.returncode == (0 if code == 201 else 2)
            assert cobol("deposit", "A1004", "1.00", "PARITY-FROZEN").returncode == 2
            assert request("/api/v1/transactions", {"accountId": "A1004", "type": "DEPOSIT", "amount": "1.00", "reference": "PARITY-FROZEN", "requestKey": "PARITY-FROZEN"}, token)[0] == 422
            assert "1150.00" in cobol("account", "A1001").stdout
            before = request("/api/v1/accounts/A1001", token=token)[1]
            history = request("/api/v1/transactions?accountId=A1001", token=token)[1]
            assert before["balance"] == "1150.00" and history["total"] == 4
            process.terminate()
            process.wait(timeout=15)
            process = start()
            assert request("/api/v1/accounts/A1001", token=token)[1] == before
            assert request("/api/v1/transactions?accountId=A1001", token=token)[1] == history
            print("PASS: five seed balances, legacy deposit/withdraw/overdraft/frozen parity; balance/history/session survive process restart")
    finally:
        process.terminate()
        process.wait(timeout=15)


if __name__ == "__main__":
    main()
