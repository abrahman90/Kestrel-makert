package com.kestrel.alert.api;

import com.kestrel.alert.application.AlertService;
import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertNotificationMethod;
import com.kestrel.alert.domain.AlertRepeatMode;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public record UpdateAlertRequest(
        AlertCondition condition,
        BigDecimal targetPrice,
        List<AlertNotificationMethod> notificationMethod,
        AlertRepeatMode repeatMode,
        Instant expiresAt,
        String note,
        Long version
) {
    public AlertService.UpdateAlertCommand toCommand(Long resolvedVersion) {
        return new AlertService.UpdateAlertCommand(
                condition,
                targetPrice,
                notificationMethod,
                repeatMode,
                expiresAt,
                note,
                resolvedVersion
        );
    }
}
