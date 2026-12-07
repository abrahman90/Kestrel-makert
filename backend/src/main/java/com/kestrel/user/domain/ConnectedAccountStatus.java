package com.kestrel.user.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum ConnectedAccountStatus {
    CONNECTED("Connected"),
    DISCONNECTED("Disconnected");

    private final String label;

    ConnectedAccountStatus(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static ConnectedAccountStatus fromString(String value) {
        for (ConnectedAccountStatus s : values()) {
            if (s.label.equalsIgnoreCase(value) || s.name().equalsIgnoreCase(value)) {
                return s;
            }
        }
        throw new IllegalArgumentException("Unknown connected account status: " + value);
    }
}
