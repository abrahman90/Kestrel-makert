package com.kestrel.common.events;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.math.BigDecimal;
import java.time.Instant;

@JsonIgnoreProperties(ignoreUnknown = true)
public record RawTickEvent(
        String symbol,
        BigDecimal price,
        BigDecimal bid,
        BigDecimal ask,
        BigDecimal volume,
        Instant timestamp,
        String provider,
        TickType tickType,
        Instant receivedAt
) {
    public RawTickEvent {
        tickType = tickType != null ? tickType : TickType.TRADE;
        receivedAt = receivedAt != null ? receivedAt : timestamp;
    }

    public RawTickEvent(
            String symbol,
            BigDecimal price,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal volume,
            Instant timestamp,
            String provider) {
        this(symbol, price, bid, ask, volume, timestamp, provider, TickType.TRADE, timestamp);
    }

    public boolean affectsCandles() {
        return tickType == null || tickType.affectsCandles();
    }
}
