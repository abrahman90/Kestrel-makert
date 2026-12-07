package com.kestrel.chart.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.marketdata.application.CandleView;

/**
 * Matches frontend {@code Candle} in {@code src/types/market.ts}:
 * {@code time} is UTC epoch seconds and OHLCV values are JSON numbers.
 * Optional {@code dataSource} and {@code quoteAgeSeconds} mark data provenance and staleness.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CandleResponse(
        long time,
        double open,
        double high,
        double low,
        double close,
        double volume,
        String dataSource,
        Long quoteAgeSeconds
) {
    public static CandleResponse from(CandleView view) {
        return from(view, null, null);
    }

    public static CandleResponse from(CandleView view, String dataSource, Long quoteAgeSeconds) {
        return new CandleResponse(
                view.time(),
                view.open(),
                view.high(),
                view.low(),
                view.close(),
                view.volume(),
                dataSource,
                quoteAgeSeconds
        );
    }
}
