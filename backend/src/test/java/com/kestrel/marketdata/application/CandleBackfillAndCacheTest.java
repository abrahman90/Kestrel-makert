package com.kestrel.marketdata.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.chart.api.ChartController;
import com.kestrel.chart.application.CandleSeriesResult;
import com.kestrel.chart.application.ChartQueryService;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.collector.HistoricalCandleBackfillService;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.GZIPOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CandleBackfillAndCacheTest {

    @Test
    void backfillDepthDecreasesMonotonicallyWithHigherTimeframes() {
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.M1)).isEqualTo(1500);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.M5)).isEqualTo(1000);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.M15)).isEqualTo(720);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.M30)).isEqualTo(500);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.H1)).isEqualTo(400);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.H4)).isEqualTo(300);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.D1)).isEqualTo(250);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.W1)).isEqualTo(156);
        assertThat(HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.MO1)).isEqualTo(60);

        Timeframe[] ordered = Timeframe.values();
        for (int i = 0; i < ordered.length - 1; i++) {
            assertThat(HistoricalCandleBackfillService.recommendedDepthFor(ordered[i]))
                    .isGreaterThan(HistoricalCandleBackfillService.recommendedDepthFor(ordered[i + 1]));
        }
    }

    @Test
    void candleBatchWriterReportsRealPerTimeframeCountsFromDatabaseInsteadOfUpsertCounter() throws Exception {
        JdbcTemplate jdbcTemplate = mock(JdbcTemplate.class);
        Map<String, Long> fakeDbCounts = Map.of(
                "1m", 45000L,
                "5m", 30000L,
                "1h", 12000L,
                "1D", 7500L
        );
        doAnswer(inv -> {
            RowCallbackHandler handler = inv.getArgument(1);
            for (Map.Entry<String, Long> e : fakeDbCounts.entrySet()) {
                ResultSet rs = mock(ResultSet.class);
                when(rs.getString("timeframe")).thenReturn(e.getKey());
                when(rs.getLong("cnt")).thenReturn(e.getValue());
                handler.processRow(rs);
            }
            return null;
        }).when(jdbcTemplate).query(anyString(), any(RowCallbackHandler.class));

        CandleBatchWriter writer = new CandleBatchWriter(jdbcTemplate);
        Map<String, Long> counts = writer.getApproxCandleCountsByTimeframe();

        assertThat(counts.get("1m")).isEqualTo(45000L);
        assertThat(counts.get("5m")).isEqualTo(30000L);
        assertThat(counts.get("1h")).isEqualTo(12000L);
        assertThat(counts.get("1D")).isEqualTo(7500L);
        assertThat(counts.get("1M")).isZero();
    }

    @SuppressWarnings("unchecked")
    @Test
    void redisCandleSeriesCacheUpdatesOnClosedCandleWithTimeframeTtl() {
        Map<String, String> redisStore = new ConcurrentHashMap<>();
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        doAnswer(inv -> {
            redisStore.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(valueOps.get(anyString())).thenAnswer(inv -> redisStore.get(inv.getArgument(0, String.class)));

        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenReturn(valueOps);
        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(redis);

        Clock fixedClock = Clock.fixed(Instant.ofEpochSecond(1_764_900_120L), ZoneOffset.UTC);
        RedisCandleSeriesCache cache = new RedisCandleSeriesCache(
                provider, new ObjectMapper(), new RedisResilienceGuard(new KestrelProperties()), fixedClock);

        List<CandleView> initial = List.of(
                new CandleView(1_764_900_000L, 100.0, 101.0, 99.5, 100.5, 10.0),
                new CandleView(1_764_900_060L, 100.5, 102.0, 100.0, 101.8, 15.0)
        );
        cache.putLatest("BTC/USD", Timeframe.M1, initial, "binance", 500);

        // Append newly closed 1m candle
        cache.onCandleClosed(new CandleUpdateEvent(
                1L, "BTC/USD", Timeframe.M1, 1_764_900_120L,
                new BigDecimal("101.8"), new BigDecimal("103.0"), new BigDecimal("101.5"), new BigDecimal("102.6"),
                new BigDecimal("22.0"), true
        ));

        var cached = cache.getLatest("BTC/USD", Timeframe.M1, 500).orElseThrow();
        assertThat(cached.candles()).hasSize(3);
        assertThat(cached.candles().get(2).time()).isEqualTo(1_764_900_120L);
        assertThat(cached.candles().get(2).close()).isEqualTo(102.6);
        verify(valueOps, times(2)).set(eq("candles:latest:BTC/USD:1m"), anyString(), eq(Duration.ofSeconds(60)));
    }

    @Test
    void chartControllerSupportsCompactFormatTfAliasBeforeCursorAndReducesPayloadSize() throws Exception {
        List<CandleView> bars = new ArrayList<>(500);
        for (int i = 0; i < 500; i++) {
            bars.add(new CandleView(1_764_900_000L + i * 60L, 208.175, 208.245, 208.110, 208.215, 1245.5));
        }

        ChartQueryService chartQueryService = mock(ChartQueryService.class);
        when(chartQueryService.getCandlesWithMetadata("BTC/USD", Timeframe.M1, null, null, null, 500, 5000))
                .thenReturn(new CandleSeriesResult(bars, false, "binance", 1L, true, "NONE"));
        when(chartQueryService.getCandlesWithMetadata("BTC/USD", Timeframe.M1, null, null, 1_764_900_000L, 500, 5000))
                .thenReturn(new CandleSeriesResult(bars, false, "binance", 1L, false, "NONE"));

        ChartController controller = new ChartController(chartQueryService);
        ObjectMapper mapper = new ObjectMapper();

        ResponseEntity<?> fullRes = controller.getCandles("BTC/USD", "1m", null, null, null, null, 500, "full");
        ResponseEntity<?> compactRes = controller.getCandles("BTC/USD", null, "1m", null, null, 1_764_900_000L, 500, "compact");

        assertThat(fullRes.getHeaders().getFirst("X-Kestrel-Cache")).isEqualTo("HIT");
        assertThat(fullRes.getHeaders().getFirst("X-Kestrel-Backfill-Status")).isEqualTo("NONE");
        assertThat(compactRes.getHeaders().getFirst("X-Kestrel-Cache")).isEqualTo("MISS");

        byte[] fullBytes = mapper.writeValueAsBytes(fullRes.getBody());
        byte[] compactBytes = mapper.writeValueAsBytes(compactRes.getBody());
        byte[] compactGzip = gzip(compactBytes);

        assertThat(compactBytes.length).isLessThan(fullBytes.length / 2);
        assertThat(compactGzip.length).isLessThan(compactBytes.length / 4);
    }

    private static byte[] gzip(byte[] raw) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
            gz.write(raw);
        }
        return out.toByteArray();
    }
}
