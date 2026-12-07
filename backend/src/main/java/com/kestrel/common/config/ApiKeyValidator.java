package com.kestrel.common.config;

import java.util.Locale;

/**
 * Secret-safe API key and credential format validator.
 * Detects missing, placeholder, quote-wrapped, or line-concatenated credentials
 * without ever including raw secret characters in diagnostic messages.
 */
public final class ApiKeyValidator {

    public record ValidationResult(
            boolean valid,
            String issueCode,
            String diagnostic,
            String sanitizedValue,
            boolean hadOuterQuotes
    ) {
    }

    private ApiKeyValidator() {
    }

    public static ValidationResult validateApiKey(String envVarName, String rawValue) {
        if (rawValue == null || rawValue.isBlank()) {
            return new ValidationResult(
                    false,
                    "MISSING_KEY",
                    envVarName + " is not configured (blank or unset)",
                    "",
                    false
            );
        }

        String trimmed = rawValue.trim();
        boolean hadOuterQuotes = false;
        String candidate = trimmed;

        if (candidate.length() >= 2
                && ((candidate.startsWith("\"") && candidate.endsWith("\""))
                || (candidate.startsWith("'") && candidate.endsWith("'")))) {
            hadOuterQuotes = true;
            candidate = candidate.substring(1, candidate.length() - 1).trim();
        }

        if (candidate.isEmpty()) {
            return new ValidationResult(
                    false,
                    "MISSING_KEY",
                    envVarName + " is empty after removing surrounding quotes",
                    "",
                    hadOuterQuotes
            );
        }

        // Detect corrupted .env concatenation (e.g. 'key1'OTHER_VAR='key2' or missing newline)
        if (candidate.contains("'") || candidate.contains("\"") || candidate.contains("=")) {
            return new ValidationResult(
                    false,
                    "MALFORMED_KEY",
                    envVarName + " appears malformed (contains embedded quotes or '='; check .env for missing newline or accidental quoting)",
                    "",
                    hadOuterQuotes
            );
        }

        if (containsWhitespaceOrControl(candidate)) {
            return new ValidationResult(
                    false,
                    "MALFORMED_KEY",
                    envVarName + " contains whitespace or control characters",
                    "",
                    hadOuterQuotes
            );
        }

        if (isPlaceholder(candidate)) {
            return new ValidationResult(
                    false,
                    "PLACEHOLDER_KEY",
                    envVarName + " uses a placeholder value instead of a real API key",
                    "",
                    hadOuterQuotes
            );
        }

        String note = hadOuterQuotes
                ? envVarName + " is wrapped in quotes; stripped surrounding quotes (prefer unquoted values in .env)"
                : "OK";
        return new ValidationResult(true, "OK", note, candidate, hadOuterQuotes);
    }

    public static boolean isWrappedInQuotes(String rawValue) {
        if (rawValue == null) {
            return false;
        }
        String trimmed = rawValue.trim();
        return trimmed.length() >= 2
                && ((trimmed.startsWith("\"") && trimmed.endsWith("\""))
                || (trimmed.startsWith("'") && trimmed.endsWith("'")));
    }

    private static boolean containsWhitespaceOrControl(String value) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isWhitespace(c) || Character.isISOControl(c)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isPlaceholder(String value) {
        String lower = value.toLowerCase(Locale.ROOT);
        return lower.contains("change_me")
                || lower.contains("your_")
                || lower.equals("placeholder")
                || lower.equals("example")
                || lower.equals("replace_me")
                || lower.equals("demo")
                || lower.equals("changeme");
    }
}
