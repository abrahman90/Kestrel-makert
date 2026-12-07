package com.kestrel.marketdata.application;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * Cross-module live quote snapshot with exact {@link BigDecimal} bid/ask/price and
 * quote timestamp for freshness checks on paper-trading order execution.
 */
public record FreshQuote(
        String symbol,
        BigDecimal price,
        BigDecimal bid,
        BigDecimal ask,
        Instant timestamp
) {
}
