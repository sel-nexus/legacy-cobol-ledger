# COBOL data and behavior contract

Both files are text with five pipe-delimited fields per record and one record
per line. Seed fixtures use ASCII/UTF-8 without BOM and LF endings. Native
GnuCOBOL text files may use the platform line ending. Do not edit working files
while the application is running. All monetary storage values are **integer
cents**, without a sign, separator or decimal point.

## Accounts

`account-id|customer-id|customer-name|status|opening-cents`

Example: `A1001|C1001|Asha Rao|ACTIVE|100000`

IDs use `A` or `C` followed by four digits. Account IDs must be unique. Names
contain 1–40 characters without pipes. Status is ACTIVE or FROZEN. Opening cents
range from 0 to 999999999999. At most 100 accounts are supported. Account records
are read-only during normal app use; reset restores their fixture values.

## Transactions

`reference|account-id|type|positive-cents|date`

Example: `SEED-001|A1001|DEPOSIT|20000|2026-11-01`

References are globally unique, case-sensitive, 1–24 ASCII letters, digits,
hyphens or underscores. Type is DEPOSIT or WITHDRAW. Cents range from 1 to
999999999999. Date is a valid Gregorian calendar date in YYYY-MM-DD form.
Historical dates remain unchanged. New dates use the COBOL runtime's local
calendar date; the default Docker environment uses UTC.

Replay follows physical journal order, not sorting by date. Each entry must
reference an existing account and keep its running balance within 0 through
999999999999 cents. A current frozen account may have valid historical entries;
its current status controls new postings. At most 10000 entries are supported.

Missing files are storage errors. Malformed, unknown-account, duplicate-reference,
or balance-invalid history prevents further operations. A nonempty journal must
end in a newline, preventing a new append from joining an unterminated record.
No automatic repair or
reset occurs. A successful posting appends a single journal record; account
opening records are never rewritten.

## Posting input and output

CLI amounts require 1–10 whole digits, optionally followed by a decimal point
and one or two fractional digits. Values must be positive. Signs, commas,
exponents, leading spaces and excess decimal places are rejected. Input storage
uses fixed-length COBOL fields, so trailing padding spaces are ignored.
Amounts and balances use packed decimal integer cents, not floating point.

Deposits to frozen accounts and withdrawals from frozen accounts are rejected.
Withdrawals cannot exceed current balance. Deposits cannot exceed the maximum
balance. Reusing a reference is an error and never creates another posting, even
if the caller supplies an otherwise identical request.

Text output uses pipes. Money is printed with two decimal places and no currency
symbol or grouping separators. Success exits 0. Business/input rejection exits 2.
Storage or persisted-data failure exits 1. Interactive mode displays individual
errors and remains usable; selecting Exit ends the menu with 0.

The journal is the transaction audit record. Terminal errors are returned to
the terminal. The web server logs operation confirmations, references and errors
to standard output without logging passwords. Storage failures after a write
may have an uncertain outcome: inspect the
reference in the journal before retrying. This single-user demo does not claim
independent concurrent-writer safety or power-loss durability. The browser
server serializes its own requests with one process-local lock; terminal
commands and other independently running app instances do not share that lock.
