package com.kestrel.chart.application;

import java.util.List;

/**
 * Validated ingest command passed from {@code chart.api} into {@link ChartAnalyticsService}.
 */
public record ChartAnalyticsIngestCommand(
        String perfMode,
        String buildVersion,
        Double sampleRate,
        List<EventSample> events
) {
    public ChartAnalyticsIngestCommand(String perfMode, String buildVersion, List<EventSample> events) {
        this(perfMode, buildVersion, 1.0, events);
    }
    public record EventSample(
            String kind,
            long tsEpochMs,
            String symbol,
            String timeframe,
            Double tClickToFirstPaintMs,
            Double tClickToFirstCandlesMs,
            Double apiDurationMs,
            Long transferSizeBytes,
            Long decodedSizeBytes,
            String format,
            String cacheHeader,
            String backfillStatus,
            Integer httpStatus,
            Boolean coldStart,
            Double coldStartRefreshMs,
            Double chartCommitsPerSec,
            Double platformCommitsPerSec,
            Integer wsSubscriptionCount,
            Double wsTickMsgsPerSec,
            Double wsCandleMsgsPerSec,
            Double jsHeapMb,
            String errorType
    ) {
    }
}
