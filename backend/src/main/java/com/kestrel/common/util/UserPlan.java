package com.kestrel.common.util;

import java.util.Locale;

/**
 * Subscription plan tier governing history depth and future plan entitlements.
 * Payments/billing are intentionally not implemented yet; all users default to {@link #FREE}.
 */
public enum UserPlan {
    FREE,
    PRO;

    public static UserPlan fromCode(String raw) {
        if (raw == null || raw.isBlank()) {
            return FREE;
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        for (UserPlan plan : values()) {
            if (plan.name().equals(normalized)) {
                return plan;
            }
        }
        return FREE;
    }
}
