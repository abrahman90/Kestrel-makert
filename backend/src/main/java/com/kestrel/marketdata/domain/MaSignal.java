package com.kestrel.marketdata.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum MaSignal {
    STRONG_BUY("Strong Buy"),
    BUY("Buy"),
    NEUTRAL("Neutral"),
    SELL("Sell"),
    STRONG_SELL("Strong Sell");

    private final String label;

    MaSignal(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static MaSignal fromString(String value) {
        for (MaSignal signal : values()) {
            if (signal.label.equalsIgnoreCase(value) || signal.name().equalsIgnoreCase(value)) {
                return signal;
            }
        }
        throw new IllegalArgumentException("Unknown MA signal: " + value);
    }
}
