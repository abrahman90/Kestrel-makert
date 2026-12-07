package com.kestrel.alert.engine;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.alert.domain.AlertEntity;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertStatus;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.marketdata.application.LatestTickSnapshot;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Evaluates normalized market ticks against the in-memory {@link AlertIndex} with zero DB
 * queries on non-matching ticks. When an alert matches, atomically claims the trigger in
 * PostgreSQL via {@link AlertClaimService} and publishes {@link AlertTriggeredEvent} to
 * {@code alerts.triggered} (keyed by {@code userId}) only if this instance wins the claim.
 */
@Slf4j
@Service
public class AlertEvaluationService {

    private final AlertIndex alertIndex;
    private final AlertClaimService alertClaimService;
    private final MarketDataQueryService marketDataQueryService;
    private final ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;
    private final Clock clock;

    private final Counter alertsEvaluatedCounter;
    private final Counter alertsTriggeredCounter;
    private final Counter claimConflictsCounter;
    private final Counter staleTicksIgnoredCounter;

    @Autowired
    public AlertEvaluationService(
            AlertIndex alertIndex,
            AlertClaimService alertClaimService,
            MarketDataQueryService marketDataQueryService,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this(alertIndex, alertClaimService, marketDataQueryService,
                kafkaTemplateProvider, objectMapper, properties, meterRegistry, Clock.systemUTC());
    }

    public AlertEvaluationService(
            AlertIndex alertIndex,
            AlertClaimService alertClaimService,
            MarketDataQueryService marketDataQueryService,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            Clock clock) {
        this.alertIndex = alertIndex;
        this.alertClaimService = alertClaimService;
        this.marketDataQueryService = marketDataQueryService;
        this.kafkaTemplateProvider = kafkaTemplateProvider;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.clock = clock;

        this.alertsEvaluatedCounter = Counter.builder("kestrel.alerts.evaluated")
                .description("Total alert condition evaluations performed across incoming ticks")
                .register(meterRegistry);
        this.alertsTriggeredCounter = Counter.builder("kestrel.alerts.triggered")
                .description("Total alert triggers successfully claimed and published")
                .register(meterRegistry);
        this.claimConflictsCounter = Counter.builder("kestrel.alerts.claim.conflicts")
                .description("Alert trigger claims lost due to concurrent instances or retries")
                .register(meterRegistry);
        this.staleTicksIgnoredCounter = Counter.builder("kestrel.alerts.ticks.stale_ignored")
                .description("Incoming ticks ignored by alert evaluator because they exceed maxTickAgeSeconds")
                .register(meterRegistry);
        Gauge.builder("kestrel.alerts.active.indexed", alertIndex, AlertIndex::totalActiveCount)
                .description("Number of ACTIVE alerts currently loaded in the in-memory evaluation index")
                .register(meterRegistry);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void loadActiveAlertsOnStartup() {
        reloadIndex();
    }

    public void reloadIndex() {
        List<AlertEntity> activeEntities = alertClaimService.findAllActiveEntities();
        if (activeEntities.isEmpty()) {
            alertIndex.replaceAll(List.of());
            return;
        }
        List<Long> symbolIds = activeEntities.stream().map(AlertEntity::getSymbolId).distinct().toList();
        Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(symbolIds);

        List<AlertSnapshot> snapshots = new ArrayList<>(activeEntities.size());
        for (AlertEntity entity : activeEntities) {
            SymbolRef ref = symbolRefs.get(entity.getSymbolId());
            if (ref != null) {
                snapshots.add(AlertSnapshot.fromEntity(entity, ref.symbol()));
            }
        }
        alertIndex.replaceAll(snapshots);
        log.debug("Loaded {} active alerts into in-memory AlertIndex", snapshots.size());
    }

    /**
     * Evaluates a single normalized tick. Returns the list of triggered events published by
     * this instance (useful for testing and diagnostics).
     */
    public List<AlertTriggeredEvent> evaluateTick(NormalizedTickEvent tick) {
        if (tick == null || tick.symbol() == null || tick.symbol().isBlank()
                || tick.price() == null || tick.price().compareTo(BigDecimal.ZERO) <= 0) {
            return List.of();
        }

        // Ignore ticks older than maxTickAgeSeconds (default 60s) so replays/backlogs never fire stale alerts
        long maxTickAgeSeconds = properties.getAlerts().getMaxTickAgeSeconds();
        if (maxTickAgeSeconds > 0 && tick.timestamp() != null) {
            long ageSeconds = java.time.Duration.between(tick.timestamp(), clock.instant()).getSeconds();
            if (ageSeconds > maxTickAgeSeconds) {
                staleTicksIgnoredCounter.increment();
                log.debug("Ignoring stale tick for alert evaluation: symbol={} ageSeconds={} maxTickAgeSeconds={}",
                        tick.symbol(), ageSeconds, maxTickAgeSeconds);
                return List.of();
            }
        }

        String symbol = tick.symbol();
        BigDecimal currentPrice = tick.price();

        // First tick after startup uses last Redis quote if available; subsequent ticks use memory only.
        BigDecimal previousPrice = alertIndex.getPreviousPrice(symbol);
        if (previousPrice == null) {
            Optional<LatestTickSnapshot> redisQuote = marketDataQueryService.getLatestTickSnapshot(symbol);
            if (redisQuote.isPresent() && redisQuote.get().price() != null
                    && redisQuote.get().price().compareTo(BigDecimal.ZERO) > 0) {
                previousPrice = alertIndex.seedPreviousPriceIfAbsent(symbol, redisQuote.get().price());
            }
        }

        // Update previous price immediately so future ticks see this price even if 0 alerts exist now
        alertIndex.updateLastPrice(symbol, currentPrice);

        List<AlertSnapshot> candidates = alertIndex.getActiveForSymbol(symbol);
        if (candidates.isEmpty()) {
            return List.of();
        }

        Instant now = tick.timestamp() != null ? tick.timestamp() : clock.instant();
        long cooldownSeconds = Math.max(0L, properties.getAlerts().getEveryCooldownSeconds());
        List<AlertTriggeredEvent> publishedEvents = new ArrayList<>();

        for (AlertSnapshot snapshot : candidates) {
            alertsEvaluatedCounter.increment();

            // Skip and evict alerts past their expiry timestamp
            if (snapshot.expiresAt() != null && !snapshot.expiresAt().isAfter(now)) {
                alertIndex.remove(snapshot.id());
                continue;
            }

            // Fast-path cooldown check in memory for EVERY repeat mode (no DB query during cooldown)
            if (snapshot.repeatMode() == AlertRepeatMode.EVERY
                    && snapshot.triggeredAt() != null
                    && snapshot.triggeredAt().plusSeconds(cooldownSeconds).isAfter(now)) {
                continue;
            }

            if (!AlertConditionEvaluator.matches(snapshot.condition(), previousPrice, currentPrice, snapshot.targetPrice())) {
                continue;
            }

            boolean wonClaim = alertClaimService.claimTrigger(snapshot, now, cooldownSeconds);
            if (!wonClaim) {
                claimConflictsCounter.increment();
                syncAfterClaimConflict(snapshot);
                continue;
            }

            alertsTriggeredCounter.increment();
            long newSequence = snapshot.triggerSequence() + 1;
            long newVersion = snapshot.version() + 1;

            if (snapshot.repeatMode() == AlertRepeatMode.ONCE) {
                alertIndex.remove(snapshot.id());
            } else {
                alertIndex.put(snapshot.withEveryTriggered(now, newVersion, newSequence));
            }

            String triggerEventId = snapshot.id() + ":" + newSequence;
            AlertTriggeredEvent event = new AlertTriggeredEvent(
                    triggerEventId,
                    snapshot.id(),
                    snapshot.userId(),
                    snapshot.symbol(),
                    snapshot.condition().getLabel(),
                    snapshot.targetPrice(),
                    currentPrice,
                    snapshot.note(),
                    snapshot.notificationMethods(),
                    now,
                    newSequence
            );
            publishTriggeredEvent(event);
            publishedEvents.add(event);
        }

        return publishedEvents;
    }

    private void syncAfterClaimConflict(AlertSnapshot stale) {
        alertClaimService.findById(stale.id()).ifPresentOrElse(latest -> {
            if (latest.getStatus() == AlertStatus.ACTIVE) {
                alertIndex.put(AlertSnapshot.fromEntity(latest, stale.symbol()));
            } else {
                alertIndex.remove(stale.id());
            }
        }, () -> alertIndex.remove(stale.id()));
    }

    private void publishTriggeredEvent(AlertTriggeredEvent event) {
        KafkaTemplate<String, String> kafkaTemplate = kafkaTemplateProvider.getIfAvailable();
        if (kafkaTemplate == null) {
            log.debug("KafkaTemplate unavailable; skipped publishing AlertTriggeredEvent {}", event.triggerEventId());
            return;
        }
        try {
            String topic = properties.getMarketdata().getKafka().getTopics().getAlertsTriggered();
            String json = objectMapper.writeValueAsString(event);
            kafkaTemplate.send(topic, event.userId().toString(), json)
                    .whenComplete((result, ex) -> {
                        if (ex != null) {
                            log.error("Failed to publish AlertTriggeredEvent {}: {}",
                                    event.triggerEventId(), ex.getMessage());
                        }
                    });
        } catch (Exception ex) {
            log.error("Failed to serialize AlertTriggeredEvent {}: {}", event.triggerEventId(), ex.getMessage());
        }
    }
}
