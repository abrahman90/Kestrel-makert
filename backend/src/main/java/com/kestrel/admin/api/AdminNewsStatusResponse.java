package com.kestrel.admin.api;

import com.kestrel.news.application.AdminNewsStatusView;

import java.time.Instant;
import java.util.Map;

public record AdminNewsStatusResponse(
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
        LastSyncOutcome lastSyncOutcome,
        Map<String, Long> articlesByCategory
) {
    public record LastSyncOutcome(
            int inserted,
            int updated,
            Map<String, Integer> skippedByReason
    ) {
    }

    public static AdminNewsStatusResponse from(AdminNewsStatusView v) {
        return new AdminNewsStatusResponse(
                v.provider(),
                v.state(),
                v.lastSyncAt(),
                v.itemCount(),
                v.attribution(),
                v.disclaimer(),
                v.budgetMinuteRemaining(),
                v.budgetDayRemaining(),
                v.circuitBreakerState(),
                v.lastErrorCategory(),
                new LastSyncOutcome(
                        v.lastSyncInserted(),
                        v.lastSyncUpdated(),
                        v.lastSyncSkippedByReason()
                ),
                v.articlesByCategory()
        );
    }
}
