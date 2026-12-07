package com.kestrel.common.events;

import com.kestrel.common.util.Timeframe;

/**
 * Cross-module broadcast port implemented by the streaming module so the market-data
 * pipeline can deliver real-time ticks and candles directly to local WebSocket sessions
 * whenever Redis Pub/Sub is unavailable, disabled, or not yet connected.
 */
public interface RealtimeMarketBroadcaster {

    /**
     * Returns {@code true} only when Redis Pub/Sub is enabled, healthy, and the local
     * listener container is actively subscribed to {@code ticks:*} / {@code candles:*}.
     */
    boolean isRedisPubSubActive();

    void broadcastTick(String symbol, String tickJson);

    void broadcastCandle(String symbol, Timeframe timeframe, String candleJson, boolean closed);

    default void broadcastCandlesRefreshed(String symbol, Timeframe timeframe, String refreshJson) {
    }
}
