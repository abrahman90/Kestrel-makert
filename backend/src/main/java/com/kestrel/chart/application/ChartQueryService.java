package com.kestrel.chart.application;

import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisCandleSeriesCache;
import com.kestrel.marketdata.collector.LiveHistoricalCandleService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Service
public class ChartQueryService {

    private final MarketDataQueryService marketDataQueryService;
    private final LiveHistoricalCandleService liveHistoricalCandleService;
    private final RedisCandleSeriesCache candleSeriesCache;

    @Autowired
    public ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            ObjectProvider<LiveHistoricalCandleService> liveHistoricalCandleServiceProvider,
            ObjectProvider<RedisCandleSeriesCache> candleSeriesCacheProvider) {
        this.marketDataQueryService = marketDataQueryService;
        this.liveHistoricalCandleService = liveHistoricalCandleServiceProvider != null
                ? liveHistoricalCandleServiceProvider.getIfAvailable()
                : null;
        this.candleSeriesCache = candleSeriesCacheProvider != null
                ? candleSeriesCacheProvider.getIfAvailable()
                : null;
    }

    public ChartQueryService(MarketDataQueryService marketDataQueryService) {
        this(marketDataQueryService, (LiveHistoricalCandleService) null, (RedisCandleSeriesCache) null);
    }

    ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            LiveHistoricalCandleService liveHistoricalCandleService) {
        this(marketDataQueryService, liveHistoricalCandleService, null);
    }

    ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            LiveHistoricalCandleService liveHistoricalCandleService,
            RedisCandleSeriesCache candleSeriesCache) {
        this.marketDataQueryService = marketDataQueryService;
        this.liveHistoricalCandleService = liveHistoricalCandleService;
        this.candleSeriesCache = candleSeriesCache;
    }

    public List<CandleView> getCandles(
            String symbol,
            Timeframe timeframe,
            Long fromEpochSeconds,
            Long toEpochSeconds,
            int limit) {
        return getCandlesWithMetadata(symbol, timeframe, fromEpochSeconds, toEpochSeconds, null, limit).candles();
    }

    public CandleSeriesResult getCandlesWithMetadata(
            String symbol,
            Timeframe timeframe,
            Long fromEpochSeconds,
            Long toEpochSeconds,
            int limit) {
        return getCandlesWithMetadata(symbol, timeframe, fromEpochSeconds, toEpochSeconds, null, limit);
    }

    /**
     * Non-blocking candle retrieval path: serves cached Redis series or indexed TimescaleDB
     * history immediately and triggers asynchronous background backfill when data is missing or stale.
     */
    public CandleSeriesResult getCandlesWithMetadata(
            String symbol,
            Timeframe timeframe,
            Long fromEpochSeconds,
            Long toEpochSeconds,
            Long beforeEpochSeconds,
            int limit) {
        boolean isLatestWindowRequest = fromEpochSeconds == null && toEpochSeconds == null && beforeEpochSeconds == null;

        List<CandleView> candles = null;
        boolean cacheHit = false;
        String cachedDataSource = null;

        if (isLatestWindowRequest && candleSeriesCache != null && limit <= RedisCandleSeriesCache.MAX_CACHED_CANDLES) {
            Optional<RedisCandleSeriesCache.CachedSeriesPayload> cached =
                    candleSeriesCache.getLatest(symbol, timeframe, limit);
            if (cached.isPresent()) {
                candles = cached.get().candles();
                cachedDataSource = cached.get().dataSource();
                cacheHit = true;
            }
        }

        if (candles == null) {
            Instant from = fromEpochSeconds != null ? Instant.ofEpochSecond(fromEpochSeconds) : null;
            Instant to = toEpochSeconds != null ? Instant.ofEpochSecond(toEpochSeconds) : null;
            Instant before = beforeEpochSeconds != null ? Instant.ofEpochSecond(beforeEpochSeconds) : null;
            candles = marketDataQueryService.getCandles(symbol, timeframe, from, to, before, limit);
        }

        String defaultSource = liveHistoricalCandleService != null
                ? liveHistoricalCandleService.expectedSourceForSymbol(symbol)
                : "simulated";
        String resolvedSource = cachedDataSource != null ? cachedDataSource : defaultSource;
        String backfillStatus = "NONE";
        boolean stale = false;

        if (isLatestWindowRequest && liveHistoricalCandleService != null) {
            var refreshCheck = liveHistoricalCandleService.inspectAndTriggerBackgroundRefreshIfNeeded(
                    symbol, timeframe, limit, candles.isEmpty());
            backfillStatus = refreshCheck.backfillStatus();
            if (refreshCheck.providerUnreachable()) {
                stale = true;
                resolvedSource = "stale";
            } else if (refreshCheck.dataSource() != null && !cacheHit) {
                resolvedSource = refreshCheck.dataSource();
            }
        }

        // Never serve cached data as live if the live quote feed is not genuinely fresh
        boolean hasFreshLiveQuote = marketDataQueryService.hasFreshLiveQuote(symbol, timeframe);
        if (cacheHit && !hasFreshLiveQuote && !"simulated".equalsIgnoreCase(defaultSource)) {
            stale = true;
            resolvedSource = "cached";
        } else if (!candles.isEmpty() && !hasFreshLiveQuote
                && !"simulated".equalsIgnoreCase(defaultSource)
                && !"unavailable".equalsIgnoreCase(resolvedSource)) {
            long latestCandleAge = Math.max(0L, Instant.now().getEpochSecond() - candles.get(candles.size() - 1).time());
            long maxFreshAge = Math.max(180L, timeframe.getDurationSeconds() * 2L);
            if (latestCandleAge > maxFreshAge) {
                stale = true;
                if (!"stale".equalsIgnoreCase(resolvedSource)) {
                    resolvedSource = "cached";
                }
            }
        }

        // Populate Redis cache from DB read when serving an uncached latest window
        if (!cacheHit && isLatestWindowRequest && candleSeriesCache != null
                && !candles.isEmpty() && limit <= RedisCandleSeriesCache.MAX_CACHED_CANDLES) {
            candleSeriesCache.putLatest(symbol, timeframe, candles, resolvedSource, limit);
        }

        Long ageSeconds = marketDataQueryService.computeQuoteAgeSeconds(symbol, candles);
        return new CandleSeriesResult(candles, stale, resolvedSource, ageSeconds, cacheHit, backfillStatus);
    }
}
