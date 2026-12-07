package com.kestrel.common.util;

/**
 * Explicit market-data provenance and freshness classification so the backend and frontend
 * never present simulated, stale, or unavailable data as genuine live market prices.
 */
public enum MarketDataStatus {
    LIVE,
    DELAYED,
    SIMULATED,
    STALE,
    UNAVAILABLE
}
