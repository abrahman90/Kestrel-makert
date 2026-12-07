package com.kestrel.marketdata.collector;

import java.time.Instant;

/**
 * Immutable point-in-time health snapshot for a single market-data provider.
 */
public record ProviderHealthSnapshot(
        String providerName,
        ProviderHealthState status,
        Instant lastSuccessAt,
        Instant lastFailureAt,
        Instant lastHealthCheckAt,
        int consecutiveFailures,
        Instant nextRetryAt,
        String errorCategory,
        Integer lastHttpStatus,
        String lastErrorSummary
) {
}
