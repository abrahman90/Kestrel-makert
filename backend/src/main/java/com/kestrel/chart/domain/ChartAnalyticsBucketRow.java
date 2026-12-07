package com.kestrel.chart.domain;

import java.time.Instant;

/**
 * Immutable row loaded from {@code chart_perf_hourly_agg}.
 */
public record ChartAnalyticsBucketRow(
        Instant bucket,
        String symbol,
        String timeframe,
        String perfMode,
        String buildVersion,
        long sampleCount,
        double sampleRateWeightedSum,
        long firstPaintCount,
        double firstPaintSumMs,
        long[] firstPaintHist,
        long firstCandlesCount,
        double firstCandlesSumMs,
        long[] firstCandlesHist,
        long apiReqCount,
        double apiDurationSumMs,
        long[] apiDurationHist,
        long apiCompactCount,
        long apiFullCount,
        long transferBytesSum,
        long decodedBytesSum,
        long cacheHitCount,
        long cacheMissCount,
        long coldStartCount,
        long coldStartRefreshCount,
        long[] coldStartRefreshHist,
        long[] reactCommitsHist,
        long[] platformCommitsHist,
        long wsSubCountSum,
        long wsSubSamples,
        double wsTickMsgRateSum,
        double wsCandleMsgRateSum,
        long wsRateSamples,
        long[] wsMsgRateHist,
        long[] jsHeapHist,
        double jsHeapMaxMb,
        long apiErrorCount,
        long apiAbortedCount,
        long wsReconnectCount
) {
}
