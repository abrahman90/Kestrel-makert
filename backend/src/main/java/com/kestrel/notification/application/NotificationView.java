package com.kestrel.notification.application;

import com.kestrel.notification.domain.NotificationChannel;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationEntity;

import java.time.Instant;
import java.util.UUID;

public record NotificationView(
        UUID id,
        UUID alertId,
        NotificationChannel channel,
        String message,
        NotificationDeliveryStatus deliveryStatus,
        String failureReason,
        Instant sentAt,
        Instant readAt,
        boolean read
) {
    public NotificationView(
            UUID id,
            UUID alertId,
            NotificationChannel channel,
            String message,
            Instant sentAt,
            Instant readAt,
            boolean read
    ) {
        this(id, alertId, channel, message, NotificationDeliveryStatus.SENT, null, sentAt, readAt, read);
    }

    public static NotificationView from(NotificationEntity e) {
        return new NotificationView(
                e.getId(),
                e.getAlertId(),
                e.getChannel(),
                e.getMessage(),
                e.getDeliveryStatus(),
                e.getFailureReason(),
                e.getSentAt(),
                e.getReadAt(),
                e.getReadAt() != null
        );
    }
}
