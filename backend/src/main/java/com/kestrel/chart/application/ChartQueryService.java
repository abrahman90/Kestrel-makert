package com.kestrel.chart.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.common.util.UserPlan;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisCandleSeriesCache;
import com.kestrel.marketdata.collector.DeepHistoryBackfillService;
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
    private final DeepHistoryBackfillService deepHistoryBackfillService;
    private final KestrelProperties properties;

    @Autowired
    public ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            ObjectProvider<LiveHistoricalCandleService> liveHistoricalCandleServiceProvider,
            ObjectProvider<RedisCandleSeriesCache> candleSeriesCacheProvider,
            ObjectProvider<DeepHistoryBackfillService> deepHistoryBackfillServiceProvider,
            ObjectProvider<KestrelProperties> propertiesProvider) {
        this.marketDataQueryService = marketDataQueryService;
        this.liveHistoricalCandleService = liveHistoricalCandleServiceProvider != null
                ? liveHistoricalCandleServiceProvider.getIfAvailable()
                : null;
        this.candleSeriesCache = candleSeriesCacheProvider != null
                ? candleSeriesCacheProvider.getIfAvailable()
                : null;
        this.deepHistoryBackfillService = deepHistoryBackfillServiceProvider != null
                ? deepHistoryBackfillServiceProvider.getIfAvailable()
                : null;
        this.properties = propertiesProvider != null
                ? propertiesProvider.getIfAvailable(KestrelProperties::new)
                : new KestrelProperties();
    }

    public ChartQueryService(MarketDataQueryService marketDataQueryService) {
        this(marketDataQueryService, null, null, null, new KestrelProperties());
    }

    ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            LiveHistoricalCandleService liveHistoricalCandleService) {
        this(marketDataQueryService, liveHistoricalCandleService, null, null, new KestrelProperties());
    }

    ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            LiveHistoricalCandleService liveHistoricalCandleService,
            RedisCandleSeriesCache candleSeriesCache) {
        this(marketDataQueryService, liveHistoricalCandleService, candleSeriesCache, null, new KestrelProperties());
    }

    ChartQueryService(
            MarketDataQueryService marketDataQueryService,
            LiveHistoricalCandleService liveHistoricalCandleService,
            RedisCandleSeriesCache candleSeriesCache,
            DeepHistoryBackfillService deepHistoryBackfillService,
            KestrelProperties properties) {
        this.marketDataQueryService = marketDataQueryService;
        this.liveHistoricalCandleService = liveHistoricalCandleService;
        this.candleSeriesCache = candleSeriesCache;
        this.deepHistoryBackfillService = deepHistoryBackfillService;
        this.properties = properties != null ? properties : new KestrelProperties();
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

    public CandleSeriesResult getCandlesWithMetadata(
            String symbol,
            Timeframe timeframe,
            Long fromEpochSeconds,
            Long toEpochSeconds,
            Long beforeEpochSeconds,
            int limit) {
        int defaultMaxHistory = properties.getPlans().maxHistoryBarsFor(UserPlan.FREE);
        return getCandlesWithMetadata(symbol, timeframe, fromEpochSeconds, toEpochSeconds,
                beforeEpochSeconds, limit, defaultMaxHistory);
    }

    /**
     * Non-blocking candle retrieval path: enforces per-plan history depth on the server,
     * serves cached Redis series (hot path for latest 500 bars) or indexed TimescaleDB
     * history immediately, and triggers asynchronous background backfill when older bars
     * or latest data are missing.
     */
    public CandleSeriesResult getCandlesWithMetadata(
            String symbol,
            Timeframe timeframe,
            Long fromEpochSeconds,
            Long toEpochSeconds,
            Long beforeEpochSeconds,
            int limit,
            int maxHistoryBars) {
        int safePlanCap = Math.max(1, maxHistoryBars);
        boolean isLatestWindowRequest = fromEpochSeconds == null && toEpochSeconds == null && beforeEpochSeconds == null;
        boolean limitExceedsPlan = limit > safePlanCap;
        int effectiveLimit = Math.min(limit, safePlanCap);

        List<CandleView> candles = null;
        boolean cacheHit = false;
        String cachedDataSource = null;
        boolean historyLimitReached = limitExceedsPlan;

        // First-load hot path: latest 500 bars hits Redis directly with zero extra DB queries
        if (isLatestWindowRequest && !limitExceedsPlan && candleSeriesCache != null
                && effectiveLimit <= RedisCandleSeriesCache.MAX_CACHED_CANDLES) {
            Optional<RedisCandleSeriesCache.CachedSeriesPayload> cached =
                    candleSeriesCache.getLatest(symbol, timeframe, effectiveLimit);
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
            if (isLatestWindowRequest && !limitExceedsPlan) {
                // Keep existing hot-path delegation so first load never adds extra DB queries
                candles = marketDataQueryService.getCandles(symbol, timeframe, null, null, null, effectiveLimit);
            } else {
                MarketDataQueryService.BoundedCandleQueryResult bounded =
                        marketDataQueryService.getCandlesWithinPlanLimit(
                                symbol, timeframe, from, to, before, limit, safePlanCap);
                candles = bounded.candles();
                historyLimitReached = bounded.historyLimitReached();
            }
        }

        String defaultSource = liveHistoricalCandleService != null
                ? liveHistoricalCandleService.expectedSourceForSymbol(symbol)
                : "simulated";
        String resolvedSource = cachedDataSource != null ? cachedDataSource : defaultSource;
        String backfillStatus = "NONE";
        boolean stale = false;

        if (isLatestWindowRequest && liveHistoricalCandleService != null) {
            boolean hasSeamGap = hasUnexpectedRecentSeamGap(candles, timeframe);
            var refreshCheck = hasSeamGap
                    ? liveHistoricalCandleService.inspectAndTriggerBackgroundRefreshIfNeeded(
                            symbol, timeframe, effectiveLimit, candles.isEmpty(), true)
                    : liveHistoricalCandleService.inspectAndTriggerBackgroundRefreshIfNeeded(
                            symbol, timeframe, effectiveLimit, candles.isEmpty());
            backfillStatus = refreshCheck.backfillStatus();
            if (refreshCheck.providerUnreachable()) {
                stale = true;
                resolvedSource = "stale";
            } else if (refreshCheck.dataSource() != null && !cacheHit) {
                resolvedSource = refreshCheck.dataSource();
            }
            // Proactively promote/enqueue deep 5000-bar backfill as soon as user opens an enabled chart
            if (!candles.isEmpty() && deepHistoryBackfillService != null
                    && deepHistoryBackfillService.isDeepBackfillEnabledForSymbol(symbol)) {
                deepHistoryBackfillService.inspectOrEnqueueForDeepHistory(symbol, timeframe, safePlanCap);
            }
        } else if (beforeEpochSeconds != null && !historyLimitReached
                && candles.size() < effectiveLimit && deepHistoryBackfillService != null) {
            // Non-blocking deep history backfill trigger when older bars are missing in DB
            DeepHistoryBackfillService.BackfillEnqueueResult enqueue =
                    deepHistoryBackfillService.inspectOrEnqueueForDeepHistory(symbol, timeframe, safePlanCap);
            if (enqueue.enqueuedOrRunning()) {
                backfillStatus = candles.isEmpty() ? "PENDING" : "PARTIAL";
            }
        }

        // Single Redis lookup for both quote freshness and age (falls back cleanly for mocked unit tests)
        MarketDataQueryService.QuoteFreshness qf =
                marketDataQueryService.resolveQuoteFreshness(symbol, timeframe, candles);
        boolean hasFreshLiveQuote = qf != null
                ? qf.hasFreshLiveQuote()
                : marketDataQueryService.hasFreshLiveQuote(symbol, timeframe);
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
        if (!cacheHit && isLatestWindowRequest && !limitExceedsPlan && candleSeriesCache != null
                && !candles.isEmpty() && effectiveLimit <= RedisCandleSeriesCache.MAX_CACHED_CANDLES) {
            candleSeriesCache.putLatest(symbol, timeframe, candles, resolvedSource, effectiveLimit);
        }

        Long ageSeconds = qf != null
                ? qf.quoteAgeSeconds()
                : marketDataQueryService.computeQuoteAgeSeconds(symbol, candles);
        return new CandleSeriesResult(
                candles,
                stale,
                resolvedSource,
                ageSeconds,
                cacheHit,
                backfillStatus,
                historyLimitReached,
                safePlanCap
        );
    }

    /**
     * Detects an abnormal multi-bar offline gap near the right edge (e.g., live tick bar formed
     * hours after the previous stored bar while the server was stopped) so REST backfill can
     * immediately stitch the missing candles without waiting for normal TTL expiry.
     */
    private static boolean hasUnexpectedRecentSeamGap(List<CandleView> candles, Timeframe timeframe) {
        if (candles == null || candles.size() < 2 || timeframe == null) {
            return false;
        }
        if (timeframe == Timeframe.D1 || timeframe == Timeframe.W1 || timeframe == Timeframe.MO1) {
            return false;
        }
        long step = timeframe.getDurationSeconds();
        int checkStart = Math.max(1, candles.size() - 25);
        for (int i = checkStart; i < candles.size(); i++) {
            long prev = candles.get(i - 1).time();
            long curr = candles.get(i).time();
            long delta = curr - prev;
            // Ignore weekend closures (> 36h) — look for intra-session offline holes (4..36h on intraday)
            if (delta > step * 6L && delta < 36L * 3600L) {
                return true;
            }
        }
        return false;
    }
}
