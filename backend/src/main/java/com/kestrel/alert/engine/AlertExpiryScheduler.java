package com.kestrel.alert.engine;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Instant;

/**
 * Periodically expires ACTIVE alerts past {@code expiresAt} using an atomic database UPDATE
 * (safe across multiple instances) and reloads the in-memory {@link AlertIndex} as a safety net.
 */
@Slf4j
@Component
public class AlertExpiryScheduler {

    private final AlertClaimService alertClaimService;
    private final AlertIndex alertIndex;
    private final AlertEvaluationService alertEvaluationService;
    private final Counter alertsExpiredCounter;

    public AlertExpiryScheduler(
            AlertClaimService alertClaimService,
            AlertIndex alertIndex,
            AlertEvaluationService alertEvaluationService,
            MeterRegistry meterRegistry) {
        this.alertClaimService = alertClaimService;
        this.alertIndex = alertIndex;
        this.alertEvaluationService = alertEvaluationService;
        this.alertsExpiredCounter = Counter.builder("kestrel.alerts.expired")
                .description("Number of active alerts transitioned to EXPIRED by the expiry scheduler")
                .register(meterRegistry);
    }

    @Scheduled(fixedDelayString = "${kestrel.alerts.expiration-check-interval-ms:60000}")
    public void expireDueAlerts() {
        Instant now = Instant.now();
        int expired = alertClaimService.expireDueAlerts(now);
        alertIndex.pruneExpired(now);
        if (expired > 0) {
            alertsExpiredCounter.increment(expired);
            log.debug("Expired {} alerts past expiresAt", expired);
        }
    }

    @Scheduled(fixedDelayString = "${kestrel.alerts.index-reload-interval-ms:60000}")
    public void reloadAlertIndexSafetyNet() {
        alertEvaluationService.reloadIndex();
    }
}
