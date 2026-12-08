package com.kestrel.chart.application;

import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisCandleSeriesCache;
import com.kestrel.marketdata.collector.LiveHistoricalCandleService;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ChartQueryServiceTest {

    @Test
    void neverBlocksOnExternalProviderAndReturnsStoredCandlesImmediatelyWhenStale() {
        MarketDataQueryService marketDataQueryService = mock(MarketDataQueryService.class);
        LiveHistoricalCandleService liveHistorical = mock(LiveHistoricalCandleService.class);
        RedisCandleSeriesCache seriesCache = mock(RedisCandleSeriesCache.class);

        List<CandleView> stored = List.of(
                new CandleView(1_700_000_000L, 1.08, 1.09, 1.07, 1.085, 100.0),
                new CandleView(1_700_003_600L, 1.085, 1.092, 1.081, 1.09, 120.0)
        );

        when(seriesCache.getLatest("EUR/USD", Timeframe.H1, 300)).thenReturn(Optional.empty());
        when(marketDataQueryService.getCandles("EUR/USD", Timeframe.H1, null, null, null, 300))
                .thenReturn(stored);
        when(liveHistorical.expectedSourceForSymbol("EUR/USD")).thenReturn("biquote");
        when(liveHistorical.inspectAndTriggerBackgroundRefreshIfNeeded("EUR/USD", Timeframe.H1, 300, false))
                .thenReturn(new LiveHistoricalCandleService.NonBlockingRefreshStatus(true, "stale", "NONE"));
        when(marketDataQueryService.hasFreshLiveQuote("EUR/USD", Timeframe.H1)).thenReturn(false);
        when(marketDataQueryService.computeQuoteAgeSeconds("EUR/USD", stored)).thenReturn(420L);

        ChartQueryService service = new ChartQueryService(marketDataQueryService, liveHistorical, seriesCache);
        CandleSeriesResult result = service.getCandlesWithMetadata("EUR/USD", Timeframe.H1, null, null, 300);

        assertThat(result.candles()).hasSize(2);
        assertThat(result.stale()).isTrue();
        assertThat(result.dataSource()).isEqualTo("stale");
        assertThat(result.quoteAgeSeconds()).isEqualTo(420L);
        assertThat(result.cacheHit()).isFalse();
        verify(liveHistorical, never()).ensureFreshRealCandles(any(), any(), anyInt());
    }

    @Test
    void coldStartReturnsEmptyImmediatelyAndMarksPendingBackgroundBackfill() {
        MarketDataQueryService marketDataQueryService = mock(MarketDataQueryService.class);
        LiveHistoricalCandleService liveHistorical = mock(LiveHistoricalCandleService.class);
        RedisCandleSeriesCache seriesCache = mock(RedisCandleSeriesCache.class);

        when(seriesCache.getLatest("USD/ZAR", Timeframe.M5, 500)).thenReturn(Optional.empty());
        when(marketDataQueryService.getCandles("USD/ZAR", Timeframe.M5, null, null, null, 500))
                .thenReturn(List.of());
        when(liveHistorical.expectedSourceForSymbol("USD/ZAR")).thenReturn("biquote");
        when(liveHistorical.inspectAndTriggerBackgroundRefreshIfNeeded("USD/ZAR", Timeframe.M5, 500, true))
                .thenReturn(new LiveHistoricalCandleService.NonBlockingRefreshStatus(false, "biquote", "PENDING"));
        when(marketDataQueryService.hasFreshLiveQuote("USD/ZAR", Timeframe.M5)).thenReturn(false);

        ChartQueryService service = new ChartQueryService(marketDataQueryService, liveHistorical, seriesCache);
        CandleSeriesResult result = service.getCandlesWithMetadata("USD/ZAR", Timeframe.M5, null, null, 500);

        assertThat(result.candles()).isEmpty();
        assertThat(result.backfillStatus()).isEqualTo("PENDING");
        verify(liveHistorical).inspectAndTriggerBackgroundRefreshIfNeeded("USD/ZAR", Timeframe.M5, 500, true);
        verify(liveHistorical, never()).ensureFreshRealCandles(any(), any(), anyInt());
    }

    @Test
    void cacheHitDoesNotServeCachedDataAsLiveWhenLiveQuoteIsNotFresh() {
        MarketDataQueryService marketDataQueryService = mock(MarketDataQueryService.class);
        LiveHistoricalCandleService liveHistorical = mock(LiveHistoricalCandleService.class);
        RedisCandleSeriesCache seriesCache = mock(RedisCandleSeriesCache.class);

        List<CandleView> cachedBars = List.of(
                new CandleView(1_700_003_600L, 142.0, 144.0, 141.0, 143.5, 5000.0)
        );
        when(seriesCache.getLatest("NVDA", Timeframe.H1, 300))
                .thenReturn(Optional.of(new RedisCandleSeriesCache.CachedSeriesPayload(
                        "twelvedata", 1_700_003_700L, 300, cachedBars)));
        when(liveHistorical.expectedSourceForSymbol("NVDA")).thenReturn("twelvedata");
        when(liveHistorical.inspectAndTriggerBackgroundRefreshIfNeeded("NVDA", Timeframe.H1, 300, false))
                .thenReturn(new LiveHistoricalCandleService.NonBlockingRefreshStatus(false, "twelvedata", "NONE"));
        when(marketDataQueryService.hasFreshLiveQuote("NVDA", Timeframe.H1)).thenReturn(false);
        when(marketDataQueryService.computeQuoteAgeSeconds("NVDA", cachedBars)).thenReturn(900L);

        ChartQueryService service = new ChartQueryService(marketDataQueryService, liveHistorical, seriesCache);
        CandleSeriesResult result = service.getCandlesWithMetadata("NVDA", Timeframe.H1, null, null, 300);

        assertThat(result.cacheHit()).isTrue();
        assertThat(result.stale()).isTrue();
        assertThat(result.dataSource()).isEqualTo("cached");
        assertThat(result.quoteAgeSeconds()).isEqualTo(900L);
        verify(marketDataQueryService, never()).getCandles(any(), any(), any(), any(), any(), anyInt());
    }

    @Test
    void beforePaginationBypassesCacheAndQueriesDescendingCursorRange() {
        MarketDataQueryService marketDataQueryService = mock(MarketDataQueryService.class);
        LiveHistoricalCandleService liveHistorical = mock(LiveHistoricalCandleService.class);
        RedisCandleSeriesCache seriesCache = mock(RedisCandleSeriesCache.class);

        Instant before = Instant.ofEpochSecond(1_764_900_000L);
        List<CandleView> page = List.of(
                new CandleView(1_764_899_940L, 95100.0, 95120.0, 95090.0, 95110.0, 12.0)
        );
        when(marketDataQueryService.getCandlesWithinPlanLimit("BTC/USD", Timeframe.M1, null, null, before, 500, 5000))
                .thenReturn(new MarketDataQueryService.BoundedCandleQueryResult(page, false, 5000, null));
        when(liveHistorical.expectedSourceForSymbol("BTC/USD")).thenReturn("binance");
        when(marketDataQueryService.hasFreshLiveQuote("BTC/USD", Timeframe.M1)).thenReturn(true);
        when(marketDataQueryService.computeQuoteAgeSeconds("BTC/USD", page)).thenReturn(3L);

        ChartQueryService service = new ChartQueryService(marketDataQueryService, liveHistorical, seriesCache);
        CandleSeriesResult result = service.getCandlesWithMetadata(
                "BTC/USD", Timeframe.M1, null, null, 1_764_900_000L, 500);

        assertThat(result.candles()).hasSize(1);
        assertThat(result.cacheHit()).isFalse();
        assertThat(result.stale()).isFalse();
        verify(seriesCache, never()).getLatest(any(), any(), anyInt());
        verify(liveHistorical, never()).inspectAndTriggerBackgroundRefreshIfNeeded(any(), any(), anyInt(), anyBoolean());
    }
}
