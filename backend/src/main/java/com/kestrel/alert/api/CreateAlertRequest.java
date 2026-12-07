package com.kestrel.alert.api;

import com.kestrel.alert.application.AlertService;
import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertNotificationMethod;
import com.kestrel.alert.domain.AlertRepeatMode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * Create alert payload. Any {@code currentPriceAtCreate} sent by the client is intentionally
 * ignored; the server always captures the current price from Redis/market data.
 */
public record CreateAlertRequest(
        @NotBlank(message = "symbol is required")
        String symbol,

        @NotNull(message = "condition is required")
        AlertCondition condition,

        @NotNull(message = "targetPrice is required")
        @Positive(message = "targetPrice must be positive")
        BigDecimal targetPrice,

        BigDecimal currentPriceAtCreate,

        @NotEmpty(message = "At least one notificationMethod is required")
        List<AlertNotificationMethod> notificationMethod,

        AlertRepeatMode repeatMode,

        @NotNull(message = "expiresAt is required")
        Instant expiresAt,

        String note
) {
    public AlertService.CreateAlertCommand toCommand() {
        return new AlertService.CreateAlertCommand(
                symbol,
                condition,
                targetPrice,
                notificationMethod,
                repeatMode,
                expiresAt,
                note
        );
    }
}
