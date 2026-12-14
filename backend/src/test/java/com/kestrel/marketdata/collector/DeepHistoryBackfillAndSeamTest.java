package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBackfillStateRepository;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.kafka.KafkaConsumerLagMetrics;
import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Covers:
 * - Binance endTime paging with exponential backoff + timeout retries
 * - Provider opt-in defaults (Binance ON, Twelve Data & Biquote OFF by default)
 * - Backfill backpressure pausing on high Kafka lag or Hikari pool usage
 * - Upsert-only refresh + REST/tick-built forming bar seam reconciliation (no gap/jump)
 * - CandleRetentionService 5,000-bar safety protection
 */
class DeepHistoryBackfillAndSeamTest {

    private static SymbolEntity btcSymbol() {
        return SymbolEntity.builder()
                .id(10L)
                .symbol("BTC/USD")
                .name("Bitcoin")
                .exchange("BINANCE")
                .assetClass(AssetClass.CRYPTO)
                .sector("Crypto")
                .priceScale(2)
                .active(true)
                .build();
    }

    @Test
    @SuppressWarnings("unchecked")
    void binanceRestClientPagesWithEndTimeAndRetriesTimeoutsWithBackoff() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getBinance().setRestBaseUrl("https://data-api.binance.vision");
        props.getMarketdata().getDeepBackfill().setBinanceMaxRetries(3);
        props.getMarketdata().getDeepBackfill().setBinanceRetryBackoffMs(50);

        List<String> requestedUrls = new ArrayList<>();
        List<Long> sleptMs = new ArrayList<>();
        AtomicInteger callNum = new AtomicInteger(0);

        long endTimeMs = Instant.parse("2026-06-01T10:00:00Z").toEpochMilli();
        String jsonBody = "[[" + (endTimeMs - 120_000L) + ",\"60000.00\",\"60100.00\",\"59900.00\",\"60050.00\",\"12.5\"],"
                + "[" + (endTimeMs - 60_000L) + ",\"60050.00\",\"60200.00\",\"60000.00\",\"60150.00\",\"8.0\"]]";

        BinanceRestClient.HttpSender sender = (HttpRequest req) -> {
            requestedUrls.add(req.uri().toString());
            int n = callNum.incrementAndGet();
            if (n <= 2) {
                throw new HttpTimeoutException("simulated timeout #" + n);
            }
            HttpResponse<String> resp = mock(HttpResponse.class);
            when(resp.statusCode()).thenReturn(200);
            when(resp.body()).thenReturn(jsonBody);
            return resp;
        };

        BinanceRestClient client = new BinanceRestClient(props, new ObjectMapper(), sender, sleptMs::add);
        BinanceRestClient.KlineFetchOutcome outcome =
                client.fetchKlinesBeforeWithOutcome(btcSymbol(), Timeframe.M1, 1000, endTimeMs);

        assertThat(outcome.providerReachable()).isTrue();
        assertThat(outcome.candles()).hasSize(2);
        assertThat(requestedUrls).hasSize(3);
        assertThat(requestedUrls.get(0)).contains("endTime=" + endTimeMs).contains("limit=1000");
        assertThat(sleptMs).hasSize(2);
        // Second backoff should generally exceed first base (50ms -> 100ms + jitter)
        assertThat(sleptMs.get(0)).isGreaterThanOrEqualTo(50L);
    }

    @Test
    void deepBackfillProviderOptInDefaultsBinanceOnAndTwelveDataBiquoteOff() {
        KestrelProperties props = new KestrelProperties();
        DeepHistoryBackfillService service = new DeepHistoryBackfillService(
                props,
                mock(SymbolRepository.class),
                mock(CandleReadRepository.class),
                mock(CandleBatchWriter.class),
                mock(CandleBackfillStateRepository.class),
                mock(MarketDataQueryService.class),
                mock(BinanceRestClient.class),
                mock(TwelveDataClient.class),
                mock(BiquoteClient.class),
                null,
                null,
                null,
                Clock.systemUTC(),
                ms -> {});

        assertThat(service.isProviderEnabledForDeepBackfill("binance")).isTrue();
        assertThat(service.isProviderEnabledForDeepBackfill("twelvedata")).isFalse();
        assertThat(service.isProviderEnabledForDeepBackfill("biquote")).isFalse();

        props.getMarketdata().getDeepBackfill().setTwelveDataEnabled(true);
        props.getMarketdata().getDeepBackfill().setBiquoteEnabled(true);
        assertThat(service.isProviderEnabledForDeepBackfill("twelvedata")).isTrue();
        assertThat(service.isProviderEnabledForDeepBackfill("biquote")).isTrue();
    }

    @Test
    void forexAndCommoditiesRouteDeepBackfillToTwelveDataWhenOptedInWhileCryptoStaysOnBinance() {
        KestrelProperties props = new KestrelProperties();
        BinanceRestClient binance = mock(BinanceRestClient.class);
        TwelveDataClient twelveData = mock(TwelveDataClient.class);
        BiquoteClient biquote = mock(BiquoteClient.class);

        when(binance.supportsSymbol("BTC/USD")).thenReturn(true);
        when(biquote.isConfigured()).thenReturn(true);
        when(biquote.supportsSymbol("GBP/USD")).thenReturn(true);
        when(biquote.supportsSymbol("XAU/USD")).thenReturn(true);
        when(twelveData.isConfigured()).thenReturn(true);
        when(twelveData.isSymbolUnsupported(anyString())).thenReturn(false);

        DeepHistoryBackfillService service = new DeepHistoryBackfillService(
                props,
                mock(SymbolRepository.class),
                mock(CandleReadRepository.class),
                mock(CandleBatchWriter.class),
                mock(CandleBackfillStateRepository.class),
                mock(MarketDataQueryService.class),
                binance,
                twelveData,
                biquote,
                null,
                null,
                null,
                Clock.systemUTC(),
                ms -> {});

        // Default (opt-in OFF): GBP/USD & XAU/USD stay on biquote and deep backfill is disabled
        assertThat(service.resolveProviderForSymbol("BTC/USD")).isEqualTo("binance");
        assertThat(service.resolveProviderForSymbol("GBP/USD")).isEqualTo("biquote");
        assertThat(service.resolveProviderForSymbol("XAU/USD")).isEqualTo("biquote");
        assertThat(service.isDeepBackfillEnabledForSymbol("GBP/USD")).isFalse();

        // Opt-in ON: GBP/USD & XAU/USD route deep history to Twelve Data (supports 5000-bar end_date paging)
        props.getMarketdata().getDeepBackfill().setTwelveDataEnabled(true);
        assertThat(service.resolveProviderForSymbol("BTC/USD")).isEqualTo("binance");
        assertThat(service.resolveProviderForSymbol("GBP/USD")).isEqualTo("twelvedata");
        assertThat(service.resolveProviderForSymbol("XAU/USD")).isEqualTo("twelvedata");
        assertThat(service.isDeepBackfillEnabledForSymbol("GBP/USD")).isTrue();
        assertThat(service.isDeepBackfillEnabledForSymbol("XAU/USD")).isTrue();
    }

    @Test
    void deepBackfillWorkerPausesOnHighKafkaLagAndHighHikariPoolUsage() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getDeepBackfill().setMaxKafkaLag(500);
        props.getMarketdata().getDeepBackfill().setMaxPoolUsageRatio(0.70);

        KafkaConsumerLagMetrics lagMetrics = mock(KafkaConsumerLagMetrics.class);
        HikariDataSource hikari = mock(HikariDataSource.class);
        HikariPoolMXBean poolBean = mock(HikariPoolMXBean.class);
        when(hikari.getHikariPoolMXBean()).thenReturn(poolBean);
        when(hikari.getMaximumPoolSize()).thenReturn(20);

        DeepHistoryBackfillService service = new DeepHistoryBackfillService(
                props,
                mock(SymbolRepository.class),
                mock(CandleReadRepository.class),
                mock(CandleBatchWriter.class),
                mock(CandleBackfillStateRepository.class),
                mock(MarketDataQueryService.class),
                mock(BinanceRestClient.class),
                mock(TwelveDataClient.class),
                null,
                null,
                lagMetrics,
                hikari,
                Clock.fixed(Instant.parse("2026-06-01T00:00:00Z"), ZoneOffset.UTC),
                ms -> {});

        // Normal load -> not paused
        when(lagMetrics.computeMaxLag()).thenReturn(100.0);
        when(poolBean.getActiveConnections()).thenReturn(5);
        assertThat(service.isBackpressureActive()).isFalse();

        // High Kafka lag -> paused
        when(lagMetrics.computeMaxLag()).thenReturn(900.0);
        assertThat(service.isBackpressureActive()).isTrue();

        // Low Kafka lag, high Hikari pool usage (15/20 = 75% >= 70%) -> paused
        when(lagMetrics.computeMaxLag()).thenReturn(50.0);
        when(poolBean.getActiveConnections()).thenReturn(15);
        assertThat(service.isBackpressureActive()).isTrue();
    }

    @Test
    void liveHistoricalRefreshUpsertsOnlyAndPreservesLiveFormingBarSeamWithoutJump() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("binance");

        SymbolEntity btc = btcSymbol();
        SymbolRepository symRepo = mock(SymbolRepository.class);
        CandleBatchWriter writer = mock(CandleBatchWriter.class);
        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        MarketDataQueryService mdQuery = mock(MarketDataQueryService.class);
        BinanceRestClient binance = mock(BinanceRestClient.class);
        TwelveDataClient twelveData = mock(TwelveDataClient.class);
        OhlcAggregator aggregator = mock(OhlcAggregator.class);

        Instant t0 = Instant.parse("2026-06-01T12:00:00Z");
        Instant t1 = Instant.parse("2026-06-01T12:01:00Z");

        // REST returns t0 (closed) and t1 (slightly older forming snapshot with close=60100, high=60110)
        List<CandleBatchWriter.CandleRow> restRows = List.of(
                new CandleBatchWriter.CandleRow(10L, Timeframe.M1, t0,
                        new BigDecimal("60000"), new BigDecimal("60050"), new BigDecimal("59950"), new BigDecimal("60020"), new BigDecimal("10")),
                new CandleBatchWriter.CandleRow(10L, Timeframe.M1, t1,
                        new BigDecimal("60020"), new BigDecimal("60110"), new BigDecimal("60010"), new BigDecimal("60100"), new BigDecimal("5"))
        );

        // Live tick-built forming bar for t1 has already moved higher (high=60250, close=60220, vol=14)
        CandleUpdateEvent liveForming = new CandleUpdateEvent(
                10L, "BTC/USD", Timeframe.M1, t1.getEpochSecond(),
                new BigDecimal("60025"), new BigDecimal("60250"), new BigDecimal("59990"), new BigDecimal("60220"),
                new BigDecimal("14"), false);
        when(aggregator.getFormingCandle("BTC/USD", Timeframe.M1)).thenReturn(Optional.of(liveForming));

        when(symRepo.findBySymbol("BTC/USD")).thenReturn(Optional.of(btc));
        when(binance.supportsSymbol("BTC/USD")).thenReturn(true);
        when(binance.fetchKlinesWithOutcome(eq(btc), eq(Timeframe.M1), anyInt()))
                .thenReturn(new BinanceRestClient.KlineFetchOutcome(restRows, true, "OK"));

        LiveHistoricalCandleService svc = new LiveHistoricalCandleService(
                props, symRepo, writer, quoteStore, mdQuery, binance, twelveData,
                providerOf(null), providerOf(aggregator));

        LiveHistoricalCandleService.RefreshResult res = svc.ensureFreshRealCandles("BTC/USD", Timeframe.M1, 500);
        assertThat(res.fresh()).isTrue();
        assertThat(res.dataSource()).isEqualTo("binance");

        // Must NEVER call destructive replaceSeries; must upsertBatch with reconciled forming bar seam
        verify(writer, never()).replaceSeries(anyLong(), any(), any());
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<CandleBatchWriter.CandleRow>> batchCaptor = ArgumentCaptor.forClass(List.class);
        verify(writer).upsertBatch(batchCaptor.capture());

        List<CandleBatchWriter.CandleRow> saved = batchCaptor.getValue();
        assertThat(saved).hasSize(2);
        CandleBatchWriter.CandleRow seam = saved.get(1);
        assertThat(seam.openTime()).isEqualTo(t1);
        assertThat(seam.open()).isEqualByComparingTo("60020");  // authoritative REST open
        assertThat(seam.high()).isEqualByComparingTo("60250");  // merged max(REST, live)
        assertThat(seam.low()).isEqualByComparingTo("59990");   // merged min(REST, live)
        assertThat(seam.close()).isEqualByComparingTo("60220"); // live close preserved without jump
        assertThat(seam.volume()).isEqualByComparingTo("14");   // max volume preserved
    }

    @Test
    void candleRetentionServiceProtectsPlanDepthAndOnlyPrunesOldOneMinuteBars() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setRetentionDays1m(2); // dangerously small configured value -> floored to 30
        props.getPlans().getFree().setMaxHistoryBars(5000);
        props.getPlans().getPro().setMaxHistoryBars(20000);

        when(jdbc.update(anyString(), any(), any())).thenReturn(0);

        CandleRetentionService retention = new CandleRetentionService(jdbc, props);
        retention.pruneOldOneMinuteCandles();

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object> offsetCaptor = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(sqlCaptor.capture(), any(), offsetCaptor.capture());

        assertThat(sqlCaptor.getValue()).contains("c.timeframe = '1m'").contains("OFFSET ? LIMIT 1");
        assertThat(offsetCaptor.getValue()).isEqualTo(19_999);
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> providerOf(T instance) {
        ObjectProvider<T> p = mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(instance);
        return p;
    }
}
