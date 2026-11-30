       >>SOURCE FORMAT FREE
identification division.
program-id. ledger-load.
*> Validate the complete account file and replay the append-only journal.
environment division.
configuration section.
repository. function all intrinsic.
input-output section.
file-control.
    select input-file assign to input-path
        organization is line sequential
        file status is input-status.
    select raw-file assign to input-path
        organization is sequential
        file status is raw-status.
data division.
file section.
fd input-file
    record varying in size from 1 to 2048
    depending on input-length.
01 input-record pic x(2048).
fd raw-file.
01 raw-record pic x.
working-storage section.
01 input-path pic x(1200).
01 input-status pic xx.
01 input-length binary-long.
01 input-finished pic 9.
01 field-count binary-long.
01 field-table.
   05 parsed-field pic x(256) occurs 6 times.
01 account-index binary-long.
01 previous-index binary-long.
01 transaction-index binary-long.
01 matched-account binary-long.
01 valid-reference pic 9.
01 reference-text pic x(128).
01 journal-date pic x(8).
01 next-balance pic s9(14) comp-3.
01 raw-status pic xx.
01 raw-finished pic 9.
01 saw-byte pic 9.
01 last-byte pic x.
linkage section.
copy "ledger-state.cpy".
procedure division using ledger-state.
    move spaces to ls-error
    move 0 to ls-account-count ls-transaction-count
    move spaces to input-path
    string trim(ls-data-dir) "/accounts.dat" into input-path end-string
    open input input-file
    if input-status not = "00"
        move "STORAGE_ERROR|Cannot open accounts.dat" to ls-error
        goback
    end-if
    move 0 to input-finished
    perform until input-finished = 1 or ls-error not = spaces
        read input-file
        evaluate input-status
            when "10" move 1 to input-finished
            when "00" perform parse-fields perform load-account
            when other move "DATA_ERROR|Cannot read complete account record" to ls-error
        end-evaluate
    end-perform
    close input-file
    if input-status not = "00" and ls-error = spaces
        move "STORAGE_ERROR|Cannot close accounts.dat" to ls-error
    end-if
    if ls-error not = spaces goback end-if
    if ls-account-count = 0
        move "DATA_ERROR|Account file is empty" to ls-error
        goback
    end-if
    move spaces to input-path
    string trim(ls-data-dir) "/transactions.dat" into input-path end-string
    perform check-journal-termination
    if ls-error not = spaces goback end-if
    open input input-file
    if input-status not = "00"
        move "STORAGE_ERROR|Cannot open transactions.dat" to ls-error
        goback
    end-if
    move 0 to input-finished
    perform until input-finished = 1 or ls-error not = spaces
        read input-file
        evaluate input-status
            when "10" move 1 to input-finished
            when "00" perform parse-fields perform load-transaction
            when other move "DATA_ERROR|Cannot read complete transaction record" to ls-error
        end-evaluate
    end-perform
    close input-file
    if input-status not = "00" and ls-error = spaces
        move "STORAGE_ERROR|Cannot close transactions.dat" to ls-error
    end-if
    goback.

check-journal-termination.
    move 0 to raw-finished saw-byte
    move spaces to last-byte
    open input raw-file
    if raw-status not = "00"
        move "STORAGE_ERROR|Cannot open transactions.dat" to ls-error
        exit paragraph
    end-if
    perform until raw-finished = 1 or ls-error not = spaces
        read raw-file
        evaluate raw-status
            when "10" move 1 to raw-finished
            when "00" move 1 to saw-byte move raw-record to last-byte
            when other move "STORAGE_ERROR|Cannot inspect journal terminator" to ls-error
        end-evaluate
    end-perform
    close raw-file
    if raw-status not = "00" and ls-error = spaces
        move "STORAGE_ERROR|Cannot close journal inspection" to ls-error
    end-if
    if ls-error = spaces and saw-byte = 1 and last-byte not = x"0a"
        move "DATA_ERROR|Journal has an unterminated final record" to ls-error
    end-if.

parse-fields.
    initialize field-table
    move 0 to field-count
    unstring input-record delimited by "|"
        into parsed-field(1) parsed-field(2) parsed-field(3)
             parsed-field(4) parsed-field(5) parsed-field(6)
        tallying in field-count
    end-unstring.

load-account.
    if field-count not = 5 or ls-account-count >= 100
        move "DATA_ERROR|Account schema or capacity is invalid" to ls-error
        exit paragraph
    end-if
    if length(trim(parsed-field(1))) not = 5
        or parsed-field(1)(1:1) not = "A"
        or parsed-field(1)(2:4) is not numeric
        or length(trim(parsed-field(2))) not = 5
        or parsed-field(2)(1:1) not = "C"
        or parsed-field(2)(2:4) is not numeric
        or length(trim(parsed-field(3))) < 1
        or length(trim(parsed-field(3))) > 40
        or (parsed-field(4) not = "ACTIVE" and not = "FROZEN")
        or length(trim(parsed-field(5))) > 12
        or trim(parsed-field(5)) is not numeric
        move "DATA_ERROR|Invalid account fields" to ls-error
        exit paragraph
    end-if
    perform varying previous-index from 1 by 1 until previous-index > ls-account-count
        if ls-account-id(previous-index) = parsed-field(1)
            move "DATA_ERROR|Duplicate account ID" to ls-error
            exit paragraph
        end-if
    end-perform
    add 1 to ls-account-count
    move ls-account-count to account-index
    move parsed-field(1)(1:5) to ls-account-id(account-index)
    move parsed-field(2)(1:5) to ls-customer-id(account-index)
    move parsed-field(3)(1:40) to ls-name(account-index)
    move parsed-field(4)(1:6) to ls-status(account-index)
    compute ls-opening(account-index) = numval(parsed-field(5))
    move ls-opening(account-index) to ls-balance(account-index).

load-transaction.
    if field-count not = 5 or ls-transaction-count >= 10000
        move "DATA_ERROR|Journal schema or capacity is invalid" to ls-error
        exit paragraph
    end-if
    if length(trim(parsed-field(1))) > 24
        or length(trim(parsed-field(2))) not = 5
        or (parsed-field(3) not = "DEPOSIT" and not = "WITHDRAW")
        or length(trim(parsed-field(4))) > 12
        or trim(parsed-field(4)) is not numeric
        or length(trim(parsed-field(5))) not = 10
        or parsed-field(5)(5:1) not = "-"
        or parsed-field(5)(8:1) not = "-"
        move "DATA_ERROR|Invalid journal fields" to ls-error
        exit paragraph
    end-if
    move parsed-field(1)(1:128) to reference-text
    call "validate-reference" using reference-text valid-reference
    move spaces to journal-date
    string parsed-field(5)(1:4) parsed-field(5)(6:2) parsed-field(5)(9:2)
        into journal-date
    end-string
    if valid-reference = 0 or journal-date is not numeric
        move "DATA_ERROR|Invalid reference or date in journal" to ls-error
        exit paragraph
    end-if
    if test-date-yyyymmdd(numval(journal-date)) not = 0
        move "DATA_ERROR|Invalid calendar date in journal" to ls-error
        exit paragraph
    end-if
    move 0 to matched-account
    perform varying account-index from 1 by 1 until account-index > ls-account-count
        if ls-account-id(account-index) = parsed-field(2)
            move account-index to matched-account
        end-if
    end-perform
    if matched-account = 0 or numval(parsed-field(4)) = 0
        move "DATA_ERROR|Unknown account or zero amount in journal" to ls-error
        exit paragraph
    end-if
    perform varying previous-index from 1 by 1 until previous-index > ls-transaction-count
        if ls-reference(previous-index) = parsed-field(1)
            move "DATA_ERROR|Duplicate reference in journal" to ls-error
            exit paragraph
        end-if
    end-perform
    move ls-balance(matched-account) to next-balance
    if parsed-field(3) = "DEPOSIT"
        compute next-balance = next-balance + numval(parsed-field(4))
    else
        compute next-balance = next-balance - numval(parsed-field(4))
    end-if
    if next-balance < 0 or next-balance > 999999999999
        move "DATA_ERROR|Journal violates balance limits" to ls-error
        exit paragraph
    end-if
    compute ls-balance(matched-account) = next-balance
    add 1 to ls-transaction-count
    move ls-transaction-count to transaction-index
    move parsed-field(1)(1:24) to ls-reference(transaction-index)
    move parsed-field(2)(1:5) to ls-tx-account(transaction-index)
    move parsed-field(3)(1:8) to ls-kind(transaction-index)
    compute ls-cents(transaction-index) = numval(parsed-field(4))
    move parsed-field(5)(1:10) to ls-date(transaction-index).
end program ledger-load.

identification division.
program-id. ledger-append.
*> Append a validated posting and report any uncertain write outcome.
environment division.
configuration section.
repository. function all intrinsic.
input-output section.
file-control.
    select journal-file assign to journal-path
        organization is line sequential
        file status is journal-status.
data division.
file section.
fd journal-file
    record varying in size from 1 to 256
    depending on journal-length.
01 journal-record pic x(256).
working-storage section.
01 journal-path pic x(1200).
01 journal-status pic xx.
01 journal-length binary-long.
01 cents-text pic 9(12).
01 kind-text pic x(8).
linkage section.
copy "ledger-state.cpy".
copy "request.cpy".
copy "result.cpy".
procedure division using ledger-state ledger-request ledger-result.
    move spaces to journal-path journal-record
    string trim(ls-data-dir) "/transactions.dat" into journal-path end-string
    if rq-command = "deposit" move "DEPOSIT" to kind-text
        else move "WITHDRAW" to kind-text end-if
    move rs-amount to cents-text
    string trim(rq-reference) "|" trim(rq-account) "|"
        trim(kind-text) "|" cents-text "|" rs-date
        into journal-record
    end-string
    compute journal-length = length(trim(journal-record trailing))
    open extend journal-file
    if journal-status not = "00"
        move 1 to rs-code
        move "STORAGE_ERROR|Cannot open journal for posting" to rs-error
        goback
    end-if
    write journal-record
    if journal-status not = "00"
        move 1 to rs-code
        move "STORAGE_ERROR|Write outcome uncertain; inspect journal before retry" to rs-error
    end-if
    close journal-file
    if journal-status not = "00"
        move 1 to rs-code
        move "STORAGE_ERROR|Close outcome uncertain; inspect journal before retry" to rs-error
    end-if
    goback.
end program ledger-append.
