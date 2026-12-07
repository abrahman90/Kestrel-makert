package com.kestrel.common.util;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum Timeframe {
    M1("1m", 60L),
    M5("5m", 300L),
    M15("15m", 900L),
    M30("30m", 1800L),
    H1("1h", 3600L),
    H4("4h", 14400L),
    D1("1D", 86400L),
    W1("1W", 604800L),
    MO1("1M", 2592000L);

    private final String code;
    private final long durationSeconds;

    Timeframe(String code, long durationSeconds) {
        this.code = code;
        this.durationSeconds = durationSeconds;
    }

    @JsonValue
    public String getCode() {
        return code;
    }

    public long getDurationSeconds() {
        return durationSeconds;
    }

    /**
     * Strictly case-sensitive lookup matching exact frontend timeframe strings
     * (e.g. "1m" = 1 minute, "1M" = 1 month).
     */
    @JsonCreator
    public static Timeframe fromCode(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Timeframe must not be blank");
        }
        String trimmed = value.trim();
        for (Timeframe tf : values()) {
            if (tf.code.equals(trimmed)) {
                return tf;
            }
        }
        throw new IllegalArgumentException("Unsupported timeframe: " + value);
    }
}
