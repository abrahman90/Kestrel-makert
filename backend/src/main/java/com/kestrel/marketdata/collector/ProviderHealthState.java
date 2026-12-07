package com.kestrel.marketdata.collector;

/**
 * Operational health state of an external market-data or news provider.
 * Deliberately separated from per-symbol support tracking ({@link TwelveDataSymbolRegistry}).
 */
public enum ProviderHealthState {
    HEALTHY,
    DEGRADED,
    AUTHENTICATION_FAILED,
    RATE_LIMITED,
    TEMPORARILY_UNAVAILABLE,
    ERROR,
    DISABLED
}
