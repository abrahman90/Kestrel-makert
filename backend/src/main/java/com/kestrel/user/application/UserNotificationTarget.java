package com.kestrel.user.application;

import java.util.UUID;

/**
 * Cross-module read-only projection of a user's notification delivery preferences and
 * webhook configuration. Never logs webhook URLs or signing secrets.
 */
public record UserNotificationTarget(
        UUID userId,
        String email,
        boolean enabled,
        boolean notifyInApp,
        boolean notifyEmail,
        String webhookUrl,
        String webhookSecret,
        String timezone
) {
    public UserNotificationTarget(
            UUID userId,
            String email,
            boolean enabled,
            boolean notifyInApp,
            boolean notifyEmail,
            String webhookUrl,
            String webhookSecret
    ) {
        this(userId, email, enabled, notifyInApp, notifyEmail, webhookUrl, webhookSecret, "UTC");
    }

    @Override
    public String toString() {
        return "UserNotificationTarget[userId=" + userId
                + ", enabled=" + enabled
                + ", notifyInApp=" + notifyInApp
                + ", notifyEmail=" + notifyEmail
                + ", timezone=" + timezone
                + ", webhookConfigured=" + (webhookUrl != null && !webhookUrl.isBlank()) + "]";
    }
}
