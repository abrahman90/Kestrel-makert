package com.kestrel.admin.api;

import com.kestrel.chart.application.ChartAnalyticsReportView;

import java.time.Instant;
import java.util.List;

/**
 * Admin API response for {@code GET /api/v1/admin/chart-analytics}.
 * All reported p50, p95, and p99 values are approximate percentiles linearly interpolated
 * from merged fixed-bin histograms across hourly aggregate rows.
 */
public record AdminChartAnalyticsResponse(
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
        public static KpiSummary from(ChartAnalyticsReportView.KpiSummary s) {
            return new KpiSummary(
                    s.sampleCount(), s.avgSampleRate(), s.apiRequestCount(),
                    s.firstPaintP50Ms(), s.firstPaintP95Ms(), s.firstPaintP99Ms(),
                    s.firstCandlesP50Ms(), s.firstCandlesP95Ms(), s.firstCandlesP99Ms(),
                    s.apiDurationP50Ms(), s.apiDurationP95Ms(), s.apiDurationP99Ms(),
                    s.coldStartRefreshP50Ms(), s.coldStartRefreshP95Ms(),
                    s.cacheHitCount(), s.cacheMissCount(), s.cacheHitRatio(),
                    s.coldStartCount(), s.coldStartRate(), s.compactFormatShare(),
                    s.avgTransferBytes(), s.avgDecodedBytes(),
                    s.reactCommitsPerSecP50(), s.reactCommitsPerSecP95(), s.platformCommitsPerSecP50(),
                    s.wsMsgsPerSecAvg(), s.wsMsgsPerSecP95(), s.avgWsSubscriptions(),
                    s.jsHeapMedianMb(), s.jsHeapMaxMb(),
                    s.apiErrorCount(), s.apiAbortedCount(), s.wsReconnectCount(), s.errorRate()
            );
        }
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
        public static HourlySeriesPoint from(ChartAnalyticsReportView.HourlySeriesPoint p) {
            return new HourlySeriesPoint(
                    p.bucket(), p.sampleCount(), p.firstPaintP95Ms(), p.firstCandlesP50Ms(),
                    p.firstCandlesP95Ms(), p.apiDurationP95Ms(), p.cacheHitRatio(), p.errorRate());
        }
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
        public static PairBreakdown from(ChartAnalyticsReportView.PairBreakdown p) {
            return new PairBreakdown(
                    p.symbol(), p.timeframe(), p.sampleCount(), p.apiRequestCount(),
                    p.firstPaintP95Ms(), p.firstCandlesP50Ms(), p.firstCandlesP95Ms(),
                    p.apiDurationP95Ms(), p.cacheHitRatio(), p.coldStartRate(), p.errorRate());
        }
    }

    public record ModeComparison(String perfMode, KpiSummary summary) {
        public static ModeComparison from(ChartAnalyticsReportView.ModeComparison m) {
            return new ModeComparison(m.perfMode(), KpiSummary.from(m.summary()));
        }
    }

    public record BuildComparison(String buildVersion, String perfMode, KpiSummary summary) {
        public static BuildComparison from(ChartAnalyticsReportView.BuildComparison b) {
            return new BuildComparison(b.buildVersion(), b.perfMode(), KpiSummary.from(b.summary()));
        }
    }

    public static AdminChartAnalyticsResponse from(ChartAnalyticsReportView v) {
        return new AdminChartAnalyticsResponse(
                v.from(),
                v.to(),
                v.symbol(),
                v.timeframe(),
                v.perfMode(),
                v.percentilesApproximate(),
                KpiSummary.from(v.summary()),
                v.timeSeries().stream().map(HourlySeriesPoint::from).toList(),
                v.slowestPairs().stream().map(PairBreakdown::from).toList(),
                v.byPerfMode().stream().map(ModeComparison::from).toList(),
                v.byBuildVersion().stream().map(BuildComparison::from).toList()
        );
    }
}
