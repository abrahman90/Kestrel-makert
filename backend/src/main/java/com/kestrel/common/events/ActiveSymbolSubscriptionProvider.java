package com.kestrel.common.events;

import java.util.Set;

/**
 * Cross-module read-only view of symbols currently subscribed by connected WebSocket clients,
 * allowing rate-limited polling providers (such as Twelve Data for Forex/Stocks) to prioritize
 * instruments currently open on active charts.
 */
public interface ActiveSymbolSubscriptionProvider {

    /** Symbols with at least one active WebSocket candle stream subscription (actively viewed charts). */
    Set<String> getActiveCandleSymbols();

    /** Symbols with at least one active WebSocket tick subscription. */
    Set<String> getActiveTickSymbols();
}
