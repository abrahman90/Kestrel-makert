package com.kestrel.alert;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.engine.AlertClaimService;
import com.kestrel.alert.engine.AlertConditionEvaluator;
import com.kestrel.alert.engine.AlertEvaluationService;
import com.kestrel.alert.engine.AlertIndex;
import com.kestrel.alert.engine.AlertSnapshot;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.marketdata.application.LatestTickSnapshot;
import com.kestrel.marketdata.application.MarketDataQueryService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.kafka.core.KafkaTemplate;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AlertConditionAndEngineTest {

    @Mock
    private AlertClaimService claimService;
    @Mock
    private MarketDataQueryService marketDataQueryService;
    @Mock
    private ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider;

    private AlertIndex alertIndex;
    private KestrelProperties properties;
    private SimpleMeterRegistry meterRegistry;
    private AlertEvaluationService evaluationService;

    @BeforeEach
    void setUp() {
        alertIndex = new AlertIndex();
        properties = new KestrelProperties();
        properties.getAlerts().setEveryCooldownSeconds(300);
        meterRegistry = new SimpleMeterRegistry();
        lenient().when(kafkaTemplateProvider.getIfAvailable()).thenReturn(null);
        evaluationService = new AlertEvaluationService(
                alertIndex,
                claimService,
                marketDataQueryService,
                kafkaTemplateProvider,
                new ObjectMapper().findAndRegisterModules(),
                properties,
                meterRegistry,
                Clock.fixed(Instant.parse("2026-11-28T10:00:00Z"), ZoneOffset.UTC)
        );
    }

    @Test
    void evaluatesAllFiveConditionsIncludingExactBoundaryWhenPriceEqualsTarget() {
        BigDecimal target = new BigDecimal("100.00");

        // Crossing Up: prev < target <= current
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_ABOVE, bd("99.99"), bd("100.00"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_ABOVE, bd("99.99"), bd("101.00"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_ABOVE, bd("100.00"), bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_ABOVE, bd("100.00"), bd("101.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_ABOVE, bd("101.00"), bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_ABOVE, null, bd("100.00"), target)).isFalse();

        // Crossing Down: prev > target >= current
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_BELOW, bd("100.01"), bd("100.00"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_BELOW, bd("100.01"), bd("99.00"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_BELOW, bd("100.00"), bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_BELOW, bd("100.00"), bd("99.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_BELOW, bd("99.00"), bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSES_BELOW, null, bd("100.00"), target)).isFalse();

        // Crossing: either Crossing Up or Crossing Down
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSING, bd("99.50"), bd("100.00"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSING, bd("100.50"), bd("100.00"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSING, bd("100.00"), bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSING, bd("100.00"), bd("100.50"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.CROSSING, bd("100.00"), bd("99.50"), target)).isFalse();

        // Greater Than: strict current > target (price == target is false)
        assertThat(AlertConditionEvaluator.matches(AlertCondition.GREATER_THAN, null, bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.GREATER_THAN, null, bd("100.01"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.GREATER_THAN, null, bd("99.99"), target)).isFalse();

        // Less Than: strict current < target (price == target is false)
        assertThat(AlertConditionEvaluator.matches(AlertCondition.LESS_THAN, null, bd("100.00"), target)).isFalse();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.LESS_THAN, null, bd("99.99"), target)).isTrue();
        assertThat(AlertConditionEvaluator.matches(AlertCondition.LESS_THAN, null, bd("100.01"), target)).isFalse();
    }

    @Test
    void ignoresStaleTicksOlderThanMaxTickAgeSecondsDuringReplaysOrBacklogs() {
        Instant now = Instant.parse("2026-11-28T10:00:00Z");
        properties.getAlerts().setMaxTickAgeSeconds(60);

        AlertSnapshot alert = snapshot(AlertCondition.GREATER_THAN, bd("100.00"), AlertRepeatMode.ONCE, now.plusSeconds(3600));
        alertIndex.put(alert);

        // Stale tick (120s old > 60s maxTickAgeSeconds) must be ignored and never claim or trigger
        NormalizedTickEvent staleTick = new NormalizedTickEvent(
                1L, "BTC/USD", bd("150.00"), bd("149.90"), bd("150.10"), bd("1.0"),
                now.minusSeconds(120), 2, "binance");
        List<AlertTriggeredEvent> staleTriggers = evaluationService.evaluateTick(staleTick);

        assertThat(staleTriggers).isEmpty();
        assertThat(alertIndex.getPreviousPrice("BTC/USD")).isNull();
        assertThat(meterRegistry.find("kestrel.alerts.ticks.stale_ignored").counter().count()).isEqualTo(1.0);
        verify(claimService, never()).claimTrigger(any(), any(), anyLong());
    }

    @Test
    void firstTickAfterStartupUsesLastRedisPriceAndIgnoresInvalidTicks() {
        Instant now = Instant.parse("2026-11-28T10:00:00Z");
        AlertSnapshot alert = snapshot(AlertCondition.CROSSES_ABOVE, bd("100.00"), AlertRepeatMode.ONCE, now.plusSeconds(3600));
        alertIndex.put(alert);

        // Redis holds previous price 99.00 from before restart
        when(marketDataQueryService.getLatestTickSnapshot("BTC/USD"))
                .thenReturn(Optional.of(new LatestTickSnapshot("BTC/USD", bd("99.00"), bd("98.9"), bd("99.1"), now.getEpochSecond())));
        when(claimService.claimTrigger(any(), any(), anyLong())).thenReturn(true);

        // Invalid tick (non-positive price) is ignored
        assertThat(evaluationService.evaluateTick(tick("BTC/USD", bd("0"), now))).isEmpty();
        assertThat(evaluationService.evaluateTick(tick("BTC/USD", bd("-5"), now))).isEmpty();

        // First valid tick at 100.00 crosses 100.00 from Redis previous price 99.00
        List<AlertTriggeredEvent> events = evaluationService.evaluateTick(tick("BTC/USD", bd("100.00"), now));
        assertThat(events).hasSize(1);
        assertThat(events.get(0).triggerEventId()).isEqualTo(alert.id() + ":1");
        assertThat(alertIndex.totalActiveCount()).isZero();
    }

    @Test
    void onceRemovesAlertWhileEveryEnforcesCooldownWithoutQueryingDatabase() {
        Instant t0 = Instant.parse("2026-11-28T10:00:00Z");
        AlertSnapshot onceAlert = snapshot(AlertCondition.GREATER_THAN, bd("100.00"), AlertRepeatMode.ONCE, t0.plusSeconds(7200));
        AlertSnapshot everyAlert = snapshot(AlertCondition.GREATER_THAN, bd("100.00"), AlertRepeatMode.EVERY, t0.plusSeconds(7200));
        alertIndex.put(onceAlert);
        alertIndex.put(everyAlert);

        when(marketDataQueryService.getLatestTickSnapshot("BTC/USD")).thenReturn(Optional.empty());
        when(claimService.claimTrigger(any(), any(), anyLong())).thenReturn(true);

        // t0: both ONCE and EVERY fire
        List<AlertTriggeredEvent> first = evaluationService.evaluateTick(tick("BTC/USD", bd("101.00"), t0));
        assertThat(first).hasSize(2);
        assertThat(alertIndex.totalActiveCount()).isEqualTo(1); // only EVERY remains

        // t0 + 120s (within 300s cooldown): EVERY must NOT trigger or even call DB claim
        List<AlertTriggeredEvent> duringCooldown = evaluationService.evaluateTick(tick("BTC/USD", bd("102.00"), t0.plusSeconds(120)));
        assertThat(duringCooldown).isEmpty();
        verify(claimService, times(2)).claimTrigger(any(), any(), anyLong());

        // t0 + 301s (after 300s cooldown): EVERY triggers a second time with sequence=2
        List<AlertTriggeredEvent> afterCooldown = evaluationService.evaluateTick(tick("BTC/USD", bd("103.00"), t0.plusSeconds(301)));
        assertThat(afterCooldown).hasSize(1);
        assertThat(afterCooldown.get(0).alertId()).isEqualTo(everyAlert.id());
        assertThat(afterCooldown.get(0).triggerSequence()).isEqualTo(2L);
        assertThat(afterCooldown.get(0).triggerEventId()).isEqualTo(everyAlert.id() + ":2");
    }

    @Test
    void expiredAlertIsSkippedAndEvictedWithoutClaiming() {
        Instant t0 = Instant.parse("2026-11-28T10:00:00Z");
        AlertSnapshot expired = snapshot(AlertCondition.GREATER_THAN, bd("100.00"), AlertRepeatMode.ONCE, t0.minusSeconds(1));
        alertIndex.put(expired);
        when(marketDataQueryService.getLatestTickSnapshot("BTC/USD")).thenReturn(Optional.empty());

        List<AlertTriggeredEvent> events = evaluationService.evaluateTick(tick("BTC/USD", bd("150.00"), t0));
        assertThat(events).isEmpty();
        assertThat(alertIndex.totalActiveCount()).isZero();
        verify(claimService, never()).claimTrigger(any(), any(), anyLong());
    }

    private static AlertSnapshot snapshot(
            AlertCondition condition,
            BigDecimal target,
            AlertRepeatMode mode,
            Instant expiresAt) {
        return new AlertSnapshot(
                UUID.randomUUID(),
                UUID.randomUUID(),
                1L,
                "BTC/USD",
                condition,
                target,
                "Test alert",
                List.of("IN_APP"),
                mode,
                expiresAt,
                null,
                0L,
                0L
        );
    }

    private static NormalizedTickEvent tick(String symbol, BigDecimal price, Instant ts) {
        return new NormalizedTickEvent(1L, symbol, price, price, price, BigDecimal.ONE, ts, 2);
    }

    private static BigDecimal bd(String value) {
        return new BigDecimal(value);
    }
}
