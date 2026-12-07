package com.kestrel.notification.domain;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * Outbound email dispatch message published onto Kafka topic {@code notifications.out}
 * by {@code AlertNotificationProcessor} after persisting an idempotent {@code PENDING}
 * notification record. Consumed by {@code NotificationOutboxKafkaConsumer}, where
 * bounded SMTP retries/backoff execute without blocking {@code alerts.triggered}.
 */
public record NotificationOutboxEvent(
        UUID notificationId,
        String triggerEventId,
        UUID userId,
        UUID alertId,
        String recipientEmail,
        String symbol,
        String condition,
        BigDecimal targetPrice,
        BigDecimal triggeredPrice,
        Instant triggeredAt,
        String userTimezone,
        String note,
        String plainMessage
) {
}
