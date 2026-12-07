package com.kestrel.alert.engine;

import com.kestrel.alert.domain.AlertEntity;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertRepository;
import com.kestrel.alert.domain.AlertStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Encapsulates short, atomic database transactions for alert trigger claims and
 * scheduled expirations so the hot tick-evaluation path never holds open a DB
 * transaction unless an alert actually matches.
 */
@Service
@RequiredArgsConstructor
public class AlertClaimService {

    private final AlertRepository alertRepository;

    @Transactional
    public boolean claimTrigger(AlertSnapshot snapshot, Instant triggeredAt, long everyCooldownSeconds) {
        int updated;
        if (snapshot.repeatMode() == AlertRepeatMode.EVERY) {
            Instant cooldownCutoff = triggeredAt.minusSeconds(Math.max(0L, everyCooldownSeconds));
            updated = alertRepository.claimEveryTrigger(
                    snapshot.id(), snapshot.version(), triggeredAt, cooldownCutoff);
        } else {
            updated = alertRepository.claimOnceTrigger(
                    snapshot.id(), snapshot.version(), triggeredAt);
        }
        return updated == 1;
    }

    @Transactional
    public int expireDueAlerts(Instant now) {
        return alertRepository.expireActiveAlertsPast(now);
    }

    @Transactional(readOnly = true)
    public List<AlertEntity> findAllActiveEntities() {
        return alertRepository.findByStatus(AlertStatus.ACTIVE);
    }

    @Transactional(readOnly = true)
    public Optional<AlertEntity> findById(UUID id) {
        return alertRepository.findById(id);
    }
}
