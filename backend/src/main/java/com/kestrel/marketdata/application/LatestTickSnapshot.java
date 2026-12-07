package com.kestrel.marketdata.application;

import java.math.BigDecimal;

public record LatestTickSnapshot(
        String symbol,
        BigDecimal price,
        BigDecimal bid,
        BigDecimal ask,
        long time
) {
}
