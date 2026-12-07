package com.kestrel.notification.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum NotificationChannel {
    IN_APP("In-App"),
    EMAIL("Email"),
    WEBHOOK("Webhook"),
    PUSH("Push");

    private final String label;

    NotificationChannel(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static NotificationChannel fromString(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("NotificationChannel must not be blank");
        }
        String trimmed = value.trim();
        for (NotificationChannel ch : values()) {
            if (ch.label.equalsIgnoreCase(trimmed) || ch.name().equalsIgnoreCase(trimmed)) {
                return ch;
            }
        }
        throw new IllegalArgumentException("Unknown notification channel: " + value);
    }
}
