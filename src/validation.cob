       >>SOURCE FORMAT FREE
identification division.
program-id. parse-money.
*> Accept unsigned decimal money and return exact positive integer cents.
environment division.
configuration section.
repository. function all intrinsic.
data division.
working-storage section.
01 character-index binary-long.
01 text-length binary-long.
01 whole-digits binary-long.
01 fraction-digits binary-long.
01 seen-dot pic 9.
01 whole-value pic 9(12) comp-3.
01 fraction-value pic 99 comp-3.
01 current-character pic x.
linkage section.
01 amount-text pic x(128).
01 amount-cents pic 9(12) comp-3.
01 valid-amount pic 9.
procedure division using amount-text amount-cents valid-amount.
    move 0 to valid-amount amount-cents whole-digits fraction-digits
        seen-dot whole-value fraction-value
    compute text-length = length(trim(amount-text trailing))
    if text-length = 0 goback end-if
    perform varying character-index from 1 by 1
        until character-index > text-length
        move amount-text(character-index:1) to current-character
        evaluate true
            when current-character >= "0" and current-character <= "9"
                if seen-dot = 0
                    add 1 to whole-digits
                    if whole-digits > 10 goback end-if
                    compute whole-value = whole-value * 10 + numval(current-character)
                else
                    add 1 to fraction-digits
                    if fraction-digits > 2 goback end-if
                    compute fraction-value = fraction-value * 10 + numval(current-character)
                end-if
            when current-character = "." and seen-dot = 0
                move 1 to seen-dot
            when other goback
        end-evaluate
    end-perform
    if whole-digits = 0 or (seen-dot = 1 and fraction-digits = 0)
        goback
    end-if
    if fraction-digits = 1 multiply 10 by fraction-value end-if
    compute amount-cents = whole-value * 100 + fraction-value
    if amount-cents > 0 move 1 to valid-amount end-if
    goback.
end program parse-money.

identification division.
program-id. validate-reference.
*> Require a nonempty identifier that fits one journal reference field.
environment division.
configuration section.
repository. function all intrinsic.
data division.
working-storage section.
01 character-index binary-long.
01 text-length binary-long.
01 current-character pic x.
linkage section.
01 reference-text pic x(128).
01 valid-reference pic 9.
procedure division using reference-text valid-reference.
    move 0 to valid-reference
    compute text-length = length(trim(reference-text trailing))
    if text-length < 1 or text-length > 24 goback end-if
    perform varying character-index from 1 by 1 until character-index > text-length
        move reference-text(character-index:1) to current-character
        if not ((current-character >= "A" and current-character <= "Z")
            or (current-character >= "a" and current-character <= "z")
            or (current-character >= "0" and current-character <= "9")
            or current-character = "-" or current-character = "_")
            goback
        end-if
    end-perform
    move 1 to valid-reference
    goback.
end program validate-reference.
