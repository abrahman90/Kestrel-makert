package com.kestrel.chart.application;

import com.kestrel.marketdata.application.CandleView;

import java.util.List;

/**
 * Result of a historical candle query, carrying provenance, staleness, cache hit,
 * and background-backfill metadata for HTTP response headers.
 */
public record CandleSeriesResult(
        List<CandleView> candles,
        boolean stale,
        String dataSource,
        Long quoteAgeSeconds,
        boolean cacheHit,
        String backfillStatus
) {
    public CandleSeriesResult(
            List<CandleView> candles,
            boolean stale,
            String dataSource,
            Long quoteAgeSeconds) {
        this(candles, stale, dataSource, quoteAgeSeconds, false, "NONE");
    }
}
