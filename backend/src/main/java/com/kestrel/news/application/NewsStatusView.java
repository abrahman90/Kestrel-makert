package com.kestrel.news.application;

import java.time.Instant;

/**
 * Operational status of the news provider, safe for cross-module exposure (uses String state
 * so callers such as {@code admin} never depend on {@code news.domain}).
 */
public record NewsStatusView(
        String provider,
        String state,
        Instant lastSyncAt,
        long itemCount,
        String attribution,
        String disclaimer
) {
}
