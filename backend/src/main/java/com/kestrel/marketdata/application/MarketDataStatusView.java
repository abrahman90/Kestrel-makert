package com.kestrel.marketdata.application;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Operational status projection for {@code GET /api/v1/market/status}.
 */
public record MarketDataStatusView(
        String provider,
        boolean redisAvailable,
        String redisCircuitState,
        boolean twelveDataConfigured,
        String twelveDataCircuitState,
        int twelveDataMinuteCreditsUsed,
        int twelveDataDailyCreditsUsed,
        List<UnsupportedSymbolView> unsupportedSymbols,
        List<String> supportedSymbols,
        Map<String, ProviderHealthView> providers
) {
    public MarketDataStatusView(
            String provider,
            boolean redisAvailable,
            String redisCircuitState,
            boolean twelveDataConfigured,
            String twelveDataCircuitState,
            int twelveDataMinuteCreditsUsed,
            int twelveDataDailyCreditsUsed,
            List<UnsupportedSymbolView> unsupportedSymbols,
            List<String> supportedSymbols) {
        this(
                provider,
                redisAvailable,
                redisCircuitState,
                twelveDataConfigured,
                twelveDataCircuitState,
                twelveDataMinuteCreditsUsed,
                twelveDataDailyCreditsUsed,
                unsupportedSymbols,
                supportedSymbols,
                Map.of()
        );
    }

    public record UnsupportedSymbolView(
            String symbol,
            String reason,
            Instant markedAt,
            Instant expiresAt
    ) {
    }

    public record ProviderHealthView(
            String providerName,
            String status,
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
}
