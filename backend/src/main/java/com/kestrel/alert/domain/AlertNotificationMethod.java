package com.kestrel.alert.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Alert notification channels matching frontend {@code PriceAlert.notificationMethod}
 * ({@code 'In-App' | 'Email' | 'Webhook'}), stored as uppercase enum names in PostgreSQL.
 */
public enum AlertNotificationMethod {
    IN_APP("In-App"),
    EMAIL("Email"),
    WEBHOOK("Webhook");

    private final String label;

    AlertNotificationMethod(String label) {
        this.label = label;
    }

    @JsonValue
    public String getLabel() {
        return label;
    }

    @JsonCreator
    public static AlertNotificationMethod fromString(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Notification method must not be blank");
        }
        String trimmed = value.trim();
        for (AlertNotificationMethod method : values()) {
            if (method.label.equalsIgnoreCase(trimmed) || method.name().equalsIgnoreCase(trimmed)) {
                return method;
            }
        }
        throw new IllegalArgumentException("Unsupported alert notification method: " + value);
    }
}
