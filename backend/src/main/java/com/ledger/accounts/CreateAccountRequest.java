package com.ledger.accounts;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.fasterxml.jackson.databind.deser.std.StdDeserializer;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.io.IOException;

/** Accept only a display name; ownership and financial state are server-controlled. */
public record CreateAccountRequest(
    @NotBlank(message = "Account name is required")
    @Size(max = 100, message = "Account name must be at most 100 characters")
    @JsonDeserialize(using = StrictNameDeserializer.class) String name) {
    /** Reject Jackson's scalar-to-string coercion at this financial request boundary. */
    public static class StrictNameDeserializer extends StdDeserializer<String> {
        /** Bind strict JSON string parsing. */
        public StrictNameDeserializer() { super(String.class); }
        /** Read literal strings only; null is rejected by bean validation. */
        @Override public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_STRING)) {
                return context.reportInputMismatch(String.class, "Account name must be a string");
            }
            return parser.getText();
        }
    }
}
