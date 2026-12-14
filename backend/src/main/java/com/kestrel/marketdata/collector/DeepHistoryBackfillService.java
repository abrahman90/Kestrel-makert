package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.domain.CandleBackfillStateRepository;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.kafka.KafkaConsumerLagMetrics;
import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Comparator;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.PriorityBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Low-priority, resumable, single-series background deep historical candle backfill worker.
 *
 * <ul>
 *   <li>Processes one {@code (symbol, timeframe)} at a time from a priority queue (user-opened
 *       charts run ahead of background startup fills).</li>
 *   <li>Binance deep paging (1000 bars/req via {@code endTime}) is ON by default; Twelve Data
 *       and Biquote deep backfill are opt-in via config (default OFF).</li>
 *   <li>Caps provider requests per minute, holds DB connections only for brief reads/upserts
 *       (never across HTTP calls), and pauses when Kafka consumer lag or Hikari pool usage is high.</li>
 *   <li>Upsert-only: strictly appends older bars without touching live tick-built candles.</li>
 * </ul>
 */
@Slf4j
@Service
public class DeepHistoryBackfillService {

    public static final int PRIORITY_USER_REQUEST = 1;
    public static final int PRIORITY_BACKGROUND = 10;

    @FunctionalInterface
    interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    public record BackfillEnqueueResult(
            boolean enqueuedOrRunning,
            String status,
            boolean exhausted
    ) {
    }

    private record BackfillTask(
            String symbol,
            Timeframe timeframe,
            int targetBars,
            int priority,
            long sequence
    ) implements Comparable<BackfillTask> {
        @Override
        public int compareTo(BackfillTask other) {
            int p = Integer.compare(this.priority, other.priority);
            if (p != 0) {
                return p;
            }
            return Long.compare(this.sequence, other.sequence);
        }
    }

    private final KestrelProperties properties;
    private final SymbolRepository symbolRepository;
    private final CandleReadRepository candleReadRepository;
    private final CandleBatchWriter candleBatchWriter;
    private final CandleBackfillStateRepository stateRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final BinanceRestClient binanceRestClient;
    private final TwelveDataClient twelveDataClient;
    private final BiquoteClient biquoteClient;
    private final LiveHistoricalCandleService liveHistoricalCandleService;
    private final KafkaConsumerLagMetrics kafkaLagMetrics;
    private final DataSource dataSource;
    private final Clock clock;
    private final Sleeper sleeper;

    private final PriorityBlockingQueue<BackfillTask> queue = new PriorityBlockingQueue<>();
    private final Set<String> queuedOrActiveKeys = ConcurrentHashMap.newKeySet();
    private final Set<String> activeKeys = ConcurrentHashMap.newKeySet();
    private final Set<String> exhaustedKeys = ConcurrentHashMap.newKeySet();
    private final AtomicLong seqGen = new AtomicLong(0L);
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Deque<Long> providerRequestTimestampsMs = new ArrayDeque<>();
    private volatile Thread workerThread;

    @Autowired
    public DeepHistoryBackfillService(
            KestrelProperties properties,
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            CandleBatchWriter candleBatchWriter,
            CandleBackfillStateRepository stateRepository,
            MarketDataQueryService marketDataQueryService,
            BinanceRestClient binanceRestClient,
            TwelveDataClient twelveDataClient,
            ObjectProvider<BiquoteClient> biquoteClientProvider,
            ObjectProvider<LiveHistoricalCandleService> liveHistoricalProvider,
            ObjectProvider<KafkaConsumerLagMetrics> kafkaLagMetricsProvider,
            ObjectProvider<DataSource> dataSourceProvider) {
        this(
                properties,
                symbolRepository,
                candleReadRepository,
                candleBatchWriter,
                stateRepository,
                marketDataQueryService,
                binanceRestClient,
                twelveDataClient,
                biquoteClientProvider != null ? biquoteClientProvider.getIfAvailable() : null,
                liveHistoricalProvider != null ? liveHistoricalProvider.getIfAvailable() : null,
                kafkaLagMetricsProvider != null ? kafkaLagMetricsProvider.getIfAvailable() : null,
                dataSourceProvider != null ? dataSourceProvider.getIfAvailable() : null,
                Clock.systemUTC(),
                Thread::sleep
        );
    }

    DeepHistoryBackfillService(
            KestrelProperties properties,
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            CandleBatchWriter candleBatchWriter,
            CandleBackfillStateRepository stateRepository,
            MarketDataQueryService marketDataQueryService,
            BinanceRestClient binanceRestClient,
            TwelveDataClient twelveDataClient,
            BiquoteClient biquoteClient,
            LiveHistoricalCandleService liveHistoricalCandleService,
            KafkaConsumerLagMetrics kafkaLagMetrics,
            DataSource dataSource,
            Clock clock,
            Sleeper sleeper) {
        this.properties = properties;
        this.symbolRepository = symbolRepository;
        this.candleReadRepository = candleReadRepository;
        this.candleBatchWriter = candleBatchWriter;
        this.stateRepository = stateRepository;
        this.marketDataQueryService = marketDataQueryService;
        this.binanceRestClient = binanceRestClient;
        this.twelveDataClient = twelveDataClient;
        this.biquoteClient = biquoteClient;
        this.liveHistoricalCandleService = liveHistoricalCandleService;
        this.kafkaLagMetrics = kafkaLagMetrics;
        this.dataSource = dataSource;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.sleeper = sleeper != null ? sleeper : Thread::sleep;
    }

    @PostConstruct
    void startWorker() {
        if (!properties.getMarketdata().getDeepBackfill().isEnabled()) {
            return;
        }
        if (!running.compareAndSet(false, true)) {
            return;
        }
        Thread t = new Thread(this::workerLoop, "kestrel-deep-history-backfill");
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        this.workerThread = t;
        t.start();
    }

    @PreDestroy
    void stopWorker() {
        running.set(false);
        Thread t = this.workerThread;
        if (t != null) {
            t.interrupt();
        }
    }

    /**
     * Target history depth per timeframe, bounded by the configured deep-backfill target (default 5000).
     */
    public static int targetDepthFor(Timeframe timeframe, int configuredTargetBars) {
        int cap = Math.max(500, configuredTargetBars);
        if (timeframe == null) {
            return Math.min(500, cap);
        }
        int realisticMax = switch (timeframe) {
            case M1, M5, M15, M30, H1, H4, D1 -> 5000;
            case W1 -> 520;
            case MO1 -> 180;
        };
        return Math.min(cap, realisticMax);
    }

    public boolean isDeepBackfillEnabledForSymbol(String rawSymbol) {
        if (!properties.getMarketdata().getDeepBackfill().isEnabled()) {
            return false;
        }
        String provider = resolveProviderForSymbol(rawSymbol);
        return isProviderEnabledForDeepBackfill(provider);
    }

    public boolean isProviderEnabledForDeepBackfill(String provider) {
        if (provider == null) {
            return false;
        }
        KestrelProperties.DeepBackfill cfg = properties.getMarketdata().getDeepBackfill();
        if (!cfg.isEnabled()) {
            return false;
        }
        return switch (provider.toLowerCase(Locale.ROOT)) {
            case "binance" -> cfg.isBinanceEnabled();
            case "twelvedata" -> cfg.isTwelveDataEnabled();
            case "biquote" -> cfg.isBiquoteEnabled();
            default -> false;
        };
    }

    public String resolveProviderForSymbol(String rawSymbol) {
        if (rawSymbol == null || rawSymbol.isBlank()) {
            return "unknown";
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        if (binanceRestClient != null && binanceRestClient.supportsSymbol(normalized)) {
            return "binance";
        }
        // For deep history (up to 5,000 continuous bars), prefer Twelve Data over Biquote on
        // Forex/Commodities/Indices when opt-in Twelve Data deep backfill is enabled (Biquote
        // keeps handling live ticks/quotes keyless, while Twelve Data supports end_date paging).
        boolean tdDeepEnabled = properties.getMarketdata().getDeepBackfill().isTwelveDataEnabled();
        boolean tdReady = twelveDataClient != null
                && twelveDataClient.isConfigured()
                && !twelveDataClient.isSymbolUnsupported(normalized);
        if (tdDeepEnabled && tdReady) {
            return "twelvedata";
        }
        if (biquoteClient != null && biquoteClient.isConfigured() && biquoteClient.supportsSymbol(normalized)) {
            return MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE;
        }
        if (tdReady) {
            return "twelvedata";
        }
        return "unknown";
    }

    /**
     * Non-blocking inspection & enqueue hook for {@code GET /api/v1/candles} when older history
     * is requested and fewer bars than requested exist in TimescaleDB.
     */
    public BackfillEnqueueResult inspectOrEnqueueForDeepHistory(
            String rawSymbol,
            Timeframe timeframe,
            int requestedTargetBars) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return new BackfillEnqueueResult(false, "NONE", false);
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        String key = normalized + "|" + timeframe.getCode();
        if (exhaustedKeys.contains(key)) {
            return new BackfillEnqueueResult(false, "NONE", true);
        }
        String provider = resolveProviderForSymbol(normalized);
        if (!isProviderEnabledForDeepBackfill(provider)) {
            return new BackfillEnqueueResult(false, "NONE", true);
        }
        int target = targetDepthFor(timeframe, Math.min(
                properties.getMarketdata().getDeepBackfill().getTargetBars(),
                Math.max(500, requestedTargetBars)));

        boolean enqueued = enqueue(normalized, timeframe, target, PRIORITY_USER_REQUEST);
        if (enqueued || queuedOrActiveKeys.contains(key)) {
            return new BackfillEnqueueResult(true, "PENDING", false);
        }
        return new BackfillEnqueueResult(false, "NONE", false);
    }

    public boolean enqueue(String rawSymbol, Timeframe timeframe, int targetBars, int priority) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return false;
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        String provider = resolveProviderForSymbol(normalized);
        if (!isProviderEnabledForDeepBackfill(provider)) {
            return false;
        }
        String key = normalized + "|" + timeframe.getCode();
        if (exhaustedKeys.contains(key)) {
            return false;
        }
        int clampedTarget = targetDepthFor(timeframe, targetBars);
        if (!queuedOrActiveKeys.add(key)) {
            // If a user just opened this chart while it's waiting behind background startup tasks,
            // promote it immediately to PRIORITY_USER_REQUEST so 5000-bar history lands without delay.
            if (priority <= PRIORITY_USER_REQUEST && !activeKeys.contains(key)) {
                boolean removed = queue.removeIf(t ->
                        t.symbol().equals(normalized) && t.timeframe() == timeframe && t.priority() > priority);
                if (removed) {
                    queue.offer(new BackfillTask(normalized, timeframe, clampedTarget, priority, seqGen.incrementAndGet()));
                    return true;
                }
            }
            return false;
        }
        queue.offer(new BackfillTask(normalized, timeframe, clampedTarget, priority, seqGen.incrementAndGet()));
        return true;
    }

    @EventListener(ApplicationReadyEvent.class)
    void onApplicationReady() {
        warmHotRedisCachesAsync();
        if (!properties.getMarketdata().isBackfillOnStartup()) {
            return;
        }
        if (liveHistoricalCandleService != null && !liveHistoricalCandleService.isRealHistoricalEnabled()) {
            return;
        }
        enqueueStartupDeepBackfills();
    }

    /**
     * Asynchronously pre-warms Redis {@code candles:latest} for the most-opened symbols and
     * timeframes right after startup so the first user chart click is a fast Redis HIT.
     */
    private void warmHotRedisCachesAsync() {
        if (liveHistoricalCandleService == null || marketDataQueryService == null) {
            return;
        }
        Thread warmer = new Thread(() -> {
            List<String> hotSymbols = List.of(
                    "BTC/USD", "ETH/USD", "EUR/USD", "GBP/USD", "GBP/JPY",
                    "XAU/USD", "SPX", "NDX", "DJI", "NVDA", "AAPL", "TSLA");
            List<Timeframe> hotTfs = List.of(Timeframe.M15, Timeframe.H1, Timeframe.D1);
            int warmed = 0;
            for (String sym : hotSymbols) {
                for (Timeframe tf : hotTfs) {
                    if (!running.get()) {
                        return;
                    }
                    try {
                        List<com.kestrel.marketdata.application.CandleView> bars =
                                marketDataQueryService.getCandles(sym, tf, null, null, null, 500);
                        if (!bars.isEmpty()) {
                            String src = liveHistoricalCandleService.expectedSourceForSymbol(sym);
                            liveHistoricalCandleService.putWarmRedisCache(sym, tf, bars, src, 500);
                            warmed++;
                        }
                    } catch (Exception ignored) {
                        // Best-effort warmup; skip unknown symbols or transient startup hiccups
                    }
                }
            }
            if (warmed > 0) {
                log.info("Pre-warmed Redis candle cache for {} hot (symbol, timeframe) series", warmed);
            }
        }, "kestrel-candle-cache-warmer");
        warmer.setDaemon(true);
        warmer.setPriority(Thread.MIN_PRIORITY);
        warmer.start();
    }

    /**
     * Low-priority startup queueing for Binance pairs (default ON) across commonly used timeframes.
     */
    public void enqueueStartupDeepBackfills() {
        if (!properties.getMarketdata().getDeepBackfill().isEnabled()
                || !properties.getMarketdata().getDeepBackfill().isBinanceEnabled()) {
            return;
        }
        int target = properties.getMarketdata().getDeepBackfill().getTargetBars();
        List<Timeframe> startupTfs = List.of(Timeframe.M1, Timeframe.M5, Timeframe.M15, Timeframe.H1, Timeframe.H4, Timeframe.D1);
        for (String crypto : BinanceRestClient.KESTREL_TO_BINANCE.keySet()) {
            for (Timeframe tf : startupTfs) {
                enqueue(crypto, tf, target, PRIORITY_BACKGROUND);
            }
        }
    }

    public List<CandleBackfillStateRepository.StoredSeriesStats> listAllHistoryStatus() {
        return stateRepository.listAllSeriesHistoryStatus();
    }

    public boolean isBackpressureActive() {
        KestrelProperties.DeepBackfill cfg = properties.getMarketdata().getDeepBackfill();
        if (kafkaLagMetrics != null && cfg.getMaxKafkaLag() > 0) {
            try {
                double lag = kafkaLagMetrics.computeMaxLag();
                if (lag > cfg.getMaxKafkaLag()) {
                    return true;
                }
            } catch (Exception ignored) {
                // Best-effort check; never fail worker on metrics read
            }
        }
        if (dataSource instanceof HikariDataSource hikari) {
            try {
                HikariPoolMXBean pool = hikari.getHikariPoolMXBean();
                int maxPool = hikari.getMaximumPoolSize();
                if (pool != null && maxPool > 0) {
                    double ratio = pool.getActiveConnections() / (double) maxPool;
                    if (ratio >= cfg.getMaxPoolUsageRatio()) {
                        return true;
                    }
                }
            } catch (Exception ignored) {
                // Best-effort check
            }
        }
        return false;
    }

    private void workerLoop() {
        while (running.get() && !Thread.currentThread().isInterrupted()) {
            try {
                BackfillTask task = queue.take();
                String key = task.symbol() + "|" + task.timeframe().getCode();
                activeKeys.add(key);
                try {
                    processTask(task);
                } finally {
                    activeKeys.remove(key);
                    queuedOrActiveKeys.remove(key);
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                break;
            } catch (Exception ex) {
                log.warn("Deep backfill worker caught unexpected error: {}", ex.getClass().getSimpleName());
            }
        }
    }

    /**
     * Package-private synchronous execution of a single deep backfill task (used by worker thread
     * and deterministic unit tests). Never holds a DB connection across provider HTTP requests.
     */
    void processTask(BackfillTask task) throws InterruptedException {
        String normalized = task.symbol();
        Timeframe timeframe = task.timeframe();
        String provider = resolveProviderForSymbol(normalized);
        if (!isProviderEnabledForDeepBackfill(provider)) {
            return;
        }

        Optional<SymbolEntity> maybeSymbol = symbolRepository.findBySymbol(normalized);
        if (maybeSymbol.isEmpty() || !maybeSymbol.get().isActive()) {
            return;
        }
        SymbolEntity symbol = maybeSymbol.get();
        int targetBars = targetDepthFor(timeframe, task.targetBars());

        // Short DB read: check current depth and persisted resumable state
        Optional<CandleBackfillStateRepository.BackfillStateRow> existingState =
                safeFindState(symbol.getId(), timeframe);
        long storedCount = candleReadRepository.countByIdSymbolIdAndIdTimeframe(symbol.getId(), timeframe);
        Instant oldestOpen = candleReadRepository.findOldestOpenTime(symbol.getId(), timeframe).orElse(null);
        Instant newestOpen = candleReadRepository.findNewestOpenTime(symbol.getId(), timeframe).orElse(null);

        if (storedCount >= targetBars) {
            safeUpsertState(symbol.getId(), timeframe, provider, "COMPLETE", targetBars,
                    (int) storedCount, (int) storedCount, oldestOpen, newestOpen, null);
            return;
        }
        if (existingState.isPresent() && "EXHAUSTED".equalsIgnoreCase(existingState.get().status())) {
            exhaustedKeys.add(normalized + "|" + timeframe.getCode());
            return;
        }

        safeUpsertState(symbol.getId(), timeframe, provider, "RUNNING", targetBars,
                (int) storedCount, (int) storedCount, oldestOpen, newestOpen, null);

        int maxPages = Math.max(1, (int) Math.ceil((targetBars - storedCount) / 1000.0) + 2);
        long pageDelayMs = Math.max(0L, properties.getMarketdata().getDeepBackfill().getPageDelayMs());

        for (int page = 0; page < maxPages; page++) {
            if (storedCount >= targetBars) {
                safeUpsertState(symbol.getId(), timeframe, provider, "COMPLETE", targetBars,
                        (int) storedCount, (int) storedCount, oldestOpen, newestOpen, null);
                return;
            }

            // Backpressure guard (Kafka lag / Hikari pool usage) with zero DB connections held
            if (!waitForBackpressureClear()) {
                safeUpsertState(symbol.getId(), timeframe, provider, "PARTIAL", targetBars,
                        (int) storedCount, (int) storedCount, oldestOpen, newestOpen, "PAUSED_BACKPRESSURE");
                return;
            }

            // Provider RPM cap guard
            acquireProviderRateSlot();

            int providerPageCap = "twelvedata".equals(provider) ? 2500 : BinanceRestClient.MAX_KLINES_PER_REQUEST;
            int needed = (int) Math.min(providerPageCap, Math.max(100, targetBars - storedCount));
            // On the first Twelve Data deep-backfill pass for a series with < 1500 bars (e.g., Forex/Gold
            // with Biquote or offline gaps), fetch the latest 2500 continuous bars first to stitch gaps,
            // reconciling with any live tick-built forming bar; subsequent pages walk backward via end_date.
            boolean stitchLatestWindow = "twelvedata".equals(provider) && page == 0 && storedCount < 1500;
            Instant cursorOldest = stitchLatestWindow ? null : oldestOpen;
            Long endTimeMs = cursorOldest != null ? Math.max(1L, cursorOldest.toEpochMilli() - 1L) : null;

            PageFetchOutcome outcome = fetchOlderPage(provider, symbol, timeframe, needed, cursorOldest, endTimeMs);
            if (!outcome.providerReachable()) {
                safeUpsertState(symbol.getId(), timeframe, provider, storedCount > 0 ? "PARTIAL" : "FAILED",
                        targetBars, (int) storedCount, (int) storedCount, oldestOpen, newestOpen, outcome.failureReason());
                return;
            }

            List<CandleBatchWriter.CandleRow> rowsToSave = stitchLatestWindow
                    ? (liveHistoricalCandleService != null
                            ? liveHistoricalCandleService.reconcileWithLiveFormingBar(symbol, timeframe, outcome.rows())
                            : outcome.rows())
                    : filterStrictlyOlder(outcome.rows(), oldestOpen);
            if (rowsToSave.isEmpty()) {
                exhaustedKeys.add(normalized + "|" + timeframe.getCode());
                safeUpsertState(symbol.getId(), timeframe, provider, "EXHAUSTED", targetBars,
                        (int) storedCount, (int) storedCount, oldestOpen, newestOpen, null);
                return;
            }

            // Short DB write: upsert-only, preserving live tick-built seam
            candleBatchWriter.upsertBatch(rowsToSave);
            marketDataQueryService.evictDepthCutoffCache(symbol.getId(), timeframe);
            if (stitchLatestWindow && liveHistoricalCandleService != null) {
                List<com.kestrel.marketdata.application.CandleView> latestTail = rowsToSave.stream()
                        .skip(Math.max(0, rowsToSave.size() - 500))
                        .map(r -> new com.kestrel.marketdata.application.CandleView(
                                r.openTime().getEpochSecond(),
                                r.open().doubleValue(),
                                r.high().doubleValue(),
                                r.low().doubleValue(),
                                r.close().doubleValue(),
                                r.volume().doubleValue()))
                        .toList();
                liveHistoricalCandleService.putWarmRedisCache(normalized, timeframe, latestTail, provider, 500);
            }

            Instant batchOldest = rowsToSave.stream()
                    .map(CandleBatchWriter.CandleRow::openTime)
                    .min(Comparator.naturalOrder())
                    .orElse(oldestOpen);
            Instant batchNewest = rowsToSave.stream()
                    .map(CandleBatchWriter.CandleRow::openTime)
                    .max(Comparator.naturalOrder())
                    .orElse(newestOpen);
            oldestOpen = (oldestOpen == null || (batchOldest != null && batchOldest.isBefore(oldestOpen)))
                    ? batchOldest : oldestOpen;
            newestOpen = (newestOpen == null || (batchNewest != null && batchNewest.isAfter(newestOpen)))
                    ? batchNewest : newestOpen;
            storedCount = candleReadRepository.countByIdSymbolIdAndIdTimeframe(symbol.getId(), timeframe);

            boolean reachedTarget = storedCount >= targetBars;
            boolean providerDepleted = outcome.providerDepleted() || (rowsToSave.size() < Math.min(needed, 50) && !reachedTarget);
            String status = reachedTarget ? "COMPLETE" : (providerDepleted ? "EXHAUSTED" : "PARTIAL");

            if ("EXHAUSTED".equals(status)) {
                exhaustedKeys.add(normalized + "|" + timeframe.getCode());
            }

            safeUpsertState(symbol.getId(), timeframe, provider, status, targetBars,
                    (int) storedCount, (int) storedCount, oldestOpen, newestOpen, null);

            if (liveHistoricalCandleService != null) {
                liveHistoricalCandleService.notifyCandlesRefreshed(normalized, timeframe, (int) storedCount, provider);
            }

            log.info("Deep backfill page: provider={} symbol={} timeframe={} added={} stored={}/{} status={}",
                    provider, normalized, timeframe.getCode(), rowsToSave.size(), storedCount, targetBars, status);

            if ("COMPLETE".equals(status) || "EXHAUSTED".equals(status)) {
                return;
            }
            if (pageDelayMs > 0) {
                sleeper.sleep(pageDelayMs);
            }
        }
    }

    private record PageFetchOutcome(
            List<CandleBatchWriter.CandleRow> rows,
            boolean providerReachable,
            boolean providerDepleted,
            String failureReason
    ) {
    }

    private PageFetchOutcome fetchOlderPage(
            String provider,
            SymbolEntity symbol,
            Timeframe timeframe,
            int limit,
            Instant oldestOpen,
            Long endTimeMs) {
        if ("binance".equals(provider) && binanceRestClient != null) {
            BinanceRestClient.KlineFetchOutcome res =
                    binanceRestClient.fetchKlinesBeforeWithOutcome(symbol, timeframe, limit, endTimeMs);
            boolean depleted = res.providerReachable() && res.candles().size() < Math.min(limit, BinanceRestClient.MAX_KLINES_PER_REQUEST);
            return new PageFetchOutcome(res.candles(), res.providerReachable(), depleted, res.failureReason());
        }
        if ("twelvedata".equals(provider) && twelveDataClient != null) {
            Instant endDate = oldestOpen != null ? oldestOpen.minusSeconds(1) : null;
            TwelveDataClient.CandleFetchOutcome res =
                    twelveDataClient.fetchCandlesBeforeWithOutcome(symbol, timeframe, limit, endDate);
            boolean depleted = res.providerReachable() && res.candles().isEmpty();
            return new PageFetchOutcome(res.candles(), res.providerReachable(), depleted, res.failureReason());
        }
        if (MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE.equals(provider) && biquoteClient != null) {
            // Biquote OHLC endpoint does not support cursor paging; single fetch up to its max depth
            BiquoteClient.OhlcFetchOutcome res =
                    biquoteClient.fetchOhlcCandlesWithOutcome(symbol, timeframe, Math.min(limit, 1000));
            return new PageFetchOutcome(res.candles(), res.providerReachable(), true, res.failureReason());
        }
        return new PageFetchOutcome(List.of(), false, true, "PROVIDER_DISABLED");
    }

    private static List<CandleBatchWriter.CandleRow> filterStrictlyOlder(
            List<CandleBatchWriter.CandleRow> rows,
            Instant oldestExisting) {
        if (rows == null || rows.isEmpty()) {
            return List.of();
        }
        if (oldestExisting == null) {
            return rows;
        }
        return rows.stream()
                .filter(r -> r.openTime() != null && r.openTime().isBefore(oldestExisting))
                .toList();
    }

    boolean waitForBackpressureClear() throws InterruptedException {
        long pauseMs = Math.max(50L, properties.getMarketdata().getDeepBackfill().getPauseCheckDelayMs());
        int maxWaitAttempts = 5;
        for (int i = 0; i < maxWaitAttempts; i++) {
            if (!isBackpressureActive()) {
                return true;
            }
            log.debug("Deep backfill pausing due to Kafka lag or DB pool pressure (attempt {}/{})", i + 1, maxWaitAttempts);
            sleeper.sleep(pauseMs);
        }
        return !isBackpressureActive();
    }

    void acquireProviderRateSlot() throws InterruptedException {
        int maxRpm = Math.max(1, properties.getMarketdata().getDeepBackfill().getMaxRequestsPerMinute());
        while (true) {
            long nowMs = clock.millis();
            long windowStart = nowMs - 60_000L;
            synchronized (providerRequestTimestampsMs) {
                while (!providerRequestTimestampsMs.isEmpty() && providerRequestTimestampsMs.peekFirst() <= windowStart) {
                    providerRequestTimestampsMs.pollFirst();
                }
                if (providerRequestTimestampsMs.size() < maxRpm) {
                    providerRequestTimestampsMs.addLast(nowMs);
                    return;
                }
                long oldest = providerRequestTimestampsMs.peekFirst();
                long waitMs = Math.max(50L, (oldest + 60_000L) - nowMs + 25L);
                sleeper.sleep(waitMs);
            }
        }
    }

    private Optional<CandleBackfillStateRepository.BackfillStateRow> safeFindState(long symbolId, Timeframe tf) {
        try {
            return stateRepository != null ? stateRepository.findBySymbolAndTimeframe(symbolId, tf) : Optional.empty();
        } catch (Exception ex) {
            return Optional.empty();
        }
    }

    private void safeUpsertState(
            long symbolId,
            Timeframe tf,
            String provider,
            String status,
            int targetBars,
            int storedBars,
            int providerDepthBars,
            Instant oldest,
            Instant newest,
            String error) {
        if (stateRepository == null) {
            return;
        }
        try {
            stateRepository.upsertState(
                    symbolId, tf, provider, status, targetBars, storedBars,
                    providerDepthBars, oldest, newest, error, clock.instant());
        } catch (Exception ex) {
            log.debug("Could not persist candle_backfill_state for symbolId={} tf={}: {}",
                    symbolId, tf.getCode(), ex.getClass().getSimpleName());
        }
    }
}
