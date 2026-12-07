package com.kestrel.news.application;

import java.time.Instant;
import java.util.Map;

/**
 * Admin-only operational view of the news provider, exposed through {@link NewsService}
 * so the {@code admin} module never accesses {@code news.domain} or {@code news.provider}.
 */
public record AdminNewsStatusView(
        String provider,
        String state,
        Instant lastSyncAt,
        long itemCount,
        String attribution,
        String disclaimer,
        int budgetMinuteRemaining,
        int budgetDayRemaining,
        String circuitBreakerState,
        String lastErrorCategory,
        int lastSyncInserted,
        int lastSyncUpdated,
        Map<String, Integer> lastSyncSkippedByReason,
        Map<String, Long> articlesByCategory
) {
}
