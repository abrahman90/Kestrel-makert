package com.kestrel.marketdata.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum MarketStatus {
    OPEN("Open"),
    EXTENDED("Extended"),
    CLOSED("Closed"),
    ALWAYS_OPEN("24/7");

    private final String label;

    MarketStatus(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static MarketStatus fromString(String value) {
        for (MarketStatus s : values()) {
            if (s.label.equalsIgnoreCase(value) || s.name().equalsIgnoreCase(value)) {
                return s;
            }
        }
        throw new IllegalArgumentException("Unknown market status: " + value);
    }
}
