package com.kestrel.streaming.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.util.Timeframe;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

/**
 * Parses and validates client-to-server WebSocket JSON commands:
 * - {@code { "action": "subscribe" | "unsubscribe", "symbols": [...], "timeframes": [...] }}
 * - {@code { "action": "ping" }}
 *
 * Symbols are validated case-sensitively against the active symbols table; timeframes are
 * validated against the exact nine frontend timeframe strings.
 */
public final class ClientMessageValidator {

    public enum Action {
        SUBSCRIBE,
        UNSUBSCRIBE,
        PING
    }

    public record ParsedCommand(
            Action action,
            List<String> symbols,
            List<Timeframe> timeframes
    ) {
    }

    public record ValidationResult(
            ParsedCommand command,
            String errorCode,
            String errorMessage
    ) {
        public boolean isValid() {
            return command != null && errorCode == null;
        }

        public static ValidationResult ok(ParsedCommand cmd) {
            return new ValidationResult(cmd, null, null);
        }

        public static ValidationResult error(String code, String message) {
            return new ValidationResult(null, code, message);
        }
    }

    private ClientMessageValidator() {
    }

    public static ValidationResult parseAndValidate(
            String rawJson,
            ObjectMapper objectMapper,
            Predicate<String> exactActiveSymbolCheck) {
        if (rawJson == null || rawJson.isBlank()) {
            return ValidationResult.error("INVALID_JSON", "Message payload must not be empty");
        }
        JsonNode root;
        try {
            root = objectMapper.readTree(rawJson);
        } catch (Exception ex) {
            return ValidationResult.error("INVALID_JSON", "Malformed JSON message");
        }
        if (root == null || !root.isObject()) {
            return ValidationResult.error("INVALID_JSON", "Message must be a JSON object");
        }

        JsonNode actionNode = root.get("action");
        if (actionNode == null || !actionNode.isTextual()) {
            return ValidationResult.error("INVALID_ACTION", "Field 'action' is required");
        }

        Action action = switch (actionNode.asText()) {
            case "subscribe" -> Action.SUBSCRIBE;
            case "unsubscribe" -> Action.UNSUBSCRIBE;
            case "ping" -> Action.PING;
            default -> null;
        };
        if (action == null) {
            return ValidationResult.error("INVALID_ACTION",
                    "Unsupported action: " + actionNode.asText() + ". Expected subscribe, unsubscribe, or ping");
        }

        if (action == Action.PING) {
            return ValidationResult.ok(new ParsedCommand(Action.PING, List.of(), List.of()));
        }

        JsonNode symbolsNode = root.get("symbols");
        if (symbolsNode == null || !symbolsNode.isArray() || symbolsNode.isEmpty()) {
            return ValidationResult.error("INVALID_SYMBOLS", "Field 'symbols' must be a non-empty array");
        }

        Set<String> symbols = new LinkedHashSet<>();
        for (JsonNode sNode : symbolsNode) {
            if (!sNode.isTextual() || sNode.asText().isBlank()) {
                return ValidationResult.error("INVALID_SYMBOLS", "Every entry in 'symbols' must be a non-blank string");
            }
            String symbol = sNode.asText();
            if (!exactActiveSymbolCheck.test(symbol)) {
                return ValidationResult.error("UNKNOWN_SYMBOL", "Unknown or inactive symbol (case-sensitive): " + symbol);
            }
            symbols.add(symbol);
        }

        List<Timeframe> timeframes = new ArrayList<>();
        JsonNode tfNode = root.get("timeframes");
        if (tfNode != null && !tfNode.isNull()) {
            if (!tfNode.isArray()) {
                return ValidationResult.error("INVALID_TIMEFRAME", "Field 'timeframes' must be an array");
            }
            Set<Timeframe> uniqueTfs = new LinkedHashSet<>();
            for (JsonNode item : tfNode) {
                if (!item.isTextual()) {
                    return ValidationResult.error("INVALID_TIMEFRAME", "Each timeframe must be a string");
                }
                try {
                    uniqueTfs.add(Timeframe.fromCode(item.asText()));
                } catch (IllegalArgumentException ex) {
                    return ValidationResult.error("INVALID_TIMEFRAME", "Unsupported timeframe: " + item.asText());
                }
            }
            timeframes.addAll(uniqueTfs);
        }

        return ValidationResult.ok(new ParsedCommand(action, List.copyOf(symbols), List.copyOf(timeframes)));
    }
}
