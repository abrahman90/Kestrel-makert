package com.kestrel.common.events;

import com.kestrel.common.util.Timeframe;

import java.math.BigDecimal;

public record CandleUpdateEvent(
        long symbolId,
        String symbol,
        Timeframe timeframe,
        long time,
        BigDecimal open,
        BigDecimal high,
        BigDecimal low,
        BigDecimal close,
        BigDecimal volume,
        boolean closed
) {
}
