package com.ledger.transactions;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.io.IOException;

/** Carry posting inputs without Jackson's numeric-to-string coercion. */
public record MovementRequest(
    @JsonDeserialize(using = StrictString.class) String accountId,
    @JsonDeserialize(using = StrictString.class) String type,
    @JsonDeserialize(using = StrictString.class) String amount,
    @JsonDeserialize(using = StrictString.class) String reference,
    @JsonDeserialize(using = StrictString.class) String requestKey) {
    /** Reject non-string JSON tokens at the transport boundary. */
    public static class StrictString extends JsonDeserializer<String> {
        /** Preserve the exact submitted text, including whitespace. */
        @Override public String deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_STRING)) {
                return (String) context.handleUnexpectedToken(String.class, parser);
            }
            return parser.getText();
        }
    }
}
