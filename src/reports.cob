       >>SOURCE FORMAT FREE
identification division.
program-id. ledger-report.
*> Display balances, account statements, and journal-derived totals.
environment division.
configuration section.
repository. function all intrinsic.
data division.
working-storage section.
01 account-index binary-long.
01 transaction-index binary-long.
01 matched-account binary-long.
01 money-display pic z(10)9.99.
01 total-display pic z(12)9.99.
01 total-cents pic 9(14) comp-3.
01 count-display pic z(9)9.
linkage section.
copy "ledger-state.cpy".
copy "request.cpy".
copy "result.cpy".
procedure division using ledger-state ledger-request ledger-result.
    initialize ledger-result
    evaluate trim(rq-command)
        when "accounts"
            display "ACCOUNT|NAME|STATUS|BALANCE"
            perform varying account-index from 1 by 1 until account-index > ls-account-count
                compute money-display = ls-balance(account-index) / 100
                display ls-account-id(account-index) "|" trim(ls-name(account-index))
                    "|" trim(ls-status(account-index)) "|" trim(money-display)
            end-perform
        when "summary"
            move 0 to total-cents
            perform varying account-index from 1 by 1 until account-index > ls-account-count
                add ls-balance(account-index) to total-cents
            end-perform
            move ls-account-count to count-display
            display "ACCOUNTS|" trim(count-display)
            move ls-transaction-count to count-display
            display "TRANSACTIONS|" trim(count-display)
            compute total-display = total-cents / 100
            display "TOTAL_BALANCE|" trim(total-display)
        when other
            move 0 to matched-account
            perform varying account-index from 1 by 1 until account-index > ls-account-count
                if rq-account = ls-account-id(account-index)
                    move account-index to matched-account
                end-if
            end-perform
            if matched-account = 0
                move 2 to rs-code
                move "ACCOUNT_NOT_FOUND|No matching account" to rs-error
                goback
            end-if
            display "ACCOUNT|" ls-account-id(matched-account)
            display "CUSTOMER|" ls-customer-id(matched-account) "|" trim(ls-name(matched-account))
            display "STATUS|" trim(ls-status(matched-account))
            if rq-command = "statement"
                compute money-display = ls-opening(matched-account) / 100
                display "OPENING_BALANCE|" trim(money-display)
                display "REFERENCE|TYPE|AMOUNT|DATE"
                perform varying transaction-index from 1 by 1 until transaction-index > ls-transaction-count
                    if ls-tx-account(transaction-index) = ls-account-id(matched-account)
                        compute money-display = ls-cents(transaction-index) / 100
                        display trim(ls-reference(transaction-index)) "|"
                            trim(ls-kind(transaction-index)) "|" trim(money-display)
                            "|" ls-date(transaction-index)
                    end-if
                end-perform
            end-if
            compute money-display = ls-balance(matched-account) / 100
            display "BALANCE|" trim(money-display)
    end-evaluate
    goback.
end program ledger-report.
