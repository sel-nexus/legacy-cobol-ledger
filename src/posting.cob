       >>SOURCE FORMAT FREE
identification division.
program-id. ledger-post.
*> Enforce posting rules before appending a new transaction to the journal.
environment division.
configuration section.
repository. function all intrinsic.
data division.
working-storage section.
01 account-index binary-long.
01 transaction-index binary-long.
01 matched-account binary-long.
01 valid-amount pic 9.
01 valid-reference pic 9.
01 next-balance pic s9(14) comp-3.
01 current-timestamp pic x(21).
01 validation-text pic x(128).
01 parsed-cents pic 9(12) comp-3.
linkage section.
copy "ledger-state.cpy".
copy "request.cpy".
copy "result.cpy".
procedure division using ledger-state ledger-request ledger-result.
    initialize ledger-result
    move 2 to rs-code
    move 0 to matched-account
    perform varying account-index from 1 by 1 until account-index > ls-account-count
        if rq-account = ls-account-id(account-index)
            move account-index to matched-account
        end-if
    end-perform
    if matched-account = 0
        move "ACCOUNT_NOT_FOUND|No matching account" to rs-error
        goback
    end-if
    if ls-status(matched-account) = "FROZEN"
        move "ACCOUNT_FROZEN|Posting is disabled for this account" to rs-error
        goback
    end-if
    move rq-amount to validation-text
    call "parse-money" using validation-text parsed-cents valid-amount
    move parsed-cents to rs-amount
    if valid-amount = 0
        move "INVALID_AMOUNT|Use a positive amount with at most two decimal places" to rs-error
        goback
    end-if
    move rq-reference to validation-text
    call "validate-reference" using validation-text valid-reference
    if valid-reference = 0
        move "INVALID_REFERENCE|Use 1-24 letters, digits, hyphens or underscores" to rs-error
        goback
    end-if
    perform varying transaction-index from 1 by 1 until transaction-index > ls-transaction-count
        if rq-reference = ls-reference(transaction-index)
            move "DUPLICATE_REFERENCE|Reference already exists; posting was not repeated" to rs-error
            goback
        end-if
    end-perform
    if ls-transaction-count >= 10000
        move "CAPACITY_LIMIT|Journal has reached 10000 transactions" to rs-error
        goback
    end-if
    move ls-balance(matched-account) to next-balance
    if rq-command = "deposit"
        add rs-amount to next-balance
    else
        subtract rs-amount from next-balance
    end-if
    if next-balance < 0
        move "INSUFFICIENT_FUNDS|Withdrawal exceeds the available balance" to rs-error
        goback
    end-if
    if next-balance > 999999999999
        move "BALANCE_LIMIT|Maximum balance is 9999999999.99" to rs-error
        goback
    end-if
    compute rs-balance = next-balance
    move current-date to current-timestamp
    string current-timestamp(1:4) "-" current-timestamp(5:2) "-"
        current-timestamp(7:2) into rs-date
    end-string
    move 0 to rs-code
    call "ledger-append" using ledger-state ledger-request ledger-result
    goback.
end program ledger-post.
