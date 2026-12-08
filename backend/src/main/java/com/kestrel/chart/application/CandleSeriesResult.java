package com.kestrel.chart.application;

import com.kestrel.marketdata.application.CandleView;

import java.util.List;

/**
 * Result of a historical candle query, carrying provenance, staleness, cache hit,
 * background-backfill metadata, and server-enforced plan history limit metadata.
 */
public record CandleSeriesResult(
        List<CandleView> candles,
        boolean stale,
        String dataSource,
        Long quoteAgeSeconds,
        boolean cacheHit,
        String backfillStatus,
        boolean historyLimitReached,
        int historyLimitBars
) {
    public CandleSeriesResult(
            List<CandleView> candles,
            boolean stale,
            String dataSource,
            Long quoteAgeSeconds) {
        this(candles, stale, dataSource, quoteAgeSeconds, false, "NONE", false, 5000);
    }

    public CandleSeriesResult(
            List<CandleView> candles,
            boolean stale,
            String dataSource,
            Long quoteAgeSeconds,
            boolean cacheHit,
            String backfillStatus) {
        this(candles, stale, dataSource, quoteAgeSeconds, cacheHit, backfillStatus, false, 5000);
    }
}
