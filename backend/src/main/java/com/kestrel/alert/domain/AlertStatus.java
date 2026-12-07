package com.kestrel.alert.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum AlertStatus {
    ACTIVE("Active"),
    TRIGGERED("Triggered"),
    CANCELLED("Cancelled"),
    EXPIRED("Expired");

    private final String label;

    AlertStatus(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static AlertStatus fromString(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("AlertStatus must not be blank");
        }
        String trimmed = value.trim();
        for (AlertStatus s : values()) {
            if (s.label.equalsIgnoreCase(trimmed) || s.name().equalsIgnoreCase(trimmed)) {
                return s;
            }
        }
        throw new IllegalArgumentException("Unknown alert status: " + value);
    }
}
