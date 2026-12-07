package com.kestrel.chart.application;

import java.time.Instant;
import java.util.List;

/**
 * Aggregated chart performance analytics report served to the Admin Operations Dashboard.
 * All p50/p95/p99 values are approximate percentiles linearly interpolated from merged
 * fixed-bin logarithmic histograms (never averaged across hourly buckets).
 */
public record ChartAnalyticsReportView(
        Instant from,
        Instant to,
        String symbol,
        String timeframe,
        String perfMode,
        boolean percentilesApproximate,
        KpiSummary summary,
        List<HourlySeriesPoint> timeSeries,
        List<PairBreakdown> slowestPairs,
        List<ModeComparison> byPerfMode,
        List<BuildComparison> byBuildVersion
) {
    public record IngestResult(int acceptedEvents, int bucketsUpdated) {
    }

    public record KpiSummary(
            long sampleCount,
            Double avgSampleRate,
            long apiRequestCount,
            Double firstPaintP50Ms,
            Double firstPaintP95Ms,
            Double firstPaintP99Ms,
            Double firstCandlesP50Ms,
            Double firstCandlesP95Ms,
            Double firstCandlesP99Ms,
            Double apiDurationP50Ms,
            Double apiDurationP95Ms,
            Double apiDurationP99Ms,
            Double coldStartRefreshP50Ms,
            Double coldStartRefreshP95Ms,
            long cacheHitCount,
            long cacheMissCount,
            Double cacheHitRatio,
            long coldStartCount,
            Double coldStartRate,
            Double compactFormatShare,
            Double avgTransferBytes,
            Double avgDecodedBytes,
            Double reactCommitsPerSecP50,
            Double reactCommitsPerSecP95,
            Double platformCommitsPerSecP50,
            Double wsMsgsPerSecAvg,
            Double wsMsgsPerSecP95,
            Double avgWsSubscriptions,
            Double jsHeapMedianMb,
            Double jsHeapMaxMb,
            long apiErrorCount,
            long apiAbortedCount,
            long wsReconnectCount,
            Double errorRate
    ) {
    }

    public record HourlySeriesPoint(
            Instant bucket,
            long sampleCount,
            Double firstPaintP95Ms,
            Double firstCandlesP50Ms,
            Double firstCandlesP95Ms,
            Double apiDurationP95Ms,
            Double cacheHitRatio,
            Double errorRate
    ) {
    }

    public record PairBreakdown(
            String symbol,
            String timeframe,
            long sampleCount,
            long apiRequestCount,
            Double firstPaintP95Ms,
            Double firstCandlesP50Ms,
            Double firstCandlesP95Ms,
            Double apiDurationP95Ms,
            Double cacheHitRatio,
            Double coldStartRate,
            Double errorRate
    ) {
    }

    public record ModeComparison(
            String perfMode,
            KpiSummary summary
    ) {
    }

    public record BuildComparison(
            String buildVersion,
            String perfMode,
            KpiSummary summary
    ) {
    }
}
