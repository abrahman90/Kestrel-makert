package com.kestrel.common.redis;

import com.kestrel.common.config.KestrelProperties;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/**
 * Best-effort circuit breaker and rate-limited warning logger for all Redis operations.
 * <ul>
 *   <li>Prevents Redis outages from blocking startup, stalling Kafka consumers, or failing quotes.</li>
 *   <li>Short-circuits calls while OPEN and probes via HALF_OPEN after a configurable cooldown.</li>
 *   <li>Rate-limits Redis warning logs to at most one line per 30 s (configurable) with a suppressed count.</li>
 * </ul>
 */
@Slf4j
@Component
public class RedisResilienceGuard {

    public enum CircuitState {
        CLOSED,
        OPEN,
        HALF_OPEN
    }

    private final KestrelProperties properties;
    private final Clock clock;

    private CircuitState state = CircuitState.CLOSED;
    private int consecutiveFailures = 0;
    private Instant openedUntil = Instant.EPOCH;
    private Instant lastWarnAt = Instant.EPOCH;
    private final AtomicLong suppressedWarnings = new AtomicLong(0);

    @Autowired
    public RedisResilienceGuard(KestrelProperties properties) {
        this(properties, Clock.systemUTC());
    }

    public RedisResilienceGuard(KestrelProperties properties, Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    public synchronized CircuitState getState() {
        if (state == CircuitState.OPEN && !clock.instant().isBefore(openedUntil)) {
            state = CircuitState.HALF_OPEN;
        }
        return state;
    }

    public synchronized boolean isAvailable() {
        return getState() != CircuitState.OPEN;
    }

    public synchronized boolean allowCall() {
        CircuitState current = getState();
        return current == CircuitState.CLOSED || current == CircuitState.HALF_OPEN;
    }

    public synchronized void recordSuccess() {
        boolean wasDegraded = state != CircuitState.CLOSED || consecutiveFailures > 0;
        consecutiveFailures = 0;
        state = CircuitState.CLOSED;
        openedUntil = Instant.EPOCH;
        if (wasDegraded) {
            long suppressed = suppressedWarnings.getAndSet(0);
            log.info("Redis connectivity restored (suppressedErrorsSinceLastWarn={})", suppressed);
        }
    }

    public void recordFailure(String operation, Throwable error) {
        CircuitState currentState;
        boolean shouldWarn = false;
        long suppressedBeforeLog = 0L;

        synchronized (this) {
            consecutiveFailures++;
            KestrelProperties.Redis cfg = properties.getRedis();
            int threshold = Math.max(1, cfg.getCircuitBreakerFailureThreshold());
            if (state == CircuitState.HALF_OPEN || consecutiveFailures >= threshold) {
                long openSeconds = Math.max(2L, cfg.getCircuitBreakerOpenSeconds());
                state = CircuitState.OPEN;
                openedUntil = clock.instant().plusSeconds(openSeconds);
            }
            currentState = state;

            Instant now = clock.instant();
            long warnIntervalSeconds = Math.max(1L, cfg.getWarnLogIntervalSeconds());
            if (lastWarnAt.equals(Instant.EPOCH) || !now.isBefore(lastWarnAt.plusSeconds(warnIntervalSeconds))) {
                lastWarnAt = now;
                suppressedBeforeLog = suppressedWarnings.getAndSet(0);
                shouldWarn = true;
            } else {
                suppressedWarnings.incrementAndGet();
            }
        }

        if (shouldWarn) {
            log.warn("Redis unavailable during {} (cause={}, circuitState={}, suppressedErrors={})",
                    operation, rootCauseType(error), currentState, suppressedBeforeLog);
        }
    }

    public long getSuppressedWarningCount() {
        return suppressedWarnings.get();
    }

    /**
     * Executes a best-effort Redis write/publish operation. Never throws an exception.
     */
    public boolean executeBestEffort(String operation, Runnable action) {
        if (!allowCall()) {
            return false;
        }
        try {
            action.run();
            recordSuccess();
            return true;
        } catch (Exception ex) {
            recordFailure(operation, ex);
            return false;
        }
    }

    /**
     * Executes a best-effort Redis read operation. Returns {@link Optional#empty()} on failure
     * or when the circuit breaker is open; never throws an exception.
     */
    public <T> Optional<T> queryBestEffort(String operation, Supplier<T> supplier) {
        if (!allowCall()) {
            return Optional.empty();
        }
        try {
            T result = supplier.get();
            recordSuccess();
            return Optional.ofNullable(result);
        } catch (Exception ex) {
            recordFailure(operation, ex);
            return Optional.empty();
        }
    }

    private static String rootCauseType(Throwable error) {
        if (error == null) {
            return "unknown";
        }
        Throwable cur = error;
        int depth = 0;
        while (cur.getCause() != null && cur.getCause() != cur && depth < 8) {
            cur = cur.getCause();
            depth++;
        }
        return cur.getClass().getSimpleName();
    }
}
