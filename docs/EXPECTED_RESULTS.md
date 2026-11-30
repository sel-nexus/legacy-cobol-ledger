# Expected demonstration results

Start with `reset --yes`. Data starts with five accounts, eight transactions
and a total balance of 9550.00.

| Step | Command passed to the launcher | Required result | Exit |
| --- | --- | --- | --- |
| 1 | account A1001 | BALANCE\|1000.00 | 0 |
| 2 | deposit A1001 250.00 DEMO-DEPOSIT | OK\|POSTED\|DEMO-DEPOSIT; BALANCE\|1250.00 | 0 |
| 3 | withdraw A1001 100.00 DEMO-WITHDRAW | OK\|POSTED\|DEMO-WITHDRAW; BALANCE\|1150.00 | 0 |
| 4 | withdraw A1001 2000.00 DEMO-REJECTED | ERROR\|INSUFFICIENT_FUNDS; no journal change | 2 |
| 5 | statement A1001 | Original two entries plus the two successful demo postings; BALANCE\|1150.00 | 0 |
| 6 | summary | ACCOUNTS\|5; TRANSACTIONS\|10; TOTAL_BALANCE\|9700.00 | 0 |

The complete final A1001 statement is:

```text
ACCOUNT|A1001
CUSTOMER|C1001|Asha Rao
STATUS|ACTIVE
OPENING_BALANCE|1000.00
REFERENCE|TYPE|AMOUNT|DATE
SEED-001|DEPOSIT|200.00|2026-11-01
SEED-002|WITHDRAW|200.00|2026-11-02
DEMO-DEPOSIT|DEPOSIT|250.00|<runtime date>
DEMO-WITHDRAW|WITHDRAW|100.00|<runtime date>
BALANCE|1150.00
```

The rejected withdrawal does not appear in history. Restarting the app preserves
1150.00. Repeating DEMO-DEPOSIT returns DUPLICATE_REFERENCE without a new entry.
Posting to A1004 returns ACCOUNT_FROZEN. A1005 starts empty and can demonstrate
0.10 + 0.20 = 0.30 exactly.

After demonstration, `reset --yes` restores the five original balances and eight
original entries. Running tests does not modify the demonstration volume.
