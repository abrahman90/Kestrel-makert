package com.kestrel.common.events;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.math.BigDecimal;
import java.time.Instant;

@JsonIgnoreProperties(ignoreUnknown = true)
public record NormalizedTickEvent(
        long symbolId,
        String symbol,
        BigDecimal price,
        BigDecimal bid,
        BigDecimal ask,
        BigDecimal volume,
        Instant timestamp,
        int priceScale,
        String provider,
        TickType tickType,
        Instant receivedAt
) {
    public NormalizedTickEvent {
        tickType = tickType != null ? tickType : TickType.TRADE;
        receivedAt = receivedAt != null ? receivedAt : timestamp;
    }

    public NormalizedTickEvent(
            long symbolId,
            String symbol,
            BigDecimal price,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal volume,
            Instant timestamp,
            int priceScale) {
        this(symbolId, symbol, price, bid, ask, volume, timestamp, priceScale, null, TickType.TRADE, timestamp);
    }

    public NormalizedTickEvent(
            long symbolId,
            String symbol,
            BigDecimal price,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal volume,
            Instant timestamp,
            int priceScale,
            String provider) {
        this(symbolId, symbol, price, bid, ask, volume, timestamp, priceScale, provider, TickType.TRADE, timestamp);
    }

    public boolean affectsCandles() {
        return tickType == null || tickType.affectsCandles();
    }
}
