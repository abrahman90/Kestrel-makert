package com.kestrel.alert.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.alert.application.AlertView;
import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertNotificationMethod;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Matches frontend {@code PriceAlert} in {@code src/types/market.ts} exact JSON field names
 * and enum labels, plus optional {@code repeatMode} and {@code version} for optimistic locking.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AlertResponse(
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
    public static AlertResponse from(AlertView view) {
        return new AlertResponse(
                view.id(),
                view.symbol(),
                view.condition(),
                view.targetPrice(),
                view.currentPriceAtCreate(),
                view.notificationMethod(),
                view.status(),
                view.repeatMode(),
                view.createdAt(),
                view.triggeredAt(),
                view.expiresAt(),
                view.note(),
                view.version()
        );
    }
}
