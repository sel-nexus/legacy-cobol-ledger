package com.ledger.accounts;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.io.IOException;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Accept only a trimmed display label; ownership and defaults are server decisions. */
public record CreateAccountRequest(
        @JsonDeserialize(using = StrictLabelDeserializer.class)
        @NotBlank(message = "Enter an account label.")
        @Size(max = 40, message = "Use at most 40 characters.") String label) {
    /** Normalize before validation for HTTP and direct service callers alike. */
    public CreateAccountRequest {
        label = label == null ? null : label.strip();
    }

    /** Reject scalar coercion only for account labels, leaving other request contracts unchanged. */
    public static final class StrictLabelDeserializer extends JsonDeserializer<String> {
        /** Read a JSON string; leave null handling to the existing label validation.
         * Raises: JsonMappingException when the supplied label is not a JSON string.
         */
        @Override
        public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_STRING)) {
                throw JsonMappingException.from(parser, "Account label must be a JSON string.");
            }
            return parser.getText();
        }
    }
}
