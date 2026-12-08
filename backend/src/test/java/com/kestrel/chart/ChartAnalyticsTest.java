package com.kestrel.chart;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.admin.api.AdminController;
import com.kestrel.chart.api.ChartController;
import com.kestrel.chart.api.ChartMetricsBatchRequest;
import com.kestrel.chart.application.CandleSeriesResult;
import com.kestrel.chart.application.ChartAnalyticsIngestCommand;
import com.kestrel.chart.application.ChartAnalyticsReportView;
import com.kestrel.chart.application.ChartAnalyticsRetentionService;
import com.kestrel.chart.application.ChartAnalyticsService;
import com.kestrel.chart.application.ChartQueryService;
import com.kestrel.chart.domain.ChartAnalyticsBucketDelta;
import com.kestrel.chart.domain.ChartAnalyticsBucketRepository;
import com.kestrel.chart.domain.ChartAnalyticsBucketRow;
import com.kestrel.chart.domain.ChartPerfHistogram;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.common.security.RequestBodySizeLimitFilter;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.access.prepost.PreAuthorize;
import tools.jackson.databind.json.JsonMapper;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ChartAnalyticsTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-06T16:30:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private static MarketDataQueryService mockKnownSymbols(String... knownSymbols) {
        Set<String> allowed = Set.of(knownSymbols);
        MarketDataQueryService md = mock(MarketDataQueryService.class);
        when(md.symbolExists(anyString())).thenAnswer(inv -> {
            String sym = inv.getArgument(0);
            return sym != null && allowed.contains(sym.trim().toUpperCase());
        });
        return md;
    }

    @Test
    void rejectsUnknownFieldsUnderBothJackson2AndJackson3() {
        String payloadWithUnknown = """
                {
                  "perfMode": "baseline",
                  "buildVersion": "1.0.0",
                  "sampleRate": 1.0,
                  "userEmail": "pii@example.com",
                  "events": [{
                    "kind": "load",
                    "ts": 1765038000000,
                    "symbol": "GBP/JPY",
                    "timeframe": "15m",
                    "apiDurationMs": 85.0
                  }]
                }
                """;

        ObjectMapper jackson2 = new ObjectMapper();
        assertThatThrownBy(() -> jackson2.readValue(payloadWithUnknown, ChartMetricsBatchRequest.class))
                .hasMessageContaining("userEmail");

        JsonMapper jackson3 = JsonMapper.builder().build();
        assertThatThrownBy(() -> jackson3.readValue(payloadWithUnknown, ChartMetricsBatchRequest.class))
                .hasMessageContaining("userEmail");

        String nestedUnknown = """
                {
                  "perfMode": "baseline",
                  "buildVersion": "1.0.0",
                  "sampleRate": 1.0,
                  "events": [{
                    "kind": "load",
                    "ts": 1765038000000,
                    "symbol": "GBP/JPY",
                    "timeframe": "15m",
                    "accessToken": "secret"
                  }]
                }
                """;
        assertThatThrownBy(() -> jackson3.readValue(nestedUnknown, ChartMetricsBatchRequest.class))
                .hasMessageContaining("accessToken");
    }

    @Test
    void ingestsValidBatchFoldsIntoHourlyAggregatesAndComputesPercentilesAndModeComparison() {
        ChartAnalyticsBucketRepository repo = mock(ChartAnalyticsBucketRepository.class);
        MarketDataQueryService md = mockKnownSymbols("GBP/JPY", "BTC/USD");
        List<ChartAnalyticsBucketDelta> captured = new ArrayList<>();
        when(repo.upsertDeltas(any())).thenAnswer(inv -> {
            Collection<ChartAnalyticsBucketDelta> deltas = inv.getArgument(0);
            captured.addAll(deltas);
            return deltas.size();
        });

        ChartAnalyticsService service = new ChartAnalyticsService(
                repo, md, new KestrelProperties(), new SimpleMeterRegistry(), FIXED_CLOCK);

        long ts = FIXED_NOW.toEpochMilli();
        ChartAnalyticsIngestCommand batch = new ChartAnalyticsIngestCommand(
                "baseline",
                "1.0.0-base",
                0.5,
                List.of(
                        new ChartAnalyticsIngestCommand.EventSample(
                                "load", ts, "GBP/JPY", "15m",
                                420.0, 1450.0, 620.0, 9200L, 42000L,
                                "full", "MISS", "NONE", 200, false, null,
                                null, null, null, null, null, null, null),
                        new ChartAnalyticsIngestCommand.EventSample(
                                "load", ts + 5_000, "GBP/JPY", "15m",
                                380.0, 1180.0, 480.0, 8900L, 41000L,
                                "full", "HIT", "NONE", 200, false, null,
                                null, null, null, null, null, null, null),
                        new ChartAnalyticsIngestCommand.EventSample(
                                "runtime_window", ts + 10_000, "GBP/JPY", "15m",
                                null, null, null, null, null,
                                null, null, null, null, null, null,
                                18.5, 24.0, 31, 22.0, 1.5, 165.0, null),
                        new ChartAnalyticsIngestCommand.EventSample(
                                "error", ts + 15_000, "GBP/JPY", "15m",
                                null, null, null, null, null,
                                null, null, null, 503, null, null,
                                null, null, null, null, null, null, "candle_request_failed")
                )
        );

        ChartAnalyticsReportView.IngestResult ingestResult = service.ingestBatch(batch);
        assertThat(ingestResult.acceptedEvents()).isEqualTo(4);
        assertThat(ingestResult.bucketsUpdated()).isEqualTo(1);
        assertThat(captured).hasSize(1);

        ChartAnalyticsBucketDelta baselineDelta = captured.get(0);
        Instant hourBucket = FIXED_NOW.truncatedTo(ChronoUnit.HOURS);

        // Build simulated DB rows for both baseline and optimized modes
        ChartAnalyticsBucketRow baselineRow = toRow(baselineDelta);
        ChartAnalyticsBucketDelta optDelta = new ChartAnalyticsBucketDelta(
                hourBucket, "GBP/JPY", "15m", "optimized", "1.1.0-opt");
        optDelta.incrementSamples(1.0);
        optDelta.recordFirstPaint(95.0);
        optDelta.recordFirstCandles(240.0);
        optDelta.recordApiRequest(55.0, "compact", "HIT", false, 3100L, 12000L);
        optDelta.recordRuntimeWindow(0.5, 3.0, 31, 20.0, 1.0, 92.0);
        ChartAnalyticsBucketRow optRow = toRow(optDelta);

        when(repo.findBuckets(any(), any(), any(), any(), any())).thenReturn(List.of(baselineRow, optRow));

        ChartAnalyticsReportView report = service.query(
                FIXED_NOW.minus(24, ChronoUnit.HOURS), FIXED_NOW, null, null, null);

        assertThat(report.percentilesApproximate()).isTrue();
        assertThat(report.summary().sampleCount()).isEqualTo(5);
        // 4 samples at 0.5 + 1 sample at 1.0 => (2.0 + 1.0) / 5 = 0.6
        assertThat(report.summary().avgSampleRate()).isCloseTo(0.6, org.assertj.core.data.Offset.offset(0.001));
        assertThat(report.summary().apiRequestCount()).isEqualTo(3);
        assertThat(report.summary().cacheHitCount()).isEqualTo(2);
        assertThat(report.summary().cacheMissCount()).isEqualTo(1);
        assertThat(report.summary().cacheHitRatio()).isCloseTo(0.6667, org.assertj.core.data.Offset.offset(0.001));
        assertThat(report.summary().firstCandlesP95Ms()).isNotNull().isGreaterThan(1000.0);
        assertThat(report.summary().jsHeapMaxMb()).isEqualTo(165.0);
        assertThat(report.summary().apiErrorCount()).isEqualTo(1);
        assertThat(report.timeSeries()).hasSize(1);
        assertThat(report.slowestPairs()).hasSize(1);
        assertThat(report.byPerfMode()).extracting(ChartAnalyticsReportView.ModeComparison::perfMode)
                .containsExactly("baseline", "optimized");
        assertThat(report.byBuildVersion()).hasSize(2);
    }

    @Test
    void computesSummaryAndTimeSeriesPercentilesFromMergedHistogramBinsAcrossTwoBuckets() {
        ChartAnalyticsBucketRepository repo = mock(ChartAnalyticsBucketRepository.class);
        MarketDataQueryService md = mockKnownSymbols("GBP/JPY", "BTC/USD");
        ChartAnalyticsService service = new ChartAnalyticsService(
                repo, md, new KestrelProperties(), new SimpleMeterRegistry(), FIXED_CLOCK);

        Instant hour1 = FIXED_NOW.minus(2, ChronoUnit.HOURS).truncatedTo(ChronoUnit.HOURS);
        Instant hour2 = FIXED_NOW.minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.HOURS);

        // Bucket 1 (hour 1): 90 fast samples at 60ms (individual bucket p95 ~ 72ms)
        ChartAnalyticsBucketDelta fastHour = new ChartAnalyticsBucketDelta(
                hour1, "GBP/JPY", "15m", "baseline", "1.0.0");
        for (int i = 0; i < 90; i++) {
            fastHour.incrementSamples(1.0);
            fastHour.recordFirstCandles(60.0);
            fastHour.recordFirstPaint(35.0);
        }

        // Bucket 2 (hour 2): 10 slow samples at 1800ms (individual bucket p95 ~ 1975ms)
        ChartAnalyticsBucketDelta slowHour = new ChartAnalyticsBucketDelta(
                hour2, "GBP/JPY", "15m", "baseline", "1.0.0");
        for (int i = 0; i < 10; i++) {
            slowHour.incrementSamples(1.0);
            slowHour.recordFirstCandles(1800.0);
            slowHour.recordFirstPaint(450.0);
        }

        when(repo.findBuckets(any(), any(), any(), any(), any()))
                .thenReturn(List.of(toRow(fastHour), toRow(slowHour)));

        ChartAnalyticsReportView report = service.query(
                FIXED_NOW.minus(24, ChronoUnit.HOURS), FIXED_NOW, null, null, null);

        // Naive average of bucket p95s would be (~72 + ~1975)/2 = ~1023ms.
        // True merged-histogram p95 across 100 samples (90 at [50,75] and 10 at [1500,2000])
        // lands at rank 95 (5th sample inside the 10-sample [1500,2000] bin) => 1750ms!
        assertThat(report.summary().firstCandlesP50Ms()).isBetween(50.0, 75.0);
        assertThat(report.summary().firstCandlesP95Ms()).isBetween(1500.0, 2000.0);
        assertThat(report.timeSeries()).hasSize(2);
        assertThat(report.timeSeries().get(0).firstCandlesP95Ms()).isBetween(50.0, 75.0);
        assertThat(report.timeSeries().get(1).firstCandlesP95Ms()).isBetween(1500.0, 2000.0);

        // Also verify same-hour merging across two symbols in timeSeries:
        // 90 fast GBP/JPY + 10 slow BTC/USD in the SAME hour -> timeSeries p95 must be in [1500,2000]
        ChartAnalyticsBucketDelta sameHourSlow = new ChartAnalyticsBucketDelta(
                hour1, "BTC/USD", "15m", "baseline", "1.0.0");
        for (int i = 0; i < 10; i++) {
            sameHourSlow.incrementSamples(1.0);
            sameHourSlow.recordFirstCandles(1800.0);
        }
        when(repo.findBuckets(any(), any(), any(), any(), any()))
                .thenReturn(List.of(toRow(fastHour), toRow(sameHourSlow)));
        ChartAnalyticsReportView sameHourReport = service.query(
                FIXED_NOW.minus(24, ChronoUnit.HOURS), FIXED_NOW, null, null, null);
        assertThat(sameHourReport.timeSeries()).hasSize(1);
        assertThat(sameHourReport.timeSeries().get(0).firstCandlesP95Ms()).isBetween(1500.0, 2000.0);
    }

    @Test
    void rejectsUnknownSymbolInvalidTimeframeBuildVersionRegexAndDistinctBuildVersionCap() {
        ChartAnalyticsBucketRepository repo = mock(ChartAnalyticsBucketRepository.class);
        MarketDataQueryService md = mockKnownSymbols("BTC/USD", "GBP/JPY");
        KestrelProperties props = new KestrelProperties();
        props.getAnalytics().setMaxDistinctBuildVersions(2);
        ChartAnalyticsService service = new ChartAnalyticsService(
                repo, md, props, new SimpleMeterRegistry(), FIXED_CLOCK);

        // 1. Unknown symbol rejected
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "1.0.0", 1.0, List.of(sample("FAKE/PAIR", "15m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("Unknown symbol");

        // 2. Unknown timeframe outside the 9 known values rejected
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "1.0.0", 1.0, List.of(sample("BTC/USD", "2m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("Unsupported timeframe");

        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "1.0.0", 1.0, List.of(sample("BTC/USD", "ALL")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("Unsupported timeframe");

        // 3. Invalid buildVersion regex & >32 chars rejected
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "bad version!@#", 1.0, List.of(sample("BTC/USD", "1m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("buildVersion");

        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "v123456789012345678901234567890123", 1.0, List.of(sample("BTC/USD", "1m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("buildVersion");

        // 4. Distinct buildVersion cap enforced
        when(repo.existsBuildVersion("3.0.0")).thenReturn(false);
        when(repo.countDistinctBuildVersions()).thenReturn(2);
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "3.0.0", 1.0, List.of(sample("BTC/USD", "1m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("buildVersion");

        // Existing buildVersion still allowed even when at cap
        when(repo.existsBuildVersion("1.0.0")).thenReturn(true);
        when(repo.upsertDeltas(any())).thenReturn(1);
        assertThat(service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "1.0.0", 1.0, List.of(sample("BTC/USD", "1m")))).acceptedEvents())
                .isEqualTo(1);

        // 5. Invalid sampleRate rejected
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "1.0.0", 0.0, List.of(sample("BTC/USD", "1m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("sampleRate");
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "baseline", "1.0.0", 1.5, List.of(sample("BTC/USD", "1m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("sampleRate");
    }

    @Test
    void rejectsOversizedBatchesAndInvalidPerfMode() {
        ChartAnalyticsBucketRepository repo = mock(ChartAnalyticsBucketRepository.class);
        MarketDataQueryService md = mockKnownSymbols("BTC/USD");
        ChartAnalyticsService service = new ChartAnalyticsService(
                repo, md, new KestrelProperties(), new SimpleMeterRegistry(), FIXED_CLOCK);

        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand(
                "unknown_mode", "1.0", 1.0, List.of(sample("BTC/USD", "1m")))))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("perfMode");

        List<ChartAnalyticsIngestCommand.EventSample> tooMany = new ArrayList<>();
        for (int i = 0; i < 51; i++) {
            tooMany.add(sample("BTC/USD", "1m"));
        }
        assertThatThrownBy(() -> service.ingestBatch(new ChartAnalyticsIngestCommand("baseline", "1.0", 1.0, tooMany)))
                .isInstanceOf(KestrelException.class)
                .hasMessageContaining("at most 50");
    }

    @Test
    void enforcesRateLimitAndBodySizeCapOnAnalyticsIngestEndpoint() throws Exception {
        KestrelProperties props = new KestrelProperties();
        props.getRateLimit().setAnalyticsRequestsPerMinute(2);
        props.getRequestLimits().setMaxAnalyticsBodyBytes(1024L);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

        // 1. Body size limit -> 413
        RequestBodySizeLimitFilter sizeFilter = new RequestBodySizeLimitFilter(props, mapper);
        MockHttpServletRequest oversizedReq = new MockHttpServletRequest("POST", "/api/v1/analytics/chart-metrics");
        oversizedReq.setContent(new byte[2048]);
        MockHttpServletResponse oversizedRes = new MockHttpServletResponse();
        sizeFilter.doFilter(oversizedReq, oversizedRes, new MockFilterChain());
        assertThat(oversizedRes.getStatus()).isEqualTo(413);

        // 2. Rate limit -> 3rd request within minute returns 429
        RateLimitFilter rateFilter = new RateLimitFilter(props, mapper);
        for (int i = 0; i < 2; i++) {
            MockHttpServletRequest okReq = new MockHttpServletRequest("POST", "/api/v1/analytics/chart-metrics");
            okReq.setRemoteAddr("10.0.0.42");
            MockHttpServletResponse okRes = new MockHttpServletResponse();
            rateFilter.doFilter(okReq, okRes, new MockFilterChain());
            assertThat(okRes.getStatus()).isEqualTo(200);
        }
        MockHttpServletRequest throttledReq = new MockHttpServletRequest("POST", "/api/v1/analytics/chart-metrics");
        throttledReq.setRemoteAddr("10.0.0.42");
        MockHttpServletResponse throttledRes = new MockHttpServletResponse();
        rateFilter.doFilter(throttledReq, throttledRes, new MockFilterChain());
        assertThat(throttledRes.getStatus()).isEqualTo(429);
    }

    @Test
    void retentionPrunerDeletesRowsOlderThanConfiguredRetentionDays() {
        ChartAnalyticsBucketRepository repo = mock(ChartAnalyticsBucketRepository.class);
        when(repo.deleteOlderThan(any())).thenReturn(14);
        KestrelProperties props = new KestrelProperties();
        props.getAnalytics().setRetentionDays(30);

        ChartAnalyticsRetentionService retention = new ChartAnalyticsRetentionService(repo, props);
        int deleted = retention.pruneExpiredBuckets(FIXED_CLOCK);

        assertThat(deleted).isEqualTo(14);
        ArgumentCaptor<Instant> cutoffCaptor = ArgumentCaptor.forClass(Instant.class);
        verify(repo).deleteOlderThan(cutoffCaptor.capture());
        assertThat(cutoffCaptor.getValue())
                .isEqualTo(FIXED_NOW.minus(30, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS));
    }

    @Test
    void chartControllerRecordsMicrometerLatencySizeCacheAndColdStartMetrics() {
        ChartQueryService queryService = mock(ChartQueryService.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        @SuppressWarnings("unchecked")
        ObjectProvider<MeterRegistry> registryProvider = mock(ObjectProvider.class);
        when(registryProvider.getIfAvailable(any())).thenReturn(registry);

        when(queryService.getCandlesWithMetadata(eq("GBP/JPY"), eq(Timeframe.M15), any(), any(), any(), anyInt(), anyInt()))
                .thenReturn(new CandleSeriesResult(
                        List.of(new CandleView(1765030000L, 208.1, 208.4, 208.0, 208.3, 120.0)),
                        false, "biquote", 2L, true, "NONE"));
        when(queryService.getCandlesWithMetadata(eq("NEW/USD"), eq(Timeframe.M1), any(), any(), any(), anyInt(), anyInt()))
                .thenReturn(new CandleSeriesResult(List.of(), false, "biquote", null, false, "PENDING"));

        ChartController controller = new ChartController(queryService, registryProvider);
        controller.getCandles("GBP/JPY", "15m", null, null, null, null, 500, "compact");
        controller.getCandles("NEW/USD", "1m", null, null, null, null, 500, "full");

        assertThat(registry.find("kestrel.candles.api.duration").tag("timeframe", "15m").tag("format", "compact").timer())
                .isNotNull()
                .satisfies(t -> assertThat(t.count()).isEqualTo(1));
        assertThat(registry.find("kestrel.candles.api.response.bytes").tag("timeframe", "15m").tag("format", "compact").summary())
                .isNotNull()
                .satisfies(s -> assertThat(s.totalAmount()).isGreaterThan(0));
        assertThat(registry.find("kestrel.candles.cache").tag("timeframe", "15m").tag("result", "hit").counter().count())
                .isEqualTo(1.0);
        assertThat(registry.find("kestrel.candles.cache").tag("timeframe", "1m").tag("result", "miss").counter().count())
                .isEqualTo(1.0);
        assertThat(registry.find("kestrel.candles.cold_start").tag("timeframe", "1m").counter().count())
                .isEqualTo(1.0);
    }

    @Test
    void adminChartAnalyticsEndpointRequiresRoleAdmin() {
        PreAuthorize preAuth = AdminController.class.getAnnotation(PreAuthorize.class);
        assertThat(preAuth).isNotNull();
        assertThat(preAuth.value()).isEqualTo("hasRole('ADMIN')");
    }

    @Test
    void histogramPercentilesAreMonotonicAndAccurate() {
        long[] hist = ChartPerfHistogram.empty(ChartPerfHistogram.LATENCY_BINS);
        for (int i = 0; i < 90; i++) {
            ChartPerfHistogram.record(hist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 80.0);
        }
        for (int i = 0; i < 10; i++) {
            ChartPerfHistogram.record(hist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 1800.0);
        }
        Double p50 = ChartPerfHistogram.percentile(hist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.50);
        Double p95 = ChartPerfHistogram.percentile(hist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.95);
        Double p99 = ChartPerfHistogram.percentile(hist, ChartPerfHistogram.LATENCY_MS_BOUNDS, 0.99);

        assertThat(p50).isBetween(75.0, 100.0);
        assertThat(p95).isBetween(1500.0, 2000.0);
        assertThat(p99).isBetween(p95, 2000.0);
    }

    private static ChartAnalyticsIngestCommand.EventSample sample(String symbol, String timeframe) {
        return new ChartAnalyticsIngestCommand.EventSample(
                "load", FIXED_NOW.toEpochMilli(), symbol, timeframe,
                40.0, 120.0, 20.0, 2048L, 8192L, "compact", "HIT", "NONE", 200, false, null,
                null, null, null, null, null, null, null);
    }

    private static ChartAnalyticsBucketRow toRow(ChartAnalyticsBucketDelta d) {
        return new ChartAnalyticsBucketRow(
                d.bucket(), d.symbol(), d.timeframe(), d.perfMode(), d.buildVersion(),
                d.sampleCount(), d.sampleRateWeightedSum(),
                d.firstPaintCount(), d.firstPaintSumMs(), d.firstPaintHist().clone(),
                d.firstCandlesCount(), d.firstCandlesSumMs(), d.firstCandlesHist().clone(),
                d.apiReqCount(), d.apiDurationSumMs(), d.apiDurationHist().clone(),
                d.apiCompactCount(), d.apiFullCount(), d.transferBytesSum(), d.decodedBytesSum(),
                d.cacheHitCount(), d.cacheMissCount(),
                d.coldStartCount(), d.coldStartRefreshCount(), d.coldStartRefreshHist().clone(),
                d.reactCommitsHist().clone(), d.platformCommitsHist().clone(),
                d.wsSubCountSum(), d.wsSubSamples(), d.wsTickMsgRateSum(), d.wsCandleMsgRateSum(),
                d.wsRateSamples(), d.wsMsgRateHist().clone(),
                d.jsHeapHist().clone(), d.jsHeapMaxMb(),
                d.apiErrorCount(), d.apiAbortedCount(), d.wsReconnectCount()
        );
    }
}
