       >>SOURCE FORMAT FREE
identification division.
program-id. ledger-main.
*> Parse terminal commands and dispatch the ledger operations.
environment division.
configuration section.
repository. function all intrinsic.
data division.
working-storage section.
copy "ledger-state.cpy".
copy "request.cpy".
copy "result.cpy".
01 argument-count binary-long.
01 argument-index binary-long.
01 argument-table.
   05 command-argument pic x(256) occurs 5 times.
01 menu-choice pic x(128).
01 menu-finished pic 9 value 0.
01 exit-status binary-long value 0.
01 money-display pic z(10)9.99.
procedure division.
start-app.
    initialize ledger-state ledger-request ledger-result
    accept ls-data-dir from environment "LEDGER_DATA"
        on exception move "data" to ls-data-dir
    end-accept
    if ls-data-dir = spaces move "data" to ls-data-dir end-if
    accept argument-count from argument-number
    if argument-count = 0
        move "menu" to rq-command
    else
        if argument-count > 4
            perform usage-error
        else
            perform varying argument-index from 1 by 1
                until argument-index > argument-count
                accept command-argument(argument-index) from argument-value
            end-perform
            if length(trim(command-argument(1))) > 16
                perform usage-error
            else
                move command-argument(1)(1:16) to rq-command
                evaluate trim(rq-command)
                    when "menu" when "accounts" when "summary"
                        if argument-count not = 1 perform usage-error end-if
                    when "account" when "statement"
                        if argument-count not = 2 perform usage-error end-if
                    when "deposit" when "withdraw"
                        if argument-count not = 4 perform usage-error end-if
                    when other perform usage-error
                end-evaluate
                perform varying argument-index from 2 by 1
                    until argument-index > argument-count
                    if length(trim(command-argument(argument-index))) > 128
                        perform usage-error
                    end-if
                end-perform
                move command-argument(2)(1:128) to rq-account
                move command-argument(3)(1:128) to rq-amount
                move command-argument(4)(1:128) to rq-reference
            end-if
        end-if
    end-if
    if exit-status = 0
        if rq-command = "menu"
            perform run-menu
        else
            perform execute-command
        end-if
    end-if
    move exit-status to return-code
    goback.

usage-error.
    if exit-status = 0
        display "ERROR|USAGE_ERROR|Use menu, accounts, account ID, "
            "deposit ID AMOUNT REF, withdraw ID AMOUNT REF, "
            "statement ID, or summary"
    end-if
    move 2 to exit-status.

execute-command.
    move 0 to exit-status
    initialize ledger-result
    call "ledger-load" using ledger-state
    if ls-error not = spaces
        display "ERROR|" trim(ls-error)
        move 1 to exit-status
    else
        evaluate trim(rq-command)
            when "deposit" when "withdraw"
                call "ledger-post" using ledger-state ledger-request ledger-result
                if rs-code = 0
                    display "OK|POSTED|" trim(rq-reference)
                    compute money-display = rs-balance / 100
                    display "BALANCE|" trim(money-display)
                end-if
            when other
                call "ledger-report" using ledger-state ledger-request ledger-result
        end-evaluate
        if rs-code not = 0
            display "ERROR|" trim(rs-error)
            move rs-code to exit-status
        end-if
    end-if.

run-menu.
    display "COBOL LEDGER - Fictional single-user banking demonstration"
    perform until menu-finished = 1
        display " "
        display "1 Accounts  2 Deposit  3 Withdraw  4 Account"
        display "5 Statement  6 Summary  0 Exit"
        display "Choice: " with no advancing
        move spaces to menu-choice
        accept menu-choice
            on exception move "0" to menu-choice
        end-accept
        initialize ledger-request
        evaluate trim(menu-choice)
            when "0" move 1 to menu-finished
            when "1" move "accounts" to rq-command
            when "2" move "deposit" to rq-command
            when "3" move "withdraw" to rq-command
            when "4" move "account" to rq-command
            when "5" move "statement" to rq-command
            when "6" move "summary" to rq-command
            when other display "ERROR|USAGE_ERROR|Choose a menu number"
        end-evaluate
        if rq-command not = spaces
            if rq-command = "deposit" or "withdraw" or "account" or "statement"
                display "Account ID: " with no advancing
                accept rq-account
                    on exception move 1 to menu-finished
                end-accept
            end-if
            if rq-command = "deposit" or "withdraw"
                display "Amount (for example 25.50): " with no advancing
                accept rq-amount
                    on exception move 1 to menu-finished
                end-accept
                display "Unique reference (letters/digits/-/_): " with no advancing
                accept rq-reference
                    on exception move 1 to menu-finished
                end-accept
            end-if
            if menu-finished = 0 perform execute-command end-if
        end-if
    end-perform
    move 0 to exit-status
    display "Goodbye.".
