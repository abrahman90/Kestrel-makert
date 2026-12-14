package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RealtimeMarketBroadcaster;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.CandleTimeBuckets;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisCandleSeriesCache;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Synchronizes real historical OHLCV candles on demand (and on startup) from Binance REST
 * for crypto pairs and Twelve Data for stocks, forex, indices, and commodities.
 * Excludes symbols cached as UNSUPPORTED so no credits are wasted, replaces synthetic candles
 * atomically on success, and supports deduplicated background backfill when providers fail.
 */
@Slf4j
@Service
public class LiveHistoricalCandleService {

    public record RefreshResult(
            boolean fresh,
            boolean providerUnreachable,
            String dataSource,
            String failureReason
    ) {
    }

    public record NonBlockingRefreshStatus(
            boolean providerUnreachable,
            String dataSource,
            String backfillStatus
    ) {
    }

    private static final List<String> STARTUP_PRIORITY_BIQUOTE = List.of("EUR/USD", "GBP/USD", "GBP/JPY", "XAU/USD", "SPX");
    private static final List<String> STARTUP_PRIORITY_TWELVE_DATA = List.of("NVDA", "EUR/USD", "XAU/USD");

    private final KestrelProperties properties;
    private final SymbolRepository symbolRepository;
    private final CandleBatchWriter candleBatchWriter;
    private final RedisQuoteStore redisQuoteStore;
    private final MarketDataQueryService marketDataQueryService;
    private final BinanceRestClient binanceRestClient;
    private final TwelveDataClient twelveDataClient;
    private final ObjectProvider<BiquoteClient> biquoteClientProvider;
    private final ObjectProvider<OhlcAggregator> ohlcAggregatorProvider;
    private final RedisCandleSeriesCache candleSeriesCache;
    private final RealtimeMarketBroadcaster realtimeMarketBroadcaster;
    private final MeterRegistry meterRegistry;

    @Autowired
    public LiveHistoricalCandleService(
            KestrelProperties properties,
            SymbolRepository symbolRepository,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            MarketDataQueryService marketDataQueryService,
            BinanceRestClient binanceRestClient,
            TwelveDataClient twelveDataClient,
            ObjectProvider<BiquoteClient> biquoteClientProvider,
            ObjectProvider<OhlcAggregator> ohlcAggregatorProvider,
            ObjectProvider<RedisCandleSeriesCache> candleSeriesCacheProvider,
            ObjectProvider<RealtimeMarketBroadcaster> realtimeBroadcasterProvider,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        this.properties = properties;
        this.symbolRepository = symbolRepository;
        this.candleBatchWriter = candleBatchWriter;
        this.redisQuoteStore = redisQuoteStore;
        this.marketDataQueryService = marketDataQueryService;
        this.binanceRestClient = binanceRestClient;
        this.twelveDataClient = twelveDataClient;
        this.biquoteClientProvider = biquoteClientProvider;
        this.ohlcAggregatorProvider = ohlcAggregatorProvider;
        this.candleSeriesCache = candleSeriesCacheProvider != null ? candleSeriesCacheProvider.getIfAvailable() : null;
        this.realtimeMarketBroadcaster = realtimeBroadcasterProvider != null ? realtimeBroadcasterProvider.getIfAvailable() : null;
        this.meterRegistry = meterRegistryProvider != null ? meterRegistryProvider.getIfAvailable() : null;
    }

    LiveHistoricalCandleService(
            KestrelProperties properties,
            SymbolRepository symbolRepository,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            MarketDataQueryService marketDataQueryService,
            BinanceRestClient binanceRestClient,
            TwelveDataClient twelveDataClient,
            ObjectProvider<BiquoteClient> biquoteClientProvider,
            ObjectProvider<OhlcAggregator> ohlcAggregatorProvider,
            ObjectProvider<RedisCandleSeriesCache> candleSeriesCacheProvider,
            ObjectProvider<RealtimeMarketBroadcaster> realtimeBroadcasterProvider) {
        this(properties, symbolRepository, candleBatchWriter, redisQuoteStore, marketDataQueryService,
                binanceRestClient, twelveDataClient, biquoteClientProvider, ohlcAggregatorProvider,
                candleSeriesCacheProvider, realtimeBroadcasterProvider, null);
    }

    LiveHistoricalCandleService(
            KestrelProperties properties,
            SymbolRepository symbolRepository,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            MarketDataQueryService marketDataQueryService,
            BinanceRestClient binanceRestClient,
            TwelveDataClient twelveDataClient,
            ObjectProvider<BiquoteClient> biquoteClientProvider,
            ObjectProvider<OhlcAggregator> ohlcAggregatorProvider) {
        this(properties, symbolRepository, candleBatchWriter, redisQuoteStore, marketDataQueryService,
                binanceRestClient, twelveDataClient, biquoteClientProvider, ohlcAggregatorProvider, null, null, null);
    }

    private final ConcurrentMap<String, Instant> nextRefreshAllowedAt = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Boolean> lastAttemptUnreachable = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, String> lastFailureReason = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Object> keyLocks = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Boolean> inflightBackgroundBackfills = new ConcurrentHashMap<>();

    private final ExecutorService backgroundBackfillExecutor = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "kestrel-candle-backfill");
        t.setDaemon(true);
        return t;
    });

    @PreDestroy
    void shutdownExecutor() {
        backgroundBackfillExecutor.shutdownNow();
    }

    public boolean isLiveProviderActive() {
        String provider = properties.getMarketdata().getProvider();
        return provider != null && "live".equalsIgnoreCase(provider.trim());
    }

    public boolean isRealHistoricalEnabled() {
        String provider = properties.getMarketdata().getProvider();
        if (provider == null) {
            return false;
        }
        String normalized = provider.trim().toLowerCase(Locale.ROOT);
        return "live".equals(normalized) || "binance".equals(normalized) || "biquote".equals(normalized);
    }

    private BiquoteClient resolveBiquoteClient() {
        return biquoteClientProvider != null ? biquoteClientProvider.getIfAvailable() : null;
    }

    private boolean isBiquotePrimaryFor(String normalizedSymbol) {
        BiquoteClient biquote = resolveBiquoteClient();
        return biquote != null && biquote.isConfigured() && biquote.supportsSymbol(normalizedSymbol);
    }

    public String expectedSourceForSymbol(String rawSymbol) {
        if (!isRealHistoricalEnabled()) {
            return "simulated";
        }
        String normalized = rawSymbol == null ? "" : rawSymbol.trim().toUpperCase(Locale.ROOT);
        if (binanceRestClient.supportsSymbol(normalized)) {
            return "binance";
        }
        if (isBiquotePrimaryFor(normalized)) {
            return MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE;
        }
        if (twelveDataClient.isSymbolUnsupported(normalized)) {
            return "unavailable";
        }
        if (isLiveProviderActive() && twelveDataClient.isConfigured()) {
            return "twelvedata";
        }
        return "db_stale";
    }

    /**
     * Non-blocking check used on the HTTP {@code GET /api/v1/candles} hot path: never performs
     * synchronous REST calls, but triggers asynchronous background backfill on cold start or stale TTL.
     */
    public NonBlockingRefreshStatus inspectAndTriggerBackgroundRefreshIfNeeded(
            String rawSymbol,
            Timeframe timeframe,
            int limit,
            boolean dbEmpty) {
        return inspectAndTriggerBackgroundRefreshIfNeeded(rawSymbol, timeframe, limit, dbEmpty, false);
    }

    public NonBlockingRefreshStatus inspectAndTriggerBackgroundRefreshIfNeeded(
            String rawSymbol,
            Timeframe timeframe,
            int limit,
            boolean dbEmpty,
            boolean forceGapFill) {
        if (!isRealHistoricalEnabled()) {
            return new NonBlockingRefreshStatus(false, "simulated", "NONE");
        }
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return new NonBlockingRefreshStatus(false, "db_stale", "NONE");
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        if (!binanceRestClient.supportsSymbol(normalized)
                && !isBiquotePrimaryFor(normalized)
                && twelveDataClient.isSymbolUnsupported(normalized)) {
            return new NonBlockingRefreshStatus(false, "unavailable", "UNAVAILABLE");
        }

        String source = expectedSourceForSymbol(normalized);
        String cacheKey = normalized + "|" + timeframe.getCode();
        Instant now = Instant.now();
        Instant allowedAt = nextRefreshAllowedAt.get(cacheKey);
        boolean unreachable = Boolean.TRUE.equals(lastAttemptUnreachable.get(cacheKey));

        if (dbEmpty || forceGapFill || allowedAt == null || !now.isBefore(allowedAt)) {
            triggerBackgroundBackfill(normalized, timeframe, limit);
            return new NonBlockingRefreshStatus(
                    unreachable,
                    unreachable ? "stale" : source,
                    dbEmpty ? "PENDING" : (unreachable ? "UNAVAILABLE" : "NONE")
            );
        }

        return new NonBlockingRefreshStatus(unreachable, unreachable ? "stale" : source, "NONE");
    }

    /**
     * Ensures the requested {@code (symbol, timeframe)} series has recently fetched real candles
     * stored in TimescaleDB. Skips symbols marked UNSUPPORTED in the negative cache when no
     * keyless provider (such as Biquote) supports them.
     */
    public RefreshResult ensureFreshRealCandles(String rawSymbol, Timeframe timeframe, int limit) {
        if (!isRealHistoricalEnabled()) {
            return new RefreshResult(true, false, "simulated", null);
        }
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return new RefreshResult(true, false, "db_stale", null);
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        if (!binanceRestClient.supportsSymbol(normalized)
                && !isBiquotePrimaryFor(normalized)
                && twelveDataClient.isSymbolUnsupported(normalized)) {
            return new RefreshResult(false, false, "unavailable", "UNSUPPORTED_SYMBOL");
        }

        String source = expectedSourceForSymbol(normalized);
        String cacheKey = normalized + "|" + timeframe.getCode();
        Instant now = Instant.now();
        Instant allowedAt = nextRefreshAllowedAt.get(cacheKey);
        if (allowedAt != null && now.isBefore(allowedAt)) {
            boolean unreachable = Boolean.TRUE.equals(lastAttemptUnreachable.get(cacheKey));
            return new RefreshResult(
                    !unreachable,
                    unreachable,
                    unreachable ? "db_stale" : source,
                    unreachable ? lastFailureReason.getOrDefault(cacheKey, "PROVIDER_UNREACHABLE") : null
            );
        }

        return refreshSeriesLocked(normalized, timeframe, limit, false);
    }

    /**
     * Triggers an asynchronous deduplicated background backfill for {@code (symbol, timeframe)}
     * unless the symbol is negatively cached as UNSUPPORTED.
     */
    public void triggerBackgroundBackfill(String rawSymbol, Timeframe timeframe, int limit) {
        if (!isRealHistoricalEnabled() || rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return;
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        if (!binanceRestClient.supportsSymbol(normalized)
                && !isBiquotePrimaryFor(normalized)
                && twelveDataClient.isSymbolUnsupported(normalized)) {
            return;
        }
        String cacheKey = normalized + "|" + timeframe.getCode();
        if (inflightBackgroundBackfills.putIfAbsent(cacheKey, Boolean.TRUE) != null) {
            return;
        }
        try {
            backgroundBackfillExecutor.submit(() -> {
                try {
                    refreshSeriesLocked(normalized, timeframe, limit, true);
                } catch (Exception ex) {
                    log.debug("Background candle backfill failed for {} {}: {}",
                            normalized, timeframe.getCode(), ex.getClass().getSimpleName());
                } finally {
                    inflightBackgroundBackfills.remove(cacheKey);
                }
            });
        } catch (Exception ex) {
            inflightBackgroundBackfills.remove(cacheKey);
            log.debug("Could not schedule background candle backfill for {} {}: {}",
                    normalized, timeframe.getCode(), ex.getClass().getSimpleName());
        }
    }

    private RefreshResult refreshSeriesLocked(
            String normalized,
            Timeframe timeframe,
            int limit,
            boolean forceRetry) {
        String cacheKey = normalized + "|" + timeframe.getCode();
        String source = expectedSourceForSymbol(normalized);
        Object lock = keyLocks.computeIfAbsent(cacheKey, ignored -> new Object());

        synchronized (lock) {
            boolean biquotePrimary = isBiquotePrimaryFor(normalized);
            if (!binanceRestClient.supportsSymbol(normalized)
                    && !biquotePrimary
                    && twelveDataClient.isSymbolUnsupported(normalized)) {
                return new RefreshResult(false, false, "unavailable", "UNSUPPORTED_SYMBOL");
            }
            Instant now = Instant.now();
            Instant allowedAt = nextRefreshAllowedAt.get(cacheKey);
            if (!forceRetry && allowedAt != null && now.isBefore(allowedAt)) {
                boolean unreachable = Boolean.TRUE.equals(lastAttemptUnreachable.get(cacheKey));
                return new RefreshResult(
                        !unreachable,
                        unreachable,
                        unreachable ? "db_stale" : source,
                        unreachable ? lastFailureReason.getOrDefault(cacheKey, "PROVIDER_UNREACHABLE") : null
                );
            }

            Optional<SymbolEntity> maybeSymbol = symbolRepository.findBySymbol(normalized);
            if (maybeSymbol.isEmpty() || !maybeSymbol.get().isActive()) {
                return new RefreshResult(true, false, source, null);
            }
            SymbolEntity symbol = maybeSymbol.get();
            int fetchLimit = Math.max(60, Math.min(limit, 500));
            int biquoteFetchLimit = Math.max(60, Math.min(limit, 1000));

            List<CandleBatchWriter.CandleRow> realRows;
            boolean providerReachable;
            String reason;
            int creditsUsed = 0;

            BiquoteClient biquote = resolveBiquoteClient();
            if (binanceRestClient.supportsSymbol(normalized)) {
                source = "binance";
                BinanceRestClient.KlineFetchOutcome outcome =
                        binanceRestClient.fetchKlinesWithOutcome(symbol, timeframe, biquoteFetchLimit);
                realRows = outcome.candles();
                providerReachable = outcome.providerReachable();
                reason = outcome.failureReason();
            } else if (biquotePrimary && biquote != null && biquote.supportsTimeframe(timeframe)) {
                source = MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE;
                BiquoteClient.OhlcFetchOutcome bqOutcome =
                        biquote.fetchOhlcCandlesWithOutcome(symbol, timeframe, biquoteFetchLimit);
                realRows = bqOutcome.candles();
                providerReachable = bqOutcome.providerReachable();
                reason = bqOutcome.failureReason();

                // Secondary fallback to Twelve Data if Biquote returned empty or sparse/gapped history
                boolean biquoteSparseOrGapped = isSparseOrGappedSeries(realRows, timeframe, biquoteFetchLimit);
                if ((realRows.isEmpty() || biquoteSparseOrGapped)
                        && isLiveProviderActive()
                        && twelveDataClient.isConfigured()
                        && !twelveDataClient.isSymbolUnsupported(normalized)) {
                    TwelveDataClient.CandleFetchOutcome tdFallback =
                            twelveDataClient.fetchCandlesWithOutcome(symbol, timeframe, fetchLimit);
                    if (!tdFallback.candles().isEmpty()
                            && (realRows.isEmpty() || tdFallback.candles().size() > realRows.size())) {
                        source = "twelvedata";
                        realRows = tdFallback.candles();
                        providerReachable = tdFallback.providerReachable();
                        reason = tdFallback.failureReason();
                        creditsUsed = tdFallback.creditsUsed();
                    }
                }
            } else if (isLiveProviderActive() && twelveDataClient.isConfigured()) {
                source = "twelvedata";
                TwelveDataClient.CandleFetchOutcome outcome =
                        twelveDataClient.fetchCandlesWithOutcome(symbol, timeframe, fetchLimit);
                realRows = outcome.candles();
                providerReachable = outcome.providerReachable();
                reason = outcome.failureReason();
                creditsUsed = outcome.creditsUsed();
            } else {
                return new RefreshResult(true, false, "db_stale", null);
            }

            if (realRows.isEmpty()) {
                if (!binanceRestClient.supportsSymbol(normalized)
                        && !biquotePrimary
                        && twelveDataClient.isSymbolUnsupported(normalized)) {
                    lastAttemptUnreachable.put(cacheKey, Boolean.FALSE);
                    lastFailureReason.put(cacheKey, reason != null ? reason : "UNSUPPORTED_SYMBOL");
                    log.info("Candle sync summary: provider={} symbol={} timeframe={} succeeded=0 failed=1 reason={} creditsUsed={}",
                            source, symbol.getSymbol(), timeframe.getCode(), reason, creditsUsed);
                    return new RefreshResult(false, false, "unavailable", reason);
                }
                boolean unreachable = !providerReachable;
                lastAttemptUnreachable.put(cacheKey, unreachable);
                lastFailureReason.put(cacheKey, reason != null ? reason : "PROVIDER_UNREACHABLE");
                nextRefreshAllowedAt.put(cacheKey, Instant.now().plusSeconds(30));
                log.info("Candle sync summary: provider={} symbol={} timeframe={} succeeded=0 failed=1 reason={} creditsUsed={}",
                        source, symbol.getSymbol(), timeframe.getCode(), reason, creditsUsed);
                return new RefreshResult(false, unreachable, unreachable ? "db_stale" : source, reason);
            }

            List<CandleBatchWriter.CandleRow> reconciledRows = reconcileWithLiveFormingBar(symbol, timeframe, realRows);
            candleBatchWriter.upsertBatch(reconciledRows);
            marketDataQueryService.evictDepthCutoffCache(symbol.getId(), timeframe);
            updateRedisCandleSeriesCache(symbol.getSymbol(), timeframe, reconciledRows, source, fetchLimit);
            seedActiveFormingCandle(symbol, timeframe, reconciledRows);
            updateLatestQuoteFromCandles(symbol, reconciledRows, source);
            marketDataQueryService.evictStatsCacheForSymbol(symbol.getId());
            notifyCandlesRefreshed(symbol.getSymbol(), timeframe, reconciledRows.size(), source);
            lastAttemptUnreachable.put(cacheKey, Boolean.FALSE);
            lastFailureReason.remove(cacheKey);
            nextRefreshAllowedAt.put(cacheKey, Instant.now().plus(ttlFor(timeframe)));

            log.info("Candle sync summary: provider={} symbol={} timeframe={} succeeded={} failed=0 reason=OK creditsUsed={}",
                    source, symbol.getSymbol(), timeframe.getCode(), realRows.size(), creditsUsed);
            return new RefreshResult(true, false, source, null);
        }
    }

    public void backfillStartupRealDataAsync() {
        if (!isRealHistoricalEnabled()) {
            return;
        }
        Thread worker = new Thread(() -> {
            int requested = 0;
            int succeeded = 0;
            int failed = 0;
            try {
                log.info("Starting asynchronous real historical candle backfill (provider={})",
                        properties.getMarketdata().getProvider());

                for (String cryptoSymbol : BinanceRestClient.KESTREL_TO_BINANCE.keySet()) {
                    requested += 2;
                    RefreshResult h1 = ensureFreshRealCandles(
                            cryptoSymbol, Timeframe.H1, HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.H1));
                    RefreshResult d1 = ensureFreshRealCandles(
                            cryptoSymbol, Timeframe.D1, HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.D1));
                    if (h1.fresh()) succeeded++; else failed++;
                    if (d1.fresh()) succeeded++; else failed++;
                }

                BiquoteClient biquote = resolveBiquoteClient();
                boolean biquoteEnabled = biquote != null && biquote.isConfigured();
                if (biquoteEnabled) {
                    for (String sym : STARTUP_PRIORITY_BIQUOTE) {
                        requested++;
                        RefreshResult h1 = ensureFreshRealCandles(
                                sym, Timeframe.H1, HistoricalCandleBackfillService.recommendedDepthFor(Timeframe.H1));
                        if (h1.fresh()) succeeded++; else failed++;
                    }
                }

                if (isLiveProviderActive() && twelveDataClient.isConfigured()) {
                    for (String sym : STARTUP_PRIORITY_TWELVE_DATA) {
                        if (biquoteEnabled && STARTUP_PRIORITY_BIQUOTE.contains(sym)) {
                            continue;
                        }
                        if (twelveDataClient.isSymbolUnsupported(sym)) {
                            continue;
                        }
                        requested++;
                        RefreshResult h1 = ensureFreshRealCandles(sym, Timeframe.H1, 200);
                        if (h1.fresh()) succeeded++; else failed++;
                    }
                }
                log.info("Startup candle backfill summary: requested={} succeeded={} failed={} reason={}",
                        requested, succeeded, failed, failed == 0 ? "OK" : "PARTIAL_PROVIDER_UNREACHABLE");
            } catch (Exception ex) {
                log.warn("Startup candle backfill summary: requested={} succeeded={} failed={} reason={}",
                        requested, succeeded, failed, ex.getClass().getSimpleName());
            }
        }, "kestrel-real-candle-backfill");
        worker.setDaemon(true);
        worker.start();
    }

    /**
     * Reconciles REST historical candles with any live tick-built forming bar in {@link OhlcAggregator}
     * so refreshing REST history never overwrites live ticks or creates a gap/jump at the seam.
     */
    List<CandleBatchWriter.CandleRow> reconcileWithLiveFormingBar(
            SymbolEntity symbol,
            Timeframe timeframe,
            List<CandleBatchWriter.CandleRow> restRows) {
        if (restRows == null || restRows.isEmpty()) {
            return List.of();
        }
        OhlcAggregator aggregator = ohlcAggregatorProvider != null ? ohlcAggregatorProvider.getIfAvailable() : null;
        if (aggregator == null) {
            return restRows;
        }
        var maybeForming = aggregator.getFormingCandle(symbol.getSymbol(), timeframe);
        if (maybeForming.isEmpty()) {
            return restRows;
        }
        var live = maybeForming.get();
        if (live.time() <= 0L || live.close() == null || live.high() == null || live.low() == null) {
            return restRows;
        }
        Instant liveOpenTime = Instant.ofEpochSecond(live.time());
        java.util.ArrayList<CandleBatchWriter.CandleRow> merged = new java.util.ArrayList<>(restRows);
        int lastIdx = merged.size() - 1;
        CandleBatchWriter.CandleRow lastRest = merged.get(lastIdx);
        if (lastRest.openTime().equals(liveOpenTime)) {
            CandleBatchWriter.CandleRow seam = new CandleBatchWriter.CandleRow(
                    lastRest.symbolId(),
                    lastRest.timeframe(),
                    lastRest.openTime(),
                    lastRest.open(),
                    lastRest.high().max(live.high()),
                    lastRest.low().min(live.low()),
                    live.close(),
                    lastRest.volume().max(live.volume() != null ? live.volume() : BigDecimal.ZERO)
            );
            merged.set(lastIdx, seam);
        } else if (liveOpenTime.isAfter(lastRest.openTime())) {
            merged.add(new CandleBatchWriter.CandleRow(
                    symbol.getId(),
                    timeframe,
                    liveOpenTime,
                    live.open() != null ? live.open() : lastRest.close(),
                    live.high(),
                    live.low(),
                    live.close(),
                    live.volume() != null ? live.volume() : BigDecimal.ZERO
            ));
        }
        return merged;
    }

    private void seedActiveFormingCandle(SymbolEntity symbol, Timeframe timeframe, List<CandleBatchWriter.CandleRow> rows) {
        OhlcAggregator aggregator = ohlcAggregatorProvider != null ? ohlcAggregatorProvider.getIfAvailable() : null;
        if (aggregator == null || rows.isEmpty()) {
            return;
        }
        CandleBatchWriter.CandleRow latest = rows.get(rows.size() - 1);
        Instant currentBucket = CandleTimeBuckets.bucketStart(timeframe, Instant.now());
        if (latest.openTime() != null && !latest.openTime().isBefore(currentBucket)) {
            aggregator.seedFormingCandle(
                    symbol.getId(),
                    symbol.getSymbol(),
                    timeframe,
                    latest.openTime(),
                    latest.open(),
                    latest.high(),
                    latest.low(),
                    latest.close(),
                    latest.volume()
            );
        }
    }

    private void updateLatestQuoteFromCandles(SymbolEntity symbol, List<CandleBatchWriter.CandleRow> rows, String source) {
        if (rows.isEmpty()) {
            return;
        }
        CandleBatchWriter.CandleRow latest = rows.get(rows.size() - 1);
        int scale = Math.max(0, Math.min(symbol.getPriceScale(), 8));
        BigDecimal price = latest.close().setScale(scale, RoundingMode.HALF_UP);
        BigDecimal halfSpread = estimateHalfSpread(symbol, price, scale);
        BigDecimal minTick = BigDecimal.ONE.movePointLeft(scale);
        BigDecimal bid = price.subtract(halfSpread).max(minTick).setScale(scale, RoundingMode.HALF_UP);
        BigDecimal ask = price.add(halfSpread).setScale(scale, RoundingMode.HALF_UP);

        redisQuoteStore.saveQuote(
                symbol.getSymbol(),
                price,
                bid,
                ask,
                latest.volume(),
                Instant.now(),
                source
        );
    }

    static BigDecimal estimateHalfSpread(SymbolEntity symbol, BigDecimal price, int scale) {
        double bps = switch (symbol.getAssetClass()) {
            case FOREX -> 0.0001;
            case CRYPTO -> 0.0002;
            case STOCK, INDEX -> 0.00015;
            case COMMODITY -> 0.00025;
        };
        BigDecimal minTick = BigDecimal.ONE.movePointLeft(scale);
        BigDecimal computed = price.multiply(BigDecimal.valueOf(bps)).setScale(scale, RoundingMode.HALF_UP);
        return computed.max(minTick);
    }

    /**
     * Detects sparse or heavily gapped intraday provider responses (e.g., Biquote returning only
     * a small fragmented buffer with multi-hour intra-session holes) so Twelve Data can fill
     * continuous OHLC history when configured.
     */
    static boolean isSparseOrGappedSeries(
            List<CandleBatchWriter.CandleRow> rows,
            Timeframe timeframe,
            int requestedLimit) {
        if (rows == null || rows.isEmpty() || timeframe == null) {
            return true;
        }
        if (timeframe == Timeframe.D1 || timeframe == Timeframe.W1 || timeframe == Timeframe.MO1) {
            return false;
        }
        if (rows.size() < Math.min(requestedLimit / 4, 80)) {
            return true;
        }
        long step = timeframe.getDurationSeconds();
        int intraSessionGaps = 0;
        int start = Math.max(1, rows.size() - 40);
        for (int i = start; i < rows.size(); i++) {
            Instant prev = rows.get(i - 1).openTime();
            Instant curr = rows.get(i).openTime();
            if (prev == null || curr == null) continue;
            long delta = curr.getEpochSecond() - prev.getEpochSecond();
            if (delta > step * 6L && delta < 36L * 3600L) {
                intraSessionGaps++;
            }
        }
        return intraSessionGaps >= 2;
    }

    void putWarmRedisCache(
            String symbol,
            Timeframe timeframe,
            List<com.kestrel.marketdata.application.CandleView> views,
            String source,
            int coveredLimit) {
        if (candleSeriesCache != null && views != null && !views.isEmpty()) {
            candleSeriesCache.putLatest(symbol, timeframe, views, source, coveredLimit);
        }
    }

    private void updateRedisCandleSeriesCache(
            String symbol,
            Timeframe timeframe,
            List<CandleBatchWriter.CandleRow> rows,
            String source,
            int coveredLimit) {
        if (candleSeriesCache == null || rows == null || rows.isEmpty()) {
            return;
        }
        List<CandleView> views = rows.stream()
                .map(r -> new CandleView(
                        r.openTime().getEpochSecond(),
                        r.open().doubleValue(),
                        r.high().doubleValue(),
                        r.low().doubleValue(),
                        r.close().doubleValue(),
                        r.volume().doubleValue()))
                .toList();
        candleSeriesCache.putLatest(symbol, timeframe, views, source, coveredLimit);
    }

    void notifyCandlesRefreshed(String symbol, Timeframe timeframe, int count, String source) {
        if (meterRegistry != null && timeframe != null) {
            Counter.builder("kestrel.candles.refreshed.pushes")
                    .description("WebSocket candles_refreshed notifications emitted after background backfill")
                    .tag("timeframe", timeframe.getCode())
                    .register(meterRegistry)
                    .increment();
        }
        boolean sentViaRedis = redisQuoteStore != null
                && redisQuoteStore.publishCandlesRefreshed(symbol, timeframe, count, source);
        boolean redisPubSubActive = realtimeMarketBroadcaster == null || realtimeMarketBroadcaster.isRedisPubSubActive();
        if ((!sentViaRedis || !redisPubSubActive) && realtimeMarketBroadcaster != null && redisQuoteStore != null) {
            String json = redisQuoteStore.serializeCandlesRefreshed(symbol, timeframe, count, source);
            if (json != null) {
                realtimeMarketBroadcaster.broadcastCandlesRefreshed(symbol, timeframe, json);
            }
        }
    }

    private static Duration ttlFor(Timeframe timeframe) {
        return switch (timeframe) {
            case M1, M5 -> Duration.ofSeconds(60);
            case M15, M30 -> Duration.ofMinutes(3);
            case H1, H4 -> Duration.ofMinutes(5);
            case D1, W1, MO1 -> Duration.ofMinutes(15);
        };
    }
}
