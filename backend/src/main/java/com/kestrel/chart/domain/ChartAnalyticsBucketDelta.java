package com.kestrel.chart.domain;

import java.time.Instant;

/**
 * Mutable per-batch hourly aggregate delta merged atomically into {@code chart_perf_hourly_agg}.
 */
public final class ChartAnalyticsBucketDelta {

    private final Instant bucket;
    private final String symbol;
    private final String timeframe;
    private final String perfMode;
    private final String buildVersion;

    private long sampleCount;
    private double sampleRateWeightedSum;
    private long firstPaintCount;
    private double firstPaintSumMs;
    private final long[] firstPaintHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);

    private long firstCandlesCount;
    private double firstCandlesSumMs;
    private final long[] firstCandlesHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);

    private long apiReqCount;
    private double apiDurationSumMs;
    private final long[] apiDurationHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);
    private long apiCompactCount;
    private long apiFullCount;
    private long transferBytesSum;
    private long decodedBytesSum;

    private long cacheHitCount;
    private long cacheMissCount;

    private long coldStartCount;
    private long coldStartRefreshCount;
    private final long[] coldStartRefreshHist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);

    private final long[] reactCommitsHist = ChartPerfHistogram.empty(ChartPerfHistogram.COMMIT_RATE_BINS);
    private final long[] platformCommitsHist = ChartPerfHistogram.empty(ChartPerfHistogram.COMMIT_RATE_BINS);

    private long wsSubCountSum;
    private long wsSubSamples;
    private double wsTickMsgRateSum;
    private double wsCandleMsgRateSum;
    private long wsRateSamples;
    private final long[] wsMsgRateHist = ChartPerfHistogram.empty(ChartPerfHistogram.WS_MSG_RATE_BINS);

    private final long[] jsHeapHist = ChartPerfHistogram.empty(ChartPerfHistogram.JS_HEAP_BINS);
    private double jsHeapMaxMb;

    private long apiErrorCount;
    private long apiAbortedCount;
    private long wsReconnectCount;

    public ChartAnalyticsBucketDelta(
            Instant bucket,
            String symbol,
            String timeframe,
            String perfMode,
            String buildVersion) {
        this.bucket = bucket;
        this.symbol = symbol;
        this.timeframe = timeframe;
        this.perfMode = perfMode;
        this.buildVersion = buildVersion;
    }

    public void incrementSamples(double sampleRate) {
        this.sampleCount++;
        this.sampleRateWeightedSum += Math.max(0.0001, Math.min(1.0, sampleRate));
    }

    public void incrementSamples() {
        incrementSamples(1.0);
    }

    public void recordFirstPaint(double ms) {
        this.firstPaintCount++;
        this.firstPaintSumMs += ms;
        ChartPerfHistogram.record(this.firstPaintHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, ms);
    }

    public void recordFirstCandles(double ms) {
        this.firstCandlesCount++;
        this.firstCandlesSumMs += ms;
        ChartPerfHistogram.record(this.firstCandlesHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, ms);
    }

    public void recordApiRequest(
            double durationMs,
            String format,
            String cacheHeader,
            boolean coldStart,
            Long transferBytes,
            Long decodedBytes) {
        this.apiReqCount++;
        this.apiDurationSumMs += durationMs;
        ChartPerfHistogram.record(this.apiDurationHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, durationMs);
        if ("compact".equalsIgnoreCase(format)) {
            this.apiCompactCount++;
        } else if ("full".equalsIgnoreCase(format)) {
            this.apiFullCount++;
        }
        if ("HIT".equalsIgnoreCase(cacheHeader)) {
            this.cacheHitCount++;
        } else if ("MISS".equalsIgnoreCase(cacheHeader)) {
            this.cacheMissCount++;
        }
        if (coldStart) {
            this.coldStartCount++;
        }
        if (transferBytes != null && transferBytes >= 0) {
            this.transferBytesSum += transferBytes;
        }
        if (decodedBytes != null && decodedBytes >= 0) {
            this.decodedBytesSum += decodedBytes;
        }
    }

    public void recordColdStartRefresh(double ms) {
        this.coldStartRefreshCount++;
        ChartPerfHistogram.record(this.coldStartRefreshHist, ChartPerfHistogram.LATENCY_MS_BOUNDS, ms);
    }

    public void recordRuntimeWindow(
            Double chartCommitsPerSec,
            Double platformCommitsPerSec,
            Integer wsSubCount,
            Double wsTickRate,
            Double wsCandleRate,
            Double jsHeapMb) {
        if (chartCommitsPerSec != null) {
            ChartPerfHistogram.record(this.reactCommitsHist, ChartPerfHistogram.COMMIT_RATE_BOUNDS, chartCommitsPerSec);
        }
        if (platformCommitsPerSec != null) {
            ChartPerfHistogram.record(this.platformCommitsHist, ChartPerfHistogram.COMMIT_RATE_BOUNDS, platformCommitsPerSec);
        }
        if (wsSubCount != null && wsSubCount >= 0) {
            this.wsSubCountSum += wsSubCount;
            this.wsSubSamples++;
        }
        if (wsTickRate != null || wsCandleRate != null) {
            double tickR = wsTickRate != null ? Math.max(0.0, wsTickRate) : 0.0;
            double candleR = wsCandleRate != null ? Math.max(0.0, wsCandleRate) : 0.0;
            this.wsTickMsgRateSum += tickR;
            this.wsCandleMsgRateSum += candleR;
            this.wsRateSamples++;
            ChartPerfHistogram.record(this.wsMsgRateHist, ChartPerfHistogram.WS_MSG_RATE_BOUNDS, tickR + candleR);
        }
        if (jsHeapMb != null && jsHeapMb > 0) {
            ChartPerfHistogram.record(this.jsHeapHist, ChartPerfHistogram.JS_HEAP_MB_BOUNDS, jsHeapMb);
            if (jsHeapMb > this.jsHeapMaxMb) {
                this.jsHeapMaxMb = jsHeapMb;
            }
        }
    }

    public void recordError(String errorType) {
        if ("candle_request_failed".equals(errorType)) {
            this.apiErrorCount++;
        } else if ("candle_request_aborted".equals(errorType)) {
            this.apiAbortedCount++;
        } else if ("ws_reconnect".equals(errorType)) {
            this.wsReconnectCount++;
        }
    }

    public Instant bucket() { return bucket; }
    public String symbol() { return symbol; }
    public String timeframe() { return timeframe; }
    public String perfMode() { return perfMode; }
    public String buildVersion() { return buildVersion; }
    public long sampleCount() { return sampleCount; }
    public double sampleRateWeightedSum() { return sampleRateWeightedSum; }
    public long firstPaintCount() { return firstPaintCount; }
    public double firstPaintSumMs() { return firstPaintSumMs; }
    public long[] firstPaintHist() { return firstPaintHist; }
    public long firstCandlesCount() { return firstCandlesCount; }
    public double firstCandlesSumMs() { return firstCandlesSumMs; }
    public long[] firstCandlesHist() { return firstCandlesHist; }
    public long apiReqCount() { return apiReqCount; }
    public double apiDurationSumMs() { return apiDurationSumMs; }
    public long[] apiDurationHist() { return apiDurationHist; }
    public long apiCompactCount() { return apiCompactCount; }
    public long apiFullCount() { return apiFullCount; }
    public long transferBytesSum() { return transferBytesSum; }
    public long decodedBytesSum() { return decodedBytesSum; }
    public long cacheHitCount() { return cacheHitCount; }
    public long cacheMissCount() { return cacheMissCount; }
    public long coldStartCount() { return coldStartCount; }
    public long coldStartRefreshCount() { return coldStartRefreshCount; }
    public long[] coldStartRefreshHist() { return coldStartRefreshHist; }
    public long[] reactCommitsHist() { return reactCommitsHist; }
    public long[] platformCommitsHist() { return platformCommitsHist; }
    public long wsSubCountSum() { return wsSubCountSum; }
    public long wsSubSamples() { return wsSubSamples; }
    public double wsTickMsgRateSum() { return wsTickMsgRateSum; }
    public double wsCandleMsgRateSum() { return wsCandleMsgRateSum; }
    public long wsRateSamples() { return wsRateSamples; }
    public long[] wsMsgRateHist() { return wsMsgRateHist; }
    public long[] jsHeapHist() { return jsHeapHist; }
    public double jsHeapMaxMb() { return jsHeapMaxMb; }
    public long apiErrorCount() { return apiErrorCount; }
    public long apiAbortedCount() { return apiAbortedCount; }
    public long wsReconnectCount() { return wsReconnectCount; }
}
