package com.kestrel.marketdata.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.marketdata.application.MarketDataStatusView;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record MarketStatusResponse(
        String provider,
        boolean redisAvailable,
        String redisCircuitState,
        boolean twelveDataConfigured,
        String twelveDataCircuitState,
        int twelveDataMinuteCreditsUsed,
        int twelveDataDailyCreditsUsed,
        List<UnsupportedSymbolResponse> unsupportedSymbols,
        List<String> supportedSymbols,
        Map<String, ProviderHealthResponse> providers
) {
    public record UnsupportedSymbolResponse(
            String symbol,
            String reason,
            Instant markedAt,
            Instant expiresAt
    ) {
        public static UnsupportedSymbolResponse from(MarketDataStatusView.UnsupportedSymbolView view) {
            return new UnsupportedSymbolResponse(
                    view.symbol(),
                    view.reason(),
                    view.markedAt(),
                    view.expiresAt()
            );
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ProviderHealthResponse(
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
        public static ProviderHealthResponse from(MarketDataStatusView.ProviderHealthView view) {
            return new ProviderHealthResponse(
                    view.providerName(),
                    view.status(),
                    view.lastSuccessAt(),
                    view.lastFailureAt(),
                    view.lastHealthCheckAt(),
                    view.consecutiveFailures(),
                    view.nextRetryAt(),
                    view.errorCategory(),
                    view.lastHttpStatus(),
                    view.lastErrorSummary()
            );
        }
    }

    public static MarketStatusResponse from(MarketDataStatusView view) {
        Map<String, ProviderHealthResponse> providerMap = new LinkedHashMap<>();
        if (view.providers() != null) {
            view.providers().forEach((k, v) -> providerMap.put(k, ProviderHealthResponse.from(v)));
        }
        return new MarketStatusResponse(
                view.provider(),
                view.redisAvailable(),
                view.redisCircuitState(),
                view.twelveDataConfigured(),
                view.twelveDataCircuitState(),
                view.twelveDataMinuteCreditsUsed(),
                view.twelveDataDailyCreditsUsed(),
                view.unsupportedSymbols().stream().map(UnsupportedSymbolResponse::from).toList(),
                view.supportedSymbols(),
                providerMap
        );
    }
}
