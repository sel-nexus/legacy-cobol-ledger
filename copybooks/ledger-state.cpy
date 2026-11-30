01 ledger-state.
   05 ls-data-dir pic x(1024).
   05 ls-error pic x(160).
   05 ls-account-count binary-long.
   05 ls-transaction-count binary-long.
   05 ls-accounts occurs 100 times.
      10 ls-account-id pic x(5).
      10 ls-customer-id pic x(5).
      10 ls-name pic x(40).
      10 ls-status pic x(6).
      10 ls-opening pic 9(12) comp-3.
      10 ls-balance pic 9(12) comp-3.
   05 ls-transactions occurs 10000 times.
      10 ls-reference pic x(24).
      10 ls-tx-account pic x(5).
      10 ls-kind pic x(8).
      10 ls-cents pic 9(12) comp-3.
      10 ls-date pic x(10).
