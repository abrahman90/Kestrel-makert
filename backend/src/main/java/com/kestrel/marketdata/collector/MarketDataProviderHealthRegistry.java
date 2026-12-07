package com.kestrel.marketdata.collector;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Multi-provider health registry managing provider-level availability, authentication state,
 * rate-limit cooldowns, and controlled recovery checks across market-data and news integrations.
 * <p>
 * Keeps provider-level failures strictly isolated from per-symbol support registries.
 */
@Slf4j
@Component
public class MarketDataProviderHealthRegistry {

    public static final String PROVIDER_TWELVE_DATA = "twelvedata";
    public static final String PROVIDER_BINANCE = "binance";
    public static final String PROVIDER_BIQUOTE = "biquote";
    public static final String PROVIDER_FINNHUB = "finnhub";

    private static final long MAX_AUTH_COOLDOWN_SECONDS = 1800L; // 30m cap on repeated auth failures

    private static final class MutableProviderHealth {
        final String providerName;
        ProviderHealthState status = ProviderHealthState.HEALTHY;
        Instant lastSuccessAt;
        Instant lastFailureAt;
        Instant lastHealthCheckAt;
        int consecutiveFailures = 0;
        int consecutiveAuthFailures = 0;
        Instant nextRetryAt;
        String errorCategory = "NONE";
        Integer lastHttpStatus;
        String lastErrorSummary;
        boolean recoveryProbeInFlight = false;

        MutableProviderHealth(String providerName) {
            this.providerName = providerName;
        }

        ProviderHealthSnapshot snapshot() {
            return new ProviderHealthSnapshot(
                    providerName,
                    status,
                    lastSuccessAt,
                    lastFailureAt,
                    lastHealthCheckAt,
                    consecutiveFailures,
                    nextRetryAt,
                    errorCategory,
                    lastHttpStatus,
                    lastErrorSummary
            );
        }
    }

    private final Clock clock;
    private final ConcurrentMap<String, MutableProviderHealth> providers = new ConcurrentHashMap<>();

    @Autowired
    public MarketDataProviderHealthRegistry() {
        this(Clock.systemUTC());
    }

    public MarketDataProviderHealthRegistry(Clock clock) {
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    private MutableProviderHealth entry(String rawProvider) {
        String key = normalize(rawProvider);
        return providers.computeIfAbsent(key, MutableProviderHealth::new);
    }

    /**
     * Checks whether a normal request (or a controlled recovery probe after cooldown) is permitted.
     */
    public boolean isRequestAllowed(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            Instant now = clock.instant();
            return switch (state.status) {
                case HEALTHY, DEGRADED -> true;
                case DISABLED -> false;
                case AUTHENTICATION_FAILED, RATE_LIMITED, TEMPORARILY_UNAVAILABLE, ERROR ->
                        state.nextRetryAt == null || !now.isBefore(state.nextRetryAt);
            };
        }
    }

    /**
     * Acquires a permit for an outbound call. When the provider is in a paused state
     * ({@code AUTHENTICATION_FAILED}, {@code RATE_LIMITED}, or {@code TEMPORARILY_UNAVAILABLE})
     * and its {@code nextRetryAt} cooldown has elapsed, only ONE caller at a time is allowed
     * through as a controlled recovery check to prevent thundering-herd probes.
     */
    public boolean tryAcquireRequestPermit(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            Instant now = clock.instant();
            return switch (state.status) {
                case HEALTHY, DEGRADED -> true;
                case DISABLED -> false;
                case AUTHENTICATION_FAILED, RATE_LIMITED, TEMPORARILY_UNAVAILABLE, ERROR -> {
                    if (state.nextRetryAt != null && now.isBefore(state.nextRetryAt)) {
                        yield false;
                    }
                    if (state.recoveryProbeInFlight) {
                        yield false;
                    }
                    state.recoveryProbeInFlight = true;
                    state.lastHealthCheckAt = now;
                    yield true;
                }
            };
        }
    }

    /**
     * Releases an in-flight recovery probe permit if a request aborted before recording an outcome.
     */
    public void releaseRecoveryProbeIfAborted(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            state.recoveryProbeInFlight = false;
        }
    }

    /**
     * Returns {@code true} only when the provider is {@link ProviderHealthState#HEALTHY}.
     * Unknown symbol discovery probes should only run when the provider is healthy.
     */
    public boolean isHealthyForDiscoveryProbes(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            return state.status == ProviderHealthState.HEALTHY;
        }
    }

    /**
     * Returns {@code true} when the provider is paused awaiting a recovery probe and its cooldown has elapsed.
     */
    public boolean isRecoveryCheckDue(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            Instant now = clock.instant();
            boolean paused = state.status == ProviderHealthState.AUTHENTICATION_FAILED
                    || state.status == ProviderHealthState.RATE_LIMITED
                    || state.status == ProviderHealthState.TEMPORARILY_UNAVAILABLE
                    || state.status == ProviderHealthState.ERROR;
            return paused && !state.recoveryProbeInFlight
                    && (state.nextRetryAt == null || !now.isBefore(state.nextRetryAt));
        }
    }

    public void recordSuccess(String provider, Integer httpStatus) {
        MutableProviderHealth state = entry(provider);
        ProviderHealthState previous;
        synchronized (state) {
            Instant now = clock.instant();
            previous = state.status;
            state.status = ProviderHealthState.HEALTHY;
            state.lastSuccessAt = now;
            state.lastHealthCheckAt = now;
            state.consecutiveFailures = 0;
            state.consecutiveAuthFailures = 0;
            state.nextRetryAt = null;
            state.errorCategory = "NONE";
            state.lastHttpStatus = httpStatus;
            state.lastErrorSummary = null;
            state.recoveryProbeInFlight = false;
        }
        if (previous != ProviderHealthState.HEALTHY) {
            log.info("Provider health recovered: provider={} previousStatus={} status=HEALTHY httpStatus={}",
                    normalize(provider), previous, httpStatus);
        }
    }

    public void recordAuthenticationFailure(
            String provider,
            Integer httpStatus,
            String errorCategory,
            String safeSummary,
            Duration baseCooldown) {
        MutableProviderHealth state = entry(provider);
        ProviderHealthSnapshot snap;
        synchronized (state) {
            Instant now = clock.instant();
            state.consecutiveFailures++;
            state.consecutiveAuthFailures++;
            long baseSec = Math.max(30L, baseCooldown != null ? baseCooldown.getSeconds() : 300L);
            long shift = Math.min(state.consecutiveAuthFailures - 1, 3);
            long cooldownSec = Math.min(MAX_AUTH_COOLDOWN_SECONDS, baseSec * (1L << shift));

            state.status = ProviderHealthState.AUTHENTICATION_FAILED;
            state.lastFailureAt = now;
            state.lastHealthCheckAt = now;
            state.nextRetryAt = now.plusSeconds(cooldownSec);
            state.errorCategory = (errorCategory == null || errorCategory.isBlank())
                    ? "AUTHENTICATION_FAILED" : errorCategory;
            state.lastHttpStatus = httpStatus;
            state.lastErrorSummary = safeSummary;
            state.recoveryProbeInFlight = false;
            snap = state.snapshot();
        }
        log.error("Provider health transition: provider={} status={} httpStatus={} errorCategory={} consecutiveFailures={} nextRetryAt={} detail={}",
                snap.providerName(), snap.status(), snap.lastHttpStatus(), snap.errorCategory(),
                snap.consecutiveFailures(), snap.nextRetryAt(), snap.lastErrorSummary());
    }

    public void recordRateLimited(
            String provider,
            Integer httpStatus,
            String safeSummary,
            Duration cooldown) {
        MutableProviderHealth state = entry(provider);
        ProviderHealthSnapshot snap;
        synchronized (state) {
            Instant now = clock.instant();
            long cooldownSec = Math.max(10L, cooldown != null ? cooldown.getSeconds() : 60L);
            state.consecutiveFailures++;
            state.status = ProviderHealthState.RATE_LIMITED;
            state.lastFailureAt = now;
            state.lastHealthCheckAt = now;
            state.nextRetryAt = now.plusSeconds(cooldownSec);
            state.errorCategory = "RATE_LIMITED";
            state.lastHttpStatus = httpStatus;
            state.lastErrorSummary = safeSummary;
            state.recoveryProbeInFlight = false;
            snap = state.snapshot();
        }
        log.warn("Provider health transition: provider={} status={} httpStatus={} errorCategory={} consecutiveFailures={} nextRetryAt={}",
                snap.providerName(), snap.status(), snap.lastHttpStatus(), snap.errorCategory(),
                snap.consecutiveFailures(), snap.nextRetryAt());
    }

    public void recordTransientFailure(
            String provider,
            Integer httpStatus,
            String errorCategory,
            String safeSummary,
            int failureThreshold,
            Duration openDuration) {
        MutableProviderHealth state = entry(provider);
        ProviderHealthSnapshot snap;
        boolean trippedUnavailable;
        synchronized (state) {
            Instant now = clock.instant();
            boolean wasRecoveryProbe = state.recoveryProbeInFlight
                    || state.status == ProviderHealthState.TEMPORARILY_UNAVAILABLE;
            state.consecutiveFailures++;
            state.lastFailureAt = now;
            state.lastHealthCheckAt = now;
            state.errorCategory = (errorCategory == null || errorCategory.isBlank())
                    ? "TRANSIENT_FAILURE" : errorCategory;
            state.lastHttpStatus = httpStatus;
            state.lastErrorSummary = safeSummary;
            state.recoveryProbeInFlight = false;

            int threshold = Math.max(1, failureThreshold);
            if (wasRecoveryProbe || state.consecutiveFailures >= threshold) {
                long openSec = Math.max(5L, openDuration != null ? openDuration.getSeconds() : 60L);
                state.status = ProviderHealthState.TEMPORARILY_UNAVAILABLE;
                state.nextRetryAt = now.plusSeconds(openSec);
                trippedUnavailable = true;
            } else {
                state.status = ProviderHealthState.DEGRADED;
                state.nextRetryAt = null;
                trippedUnavailable = false;
            }
            snap = state.snapshot();
        }
        if (trippedUnavailable) {
            log.warn("Provider health transition: provider={} status={} httpStatus={} errorCategory={} consecutiveFailures={} nextRetryAt={}",
                    snap.providerName(), snap.status(), snap.lastHttpStatus(), snap.errorCategory(),
                    snap.consecutiveFailures(), snap.nextRetryAt());
        } else {
            log.info("Provider health degraded: provider={} status={} httpStatus={} errorCategory={} consecutiveFailures={}",
                    snap.providerName(), snap.status(), snap.lastHttpStatus(), snap.errorCategory(),
                    snap.consecutiveFailures());
        }
    }

    /**
     * Marks a provider in {@link ProviderHealthState#ERROR} immediately when downstream publishing
     * (e.g. Kafka producer init/send) fails, preventing the provider from appearing HEALTHY.
     */
    public void recordPublishError(String provider, String errorCategory, String safeSummary) {
        MutableProviderHealth state = entry(provider);
        ProviderHealthSnapshot snap;
        synchronized (state) {
            Instant now = clock.instant();
            state.consecutiveFailures++;
            state.status = ProviderHealthState.ERROR;
            state.lastFailureAt = now;
            state.lastHealthCheckAt = now;
            state.nextRetryAt = null;
            state.errorCategory = (errorCategory == null || errorCategory.isBlank())
                    ? "PUBLISH_ERROR" : errorCategory;
            state.lastHttpStatus = null;
            state.lastErrorSummary = safeSummary;
            state.recoveryProbeInFlight = false;
            snap = state.snapshot();
        }
        log.error("Provider health transition: provider={} status={} errorCategory={} consecutiveFailures={} detail={}",
                snap.providerName(), snap.status(), snap.errorCategory(),
                snap.consecutiveFailures(), snap.lastErrorSummary());
    }

    public void markDisabled(String provider, String errorCategory, String safeSummary) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            Instant now = clock.instant();
            state.status = ProviderHealthState.DISABLED;
            state.lastHealthCheckAt = now;
            state.nextRetryAt = null;
            state.errorCategory = (errorCategory == null || errorCategory.isBlank()) ? "DISABLED" : errorCategory;
            state.lastHttpStatus = null;
            state.lastErrorSummary = safeSummary;
            state.recoveryProbeInFlight = false;
        }
    }

    public void resetProvider(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            state.status = ProviderHealthState.HEALTHY;
            state.consecutiveFailures = 0;
            state.consecutiveAuthFailures = 0;
            state.nextRetryAt = null;
            state.errorCategory = "NONE";
            state.lastHttpStatus = null;
            state.lastErrorSummary = null;
            state.recoveryProbeInFlight = false;
        }
    }

    public ProviderHealthSnapshot getSnapshot(String provider) {
        MutableProviderHealth state = entry(provider);
        synchronized (state) {
            return state.snapshot();
        }
    }

    public Map<String, ProviderHealthSnapshot> getAllSnapshots() {
        Map<String, ProviderHealthSnapshot> out = new LinkedHashMap<>();
        providers.keySet().stream().sorted().forEach(k -> out.put(k, getSnapshot(k)));
        return Collections.unmodifiableMap(out);
    }

    private static String normalize(String raw) {
        return (raw == null || raw.isBlank()) ? "unknown" : raw.trim().toLowerCase(Locale.ROOT);
    }
}
