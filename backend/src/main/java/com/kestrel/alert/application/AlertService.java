package com.kestrel.alert.application;

import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertEntity;
import com.kestrel.alert.domain.AlertNotificationMethod;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertRepository;
import com.kestrel.alert.domain.AlertStatus;
import com.kestrel.alert.engine.AlertIndex;
import com.kestrel.alert.engine.AlertSnapshot;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AlertService {

    private final AlertRepository alertRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final AlertIndex alertIndex;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;

    public record CreateAlertCommand(
            String symbol,
            AlertCondition condition,
            BigDecimal targetPrice,
            List<AlertNotificationMethod> notificationMethod,
            AlertRepeatMode repeatMode,
            Instant expiresAt,
            String note
    ) {
    }

    public record UpdateAlertCommand(
            AlertCondition condition,
            BigDecimal targetPrice,
            List<AlertNotificationMethod> notificationMethod,
            AlertRepeatMode repeatMode,
            Instant expiresAt,
            String note,
            Long expectedVersion
    ) {
    }

    @Transactional(readOnly = true)
    public List<AlertView> list(String rawStatus) {
        UUID userId = currentUser.id();
        List<AlertEntity> entities;
        if (rawStatus != null && !rawStatus.isBlank()) {
            AlertStatus status;
            try {
                status = AlertStatus.fromString(rawStatus);
            } catch (IllegalArgumentException ex) {
                throw KestrelException.badRequest("INVALID_ALERT_STATUS", ex.getMessage());
            }
            entities = alertRepository.findByUserIdAndStatusOrderByCreatedAtDesc(userId, status);
        } else {
            entities = alertRepository.findByUserIdOrderByCreatedAtDesc(userId);
        }

        if (entities.isEmpty()) {
            return List.of();
        }
        List<Long> symbolIds = entities.stream().map(AlertEntity::getSymbolId).distinct().toList();
        Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(symbolIds);

        List<AlertView> views = new ArrayList<>(entities.size());
        for (AlertEntity entity : entities) {
            SymbolRef ref = symbolRefs.get(entity.getSymbolId());
            String code = ref != null ? ref.symbol() : String.valueOf(entity.getSymbolId());
            views.add(toView(entity, code));
        }
        return views;
    }

    @Transactional
    public AlertView create(CreateAlertCommand cmd) {
        UUID userId = currentUser.id();
        SymbolRef sym = requireActiveSymbol(cmd.symbol());

        enforceActiveLimits(userId, sym);

        BigDecimal currentPrice = marketDataQueryService.getCurrentPrice(sym.symbol());
        validateTargetPrice(cmd.targetPrice(), currentPrice, sym.symbol());
        validateExpiresAt(cmd.expiresAt());

        List<String> methodNames = normalizeMethods(cmd.notificationMethod());
        String sanitizedNote = sanitizeNote(cmd.note());
        AlertRepeatMode repeatMode = cmd.repeatMode() == null ? AlertRepeatMode.ONCE : cmd.repeatMode();

        AlertEntity entity = AlertEntity.builder()
                .userId(userId)
                .symbolId(sym.id())
                .condition(cmd.condition())
                .targetPrice(cmd.targetPrice())
                .priceAtCreation(currentPrice)
                .note(sanitizedNote)
                .notificationMethods(methodNames)
                .status(AlertStatus.ACTIVE)
                .repeatMode(repeatMode)
                .expiresAt(cmd.expiresAt())
                .build();

        AlertEntity saved = alertRepository.saveAndFlush(entity);
        alertIndex.put(AlertSnapshot.fromEntity(saved, sym.symbol()));
        return toView(saved, sym.symbol());
    }

    @Transactional
    public AlertView update(UUID alertId, UpdateAlertCommand cmd) {
        UUID userId = currentUser.id();
        AlertEntity entity = requireOwnedAlert(alertId, userId);

        if (cmd.expectedVersion() != null && !cmd.expectedVersion().equals(entity.getVersion())) {
            throw KestrelException.conflict(
                    "OPTIMISTIC_LOCK_CONFLICT",
                    "Alert version mismatch (expected " + cmd.expectedVersion()
                            + ", current " + entity.getVersion() + "); reload and retry");
        }
        if (entity.getStatus() != AlertStatus.ACTIVE) {
            throw KestrelException.badRequest(
                    "ALERT_NOT_ACTIVE", "Only active alerts can be edited; reactivate first if needed");
        }

        SymbolRef sym = resolveSymbolRef(entity.getSymbolId());

        if (cmd.condition() != null) {
            entity.setCondition(cmd.condition());
        }
        if (cmd.targetPrice() != null) {
            BigDecimal currentPrice = marketDataQueryService.getCurrentPrice(sym.symbol());
            validateTargetPrice(cmd.targetPrice(), currentPrice, sym.symbol());
            entity.setTargetPrice(cmd.targetPrice());
        }
        if (cmd.notificationMethod() != null) {
            entity.setNotificationMethods(normalizeMethods(cmd.notificationMethod()));
        }
        if (cmd.repeatMode() != null) {
            entity.setRepeatMode(cmd.repeatMode());
        }
        if (cmd.expiresAt() != null) {
            validateExpiresAt(cmd.expiresAt());
            entity.setExpiresAt(cmd.expiresAt());
        }
        if (cmd.note() != null) {
            entity.setNote(sanitizeNote(cmd.note()));
        }

        AlertEntity saved = alertRepository.saveAndFlush(entity);
        alertIndex.put(AlertSnapshot.fromEntity(saved, sym.symbol()));
        return toView(saved, sym.symbol());
    }

    @Transactional
    public void delete(UUID alertId) {
        UUID userId = currentUser.id();
        AlertEntity entity = requireOwnedAlert(alertId, userId);
        alertRepository.delete(entity);
        alertRepository.flush();
        alertIndex.remove(alertId);
    }

    @Transactional
    public AlertView cancel(UUID alertId) {
        UUID userId = currentUser.id();
        AlertEntity entity = requireOwnedAlert(alertId, userId);
        if (entity.getStatus() != AlertStatus.ACTIVE) {
            throw KestrelException.badRequest("ALERT_NOT_ACTIVE", "Only active alerts can be cancelled");
        }
        entity.setStatus(AlertStatus.CANCELLED);
        AlertEntity saved = alertRepository.saveAndFlush(entity);
        alertIndex.remove(alertId);

        SymbolRef sym = resolveSymbolRef(saved.getSymbolId());
        return toView(saved, sym.symbol());
    }

    @Transactional
    public AlertView reactivate(UUID alertId, Instant newExpiresAt) {
        UUID userId = currentUser.id();
        AlertEntity entity = requireOwnedAlert(alertId, userId);
        if (entity.getStatus() != AlertStatus.TRIGGERED && entity.getStatus() != AlertStatus.EXPIRED) {
            throw KestrelException.badRequest(
                    "ALERT_CANNOT_REACTIVATE",
                    "Only Triggered or Expired alerts can be reactivated (current status: "
                            + entity.getStatus().getLabel() + ")");
        }

        validateExpiresAt(newExpiresAt);
        SymbolRef sym = resolveSymbolRef(entity.getSymbolId());
        if (!sym.active()) {
            throw KestrelException.badRequest("INACTIVE_SYMBOL", "Symbol is inactive: " + sym.symbol());
        }

        enforceActiveLimits(userId, sym);
        BigDecimal currentPrice = marketDataQueryService.getCurrentPrice(sym.symbol());
        validateTargetPrice(entity.getTargetPrice(), currentPrice, sym.symbol());

        entity.setStatus(AlertStatus.ACTIVE);
        entity.setExpiresAt(newExpiresAt);
        entity.setTriggeredAt(null);

        AlertEntity saved = alertRepository.saveAndFlush(entity);
        alertIndex.put(AlertSnapshot.fromEntity(saved, sym.symbol()));
        return toView(saved, sym.symbol());
    }

    @Transactional
    public int expireActiveAlertsForSymbol(Long symbolId, String symbolCode, String reason) {
        String reasonTag = "[Expired: " + reason + "]";
        List<AlertEntity> active = alertRepository.findBySymbolIdAndStatus(symbolId, AlertStatus.ACTIVE);
        int updated = alertRepository.expireActiveAlertsForSymbol(symbolId, reasonTag);
        for (AlertEntity alert : active) {
            alertIndex.remove(alert.getId());
        }
        return updated;
    }

    @Transactional(readOnly = true)
    public long countActiveAlerts() {
        return alertRepository.countByStatus(AlertStatus.ACTIVE);
    }

    /**
     * Returns 404 (not 403) when an alert does not exist or belongs to another user,
     * preventing ID probing.
     */
    private AlertEntity requireOwnedAlert(UUID alertId, UUID userId) {
        return alertRepository.findByIdAndUserId(alertId, userId)
                .orElseThrow(() -> KestrelException.notFound("ALERT_NOT_FOUND", "Alert not found"));
    }

    private SymbolRef requireActiveSymbol(String rawSymbol) {
        SymbolRef sym = marketDataQueryService.requireSymbol(rawSymbol);
        if (!sym.active()) {
            throw KestrelException.badRequest("INACTIVE_SYMBOL", "Symbol is inactive: " + sym.symbol());
        }
        return sym;
    }

    private SymbolRef resolveSymbolRef(Long symbolId) {
        Map<Long, SymbolRef> map = marketDataQueryService.findSymbolsByIds(List.of(symbolId));
        SymbolRef ref = map.get(symbolId);
        if (ref == null) {
            throw KestrelException.notFound("SYMBOL_NOT_FOUND", "Symbol not found");
        }
        return ref;
    }

    private void enforceActiveLimits(UUID userId, SymbolRef sym) {
        int maxPerUser = Math.max(1, properties.getAlerts().getMaxActivePerUser());
        long userActive = alertRepository.countByUserIdAndStatus(userId, AlertStatus.ACTIVE);
        if (userActive >= maxPerUser) {
            throw KestrelException.badRequest(
                    "ALERT_LIMIT_EXCEEDED",
                    "Maximum of " + maxPerUser + " active alerts per user reached");
        }

        int maxPerSymbol = Math.max(1, properties.getAlerts().getMaxActivePerSymbol());
        long symbolActive = alertRepository.countByUserIdAndSymbolIdAndStatus(userId, sym.id(), AlertStatus.ACTIVE);
        if (symbolActive >= maxPerSymbol) {
            throw KestrelException.badRequest(
                    "SYMBOL_ALERT_LIMIT_EXCEEDED",
                    "Maximum of " + maxPerSymbol + " active alerts reached for " + sym.symbol());
        }
    }

    private void validateTargetPrice(BigDecimal targetPrice, BigDecimal currentPrice, String symbol) {
        if (targetPrice == null || targetPrice.compareTo(BigDecimal.ZERO) <= 0) {
            throw KestrelException.badRequest("INVALID_TARGET_PRICE", "targetPrice must be greater than 0");
        }
        double maxRatio = Math.max(1.0, properties.getAlerts().getMaxTargetPriceRatio());
        if (currentPrice != null && currentPrice.compareTo(BigDecimal.ZERO) > 0) {
            BigDecimal ratioBd = BigDecimal.valueOf(maxRatio);
            BigDecimal maxAllowed = currentPrice.multiply(ratioBd);
            BigDecimal minAllowed = currentPrice.divide(ratioBd, 12, RoundingMode.HALF_UP);
            if (targetPrice.compareTo(maxAllowed) > 0 || targetPrice.compareTo(minAllowed) < 0) {
                throw KestrelException.badRequest(
                        "TARGET_PRICE_OUT_OF_RANGE",
                        "targetPrice for " + symbol + " must be within " + maxRatio
                                + "x of current market price (" + currentPrice.toPlainString() + ")");
            }
        }
    }

    private void validateExpiresAt(Instant expiresAt) {
        if (expiresAt == null) {
            throw KestrelException.badRequest("INVALID_EXPIRES_AT", "expiresAt is required");
        }
        Instant now = Instant.now();
        if (!expiresAt.isAfter(now)) {
            throw KestrelException.badRequest("INVALID_EXPIRES_AT", "expiresAt must be in the future");
        }
        int maxDays = Math.max(1, properties.getAlerts().getMaxExpiryDays());
        Instant maxAllowed = now.plus(maxDays, ChronoUnit.DAYS);
        if (expiresAt.isAfter(maxAllowed)) {
            throw KestrelException.badRequest(
                    "INVALID_EXPIRES_AT", "expiresAt cannot be more than " + maxDays + " days in the future");
        }
    }

    private List<String> normalizeMethods(List<AlertNotificationMethod> methods) {
        if (methods == null || methods.isEmpty()) {
            throw KestrelException.badRequest(
                    "INVALID_NOTIFICATION_METHOD", "At least one notificationMethod is required");
        }
        Set<String> deduped = new LinkedHashSet<>();
        for (AlertNotificationMethod method : methods) {
            if (method == null) {
                throw KestrelException.badRequest(
                        "INVALID_NOTIFICATION_METHOD", "notificationMethod entries must not be null");
            }
            deduped.add(method.name());
        }
        return new ArrayList<>(deduped);
    }

    private String sanitizeNote(String rawNote) {
        if (rawNote == null) {
            return null;
        }
        String cleaned = rawNote.replaceAll("[\\p{Cntrl}]", "").trim();
        if (cleaned.isEmpty()) {
            return null;
        }
        int maxLen = Math.max(1, properties.getAlerts().getMaxNoteLength());
        if (cleaned.length() > maxLen) {
            throw KestrelException.badRequest(
                    "NOTE_TOO_LONG", "Alert note exceeds maximum length of " + maxLen + " characters");
        }
        return cleaned;
    }

    private AlertView toView(AlertEntity entity, String symbol) {
        List<AlertNotificationMethod> methods = entity.getNotificationMethods() == null
                ? List.of()
                : entity.getNotificationMethods().stream()
                .map(AlertNotificationMethod::fromString)
                .toList();

        return new AlertView(
                entity.getId(),
                symbol,
                entity.getCondition(),
                entity.getTargetPrice(),
                entity.getPriceAtCreation(),
                methods,
                entity.getStatus(),
                entity.getRepeatMode(),
                entity.getCreatedAt(),
                entity.getTriggeredAt(),
                entity.getExpiresAt(),
                entity.getNote(),
                entity.getVersion()
        );
    }
}
