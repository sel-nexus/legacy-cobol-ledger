"""Build, launch, reset, and verify the COBOL terminal and browser application."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / "bin" / ("ledger.exe" if os.name == "nt" else "ledger")
DATA_FILES = ("accounts.dat", "transactions.dat")


def data_directory() -> Path:
    """Resolve the selected working data directory independently of the caller."""
    return Path(os.environ.get("LEDGER_DATA", str(ROOT / "data"))).resolve()


def seed_data(reset: bool = False) -> None:
    """Initialize empty data, or explicitly restore the two known fixture files."""
    target = data_directory()
    if target == ROOT or target == ROOT / "seed" or target == Path(target.anchor):
        raise ValueError("LEDGER_DATA must name a separate working data directory")
    if not reset and target.exists() and any(target.iterdir()):
        return
    target.mkdir(parents=True, exist_ok=True)
    for name in DATA_FILES:
        shutil.copyfile(ROOT / "seed" / name, target / name)


def build() -> int:
    """Compile all COBOL modules with the compiler available on PATH."""
    compiler = shutil.which("cobc")
    if compiler is None:
        print("GnuCOBOL cobc was not found. Use Docker or install GnuCOBOL.", file=sys.stderr)
        return 2
    BINARY.parent.mkdir(parents=True, exist_ok=True)
    sources = [ROOT / "src" / "main.cob"]
    sources.extend(sorted(path for path in (ROOT / "src").glob("*.cob") if path.name != "main.cob"))
    command = [compiler, "-x", "-free", "-Wall", "-Wextra", "-Wno-terminator", "-Werror", "-I", str(ROOT / "copybooks"), "-o", str(BINARY)]
    result = subprocess.run(command + [str(path) for path in sources], cwd=ROOT, check=False)
    if result.returncode == 0:
        print(f"Built {BINARY}", flush=True)
    return result.returncode


def launch(arguments: list[str]) -> int:
    """Run the COBOL executable with the selected persistent data directory."""
    if not BINARY.is_file():
        print("Executable missing. Run: python scripts/demo.py build", file=sys.stderr)
        return 2
    seed_data()
    environment = os.environ.copy()
    environment["LEDGER_DATA"] = str(data_directory())
    return subprocess.run([str(BINARY), *arguments], cwd=ROOT, env=environment, check=False).returncode


def main() -> int:
    """Dispatch developer utilities or pass business commands to COBOL."""
    parser = argparse.ArgumentParser(description=__doc__, epilog="Commands: build, test, serve, reset --yes, demo, menu, accounts, account ID, deposit ID AMOUNT REF, withdraw ID AMOUNT REF, statement ID, summary")
    parser.add_argument("command", nargs="?", default="menu")
    parser.add_argument("arguments", nargs=argparse.REMAINDER)
    options = parser.parse_args()
    if options.command == "build":
        return build()
    if options.command == "serve":
        return subprocess.run([sys.executable, "-m", "web.server", *options.arguments], cwd=ROOT, check=False).returncode
    if options.command == "test":
        return subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"], cwd=ROOT, check=False).returncode
    if options.command == "reset":
        if options.arguments != ["--yes"]:
            print("Reset replaces the working accounts and transaction journal. Run reset --yes to confirm.", file=sys.stderr)
            return 2
        seed_data(reset=True)
        print("Restored five accounts and eight historical transactions.")
        return 0
    if options.command == "demo":
        print("Demo uses the current working data. Reset explicitly first for the expected baseline.", flush=True)
        commands = [("account", "A1001"), ("deposit", "A1001", "250.00", "DEMO-DEPOSIT"), ("withdraw", "A1001", "100.00", "DEMO-WITHDRAW"), ("withdraw", "A1001", "2000.00", "DEMO-REJECTED"), ("statement", "A1001")]
        for command in commands:
            print("\n> " + " ".join(command), flush=True)
            code = launch(list(command))
            expected = 2 if command[0] == "withdraw" and command[-1] == "DEMO-REJECTED" else 0
            if code != expected:
                print(f"Unexpected exit status {code}; expected {expected}.", file=sys.stderr)
                return 1
        return 0
    return launch([options.command, *options.arguments])


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError) as error:
        print(f"Launcher error: {error}", file=sys.stderr)
        raise SystemExit(1) from error
