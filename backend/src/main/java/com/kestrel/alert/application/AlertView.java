package com.kestrel.alert.application;

import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertNotificationMethod;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record AlertView(
        UUID id,
        String symbol,
        AlertCondition condition,
        BigDecimal targetPrice,
        BigDecimal currentPriceAtCreate,
        List<AlertNotificationMethod> notificationMethod,
        AlertStatus status,
        AlertRepeatMode repeatMode,
        Instant createdAt,
        Instant triggeredAt,
        Instant expiresAt,
        String note,
        Long version
) {
}
