package com.kestrel.news.provider;

import com.kestrel.common.config.KestrelProperties;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;

/**
 * Lightweight circuit breaker protecting Finnhub sync jobs from repeated upstream failures.
 * Metric encoding: {@code 0 = CLOSED}, {@code 1 = OPEN}, {@code 2 = HALF_OPEN}.
 */
@Component
public class FinnhubCircuitBreaker {

    public enum State {
        CLOSED(0),
        OPEN(1),
        HALF_OPEN(2);

        private final int metricValue;

        State(int metricValue) {
            this.metricValue = metricValue;
        }

        public int metricValue() {
            return metricValue;
        }
    }

    private final KestrelProperties properties;
    private final Clock clock;

    private State state = State.CLOSED;
    private int consecutiveFailures = 0;
    private Instant openedUntil = Instant.EPOCH;

    @Autowired
    public FinnhubCircuitBreaker(KestrelProperties properties, MeterRegistry meterRegistry) {
        this(properties, meterRegistry, Clock.systemUTC());
    }

    public FinnhubCircuitBreaker(KestrelProperties properties, MeterRegistry meterRegistry, Clock clock) {
        this.properties = properties;
        this.clock = clock;

        Gauge.builder("kestrel.news.finnhub.circuit_breaker.state", this, cb -> cb.currentState().metricValue())
                .description("Finnhub circuit breaker state (0=CLOSED, 1=OPEN, 2=HALF_OPEN)")
                .register(meterRegistry);
    }

    public synchronized boolean allowRequest() {
        State current = currentState();
        return current == State.CLOSED || current == State.HALF_OPEN;
    }

    public synchronized void recordSuccess() {
        consecutiveFailures = 0;
        state = State.CLOSED;
        openedUntil = Instant.EPOCH;
    }

    public synchronized void recordFailure() {
        consecutiveFailures++;
        int threshold = Math.max(1, properties.getNews().getFinnhub().getCircuitBreakerFailureThreshold());
        if (state == State.HALF_OPEN || consecutiveFailures >= threshold) {
            long openSeconds = Math.max(5L, properties.getNews().getFinnhub().getCircuitBreakerOpenSeconds());
            state = State.OPEN;
            openedUntil = clock.instant().plusSeconds(openSeconds);
        }
    }

    public synchronized State currentState() {
        if (state == State.OPEN && !clock.instant().isBefore(openedUntil)) {
            state = State.HALF_OPEN;
        }
        return state;
    }

    synchronized void resetForTesting() {
        state = State.CLOSED;
        consecutiveFailures = 0;
        openedUntil = Instant.EPOCH;
    }
}
