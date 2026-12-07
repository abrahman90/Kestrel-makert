package com.kestrel.calendar.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum EventSurprise {
    POSITIVE("positive"),
    NEGATIVE("negative"),
    INLINE("inline");

    private final String label;

    EventSurprise(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static EventSurprise fromString(String value) {
        for (EventSurprise s : values()) {
            if (s.label.equalsIgnoreCase(value) || s.name().equalsIgnoreCase(value)) {
                return s;
            }
        }
        throw new IllegalArgumentException("Unknown event surprise: " + value);
    }
}
