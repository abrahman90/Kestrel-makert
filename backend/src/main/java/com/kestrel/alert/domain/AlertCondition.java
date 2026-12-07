package com.kestrel.alert.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum AlertCondition {
    CROSSING("Crossing"),
    CROSSES_ABOVE("Crossing Up"),
    CROSSES_BELOW("Crossing Down"),
    GREATER_THAN("Greater Than"),
    LESS_THAN("Less Than");

    private final String label;

    AlertCondition(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static AlertCondition fromString(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("AlertCondition must not be blank");
        }
        String trimmed = value.trim();
        for (AlertCondition c : values()) {
            if (c.label.equalsIgnoreCase(trimmed) || c.name().equalsIgnoreCase(trimmed)) {
                return c;
            }
        }
        throw new IllegalArgumentException("Unknown alert condition: " + value);
    }
}
