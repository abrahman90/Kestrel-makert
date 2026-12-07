package com.kestrel.common.events;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Published to {@code alerts.triggered} (keyed by {@code userId}) only by the backend
 * instance that wins the atomic database claim for an alert trigger.
 */
public record AlertTriggeredEvent(
        String triggerEventId,
        UUID alertId,
        UUID userId,
        String symbol,
        String condition,
        BigDecimal targetPrice,
        BigDecimal triggeredPrice,
        String note,
        List<String> notificationMethods,
        Instant triggeredAt,
        long triggerSequence
) {
}
