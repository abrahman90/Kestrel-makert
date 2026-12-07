package com.kestrel.alert.engine;

import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertEntity;
import com.kestrel.alert.domain.AlertRepeatMode;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Immutable in-memory snapshot of an ACTIVE alert indexed by symbol for lock-free evaluation.
 */
public record AlertSnapshot(
        UUID id,
        UUID userId,
        Long symbolId,
        String symbol,
        AlertCondition condition,
        BigDecimal targetPrice,
        String note,
        List<String> notificationMethods,
        AlertRepeatMode repeatMode,
        Instant expiresAt,
        Instant triggeredAt,
        long version,
        long triggerSequence
) {
    public static AlertSnapshot fromEntity(AlertEntity entity, String symbol) {
        return new AlertSnapshot(
                entity.getId(),
                entity.getUserId(),
                entity.getSymbolId(),
                symbol,
                entity.getCondition(),
                entity.getTargetPrice(),
                entity.getNote(),
                entity.getNotificationMethods() == null ? List.of() : List.copyOf(entity.getNotificationMethods()),
                entity.getRepeatMode(),
                entity.getExpiresAt(),
                entity.getTriggeredAt(),
                entity.getVersion() == null ? 0L : entity.getVersion(),
                entity.getTriggerSequence()
        );
    }

    public AlertSnapshot withEveryTriggered(Instant newTriggeredAt, long newVersion, long newTriggerSequence) {
        return new AlertSnapshot(
                id,
                userId,
                symbolId,
                symbol,
                condition,
                targetPrice,
                note,
                notificationMethods,
                repeatMode,
                expiresAt,
                newTriggeredAt,
                newVersion,
                newTriggerSequence
        );
    }
}
