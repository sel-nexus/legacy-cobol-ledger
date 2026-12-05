package com.ledger.transactions;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.io.IOException;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

/** Carry exact decimal text without trimming, rounding or numeric coercion. */
public record PostingRequest(
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,40}", message = "Choose an account.") String accountId,
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "DEPOSIT|WITHDRAW", message = "Choose DEPOSIT or WITHDRAW.") String type,
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[0-9]{1,10}(\\.[0-9]{1,2})?", message = "Use a positive decimal amount with at most two decimal places.") String amount,
        @JsonDeserialize(using = StrictStringDeserializer.class)
        @NotNull @Pattern(regexp = "[A-Za-z0-9_-]{1,24}", message = "Use 1–24 ASCII letters, digits, underscores or hyphens.") String reference) {
    /** Reject coercion only for posting fields, leaving other request contracts unchanged. */
    public static final class StrictStringDeserializer extends JsonDeserializer<String> {
        /** Read exact JSON string text; leave null handling to existing validation.
         * Raises: JsonMappingException when the supplied value is not a JSON string.
         */
        @Override
        public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_STRING)) {
                throw JsonMappingException.from(parser, "Posting fields must be JSON strings.");
            }
            return parser.getText();
        }
    }
}
