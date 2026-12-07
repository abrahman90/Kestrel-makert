package com.kestrel.notification.api;

import com.kestrel.notification.application.NotificationView;
import com.kestrel.notification.domain.NotificationChannel;
import com.kestrel.notification.domain.NotificationDeliveryStatus;

import java.time.Instant;
import java.util.UUID;

public record NotificationDto(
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
    public static NotificationDto from(NotificationView view) {
        return new NotificationDto(
                view.id(),
                view.alertId(),
                view.channel(),
                view.message(),
                view.deliveryStatus(),
                view.failureReason(),
                view.sentAt(),
                view.readAt(),
                view.read()
        );
    }
}
