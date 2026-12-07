package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.ActiveSymbolSubscriptionProvider;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.events.TickType;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

/**
 * Combined real-time market data provider ({@code kestrel.marketdata.provider=live}):
 * <ul>
 *   <li>Streams real sub-second crypto ticks via Binance public WebSocket ({@code BTC/USD},
 *       {@code ETH/USD}, {@code SOL/USD}, {@code XRP/USD}, {@code AVAX/USD}) independently of
 *       Twelve Data health.</li>
 *   <li>Polls latest quotes for Stocks, Forex, Indices, and Commodities via Twelve Data with
 *       strict provider-health gating: pauses during authentication failures/rate limits/outages,
 *       performs single controlled recovery checks once cooldown elapses, probes unknown symbols
 *       only when healthy, excludes confirmed unsupported symbols, and tracks fetched quotes
 *       separately from published ticks and provider failures.</li>
 * </ul>
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.provider", havingValue = "live", matchIfMissing = false)
public class LiveMarketDataProvider implements MarketDataProvider {

    public record PollCycleSummary(
            String mode,
            int requested,
            int fetched,
            int providerFailed,
            int missingQuotes,
            int invalidQuotes,
            int published,
            int creditsUsed,
            boolean retryNext,
            int skippedUnsupported,
            ProviderHealthState providerHealth,
            String errorCategory,
            Integer httpStatus,
            Instant nextRetryAt,
            List<String> symbols
    ) {
    }

    private record LastPublishedQuote(BigDecimal price, Instant providerTimestamp, BigDecimal rawDailyVolume) {
    }

    private final KestrelProperties properties;
    private final SymbolRepository symbolRepository;
    private final TwelveDataClient twelveDataClient;
    private final BiquoteClient biquoteClient;
    private final ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider;
    private final ActiveSymbolSubscriptionProvider activeSubscriptionProvider;
    private final BinanceMarketDataProvider binanceDelegate;
    private final BiquoteMarketDataProvider biquoteDelegate;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicInteger roundRobinCursor = new AtomicInteger(0);
    private final Object batchLock = new Object();
    private final ConcurrentMap<String, LastPublishedQuote> lastPublishedQuotes = new ConcurrentHashMap<>();

    private List<String> pendingRetryBatch = List.of();
    private volatile Consumer<RawTickEvent> tickConsumer;
    private volatile PollCycleSummary lastPollCycleSummary;
    private ScheduledExecutorService pollerExecutor;

    @Autowired
    public LiveMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            TwelveDataClient twelveDataClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider,
            ObjectProvider<ActiveSymbolSubscriptionProvider> activeSubscriptionProvider,
            ObjectProvider<BiquoteClient> biquoteClientProvider) {
        this(
                properties,
                objectMapper,
                symbolRepository,
                twelveDataClient,
                redisQuoteStoreProvider,
                activeSubscriptionProvider != null ? activeSubscriptionProvider.getIfAvailable() : null,
                biquoteClientProvider != null ? biquoteClientProvider.getIfAvailable() : null
        );
    }

    public LiveMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            TwelveDataClient twelveDataClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider) {
        this(properties, objectMapper, symbolRepository, twelveDataClient, redisQuoteStoreProvider,
                (ActiveSymbolSubscriptionProvider) null, (BiquoteClient) null);
    }

    LiveMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            TwelveDataClient twelveDataClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider,
            ActiveSymbolSubscriptionProvider activeSubscriptionProvider) {
        this(properties, objectMapper, symbolRepository, twelveDataClient, redisQuoteStoreProvider,
                activeSubscriptionProvider, null);
    }

    LiveMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            TwelveDataClient twelveDataClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider,
            ActiveSymbolSubscriptionProvider activeSubscriptionProvider,
            BiquoteClient biquoteClient) {
        this.properties = properties;
        this.symbolRepository = symbolRepository;
        this.twelveDataClient = twelveDataClient;
        this.biquoteClient = biquoteClient;
        this.redisQuoteStoreProvider = redisQuoteStoreProvider;
        this.activeSubscriptionProvider = activeSubscriptionProvider;
        MarketDataProviderHealthRegistry healthRegistry =
                twelveDataClient != null ? twelveDataClient.getHealthRegistry() : null;
        this.binanceDelegate = new BinanceMarketDataProvider(properties, objectMapper, healthRegistry);
        this.biquoteDelegate = biquoteClient != null
                ? new BiquoteMarketDataProvider(
                        properties, objectMapper, symbolRepository, biquoteClient,
                        redisQuoteStoreProvider, activeSubscriptionProvider)
                : null;
    }

    @Override
    public String name() {
        return "live";
    }

    @Override
    public synchronized void start(Consumer<RawTickEvent> tickConsumer) {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        this.tickConsumer = tickConsumer;

        // 1. Always start Binance WebSocket for Crypto independently of other providers
        binanceDelegate.start(tickConsumer);

        // 2. Start keyless Biquote SignalR + fast batch poller for Forex, Gold (XAU/USD), and Indices
        boolean biquoteActive = biquoteDelegate != null && biquoteClient != null && biquoteClient.isConfigured();
        if (biquoteActive) {
            biquoteDelegate.start(tickConsumer);
        }

        // 3. Start Twelve Data poller for Stocks (and as secondary fallback when Biquote is disabled/unavailable)
        long intervalMs = Math.max(15_000L, properties.getMarketdata().getTwelveData().getPollIntervalMs());
        if (twelveDataClient.isConfigured()) {
            this.pollerExecutor = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "kestrel-twelvedata-poller");
                t.setDaemon(true);
                return t;
            });
            this.pollerExecutor.scheduleAtFixedRate(
                    this::pollNextTwelveDataBatch,
                    3_000L,
                    intervalMs,
                    TimeUnit.MILLISECONDS
            );
            log.info("Started LiveMarketDataProvider (Binance WS + Biquote={} + Twelve Data poller every {}ms, batchSize={})",
                    biquoteActive, intervalMs, properties.getMarketdata().getTwelveData().getBatchSize());
        } else {
            log.info("TWELVE_DATA_API_KEY not configured; LiveMarketDataProvider running Binance WS (Crypto) + Biquote={} (Forex/Gold/Indices)",
                    biquoteActive);
        }
    }

    @Override
    public synchronized void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        binanceDelegate.stop();
        if (biquoteDelegate != null) {
            biquoteDelegate.stop();
        }
        if (pollerExecutor != null) {
            pollerExecutor.shutdownNow();
            pollerExecutor = null;
        }
        synchronized (batchLock) {
            pendingRetryBatch = List.of();
        }
        lastPublishedQuotes.clear();
        log.info("Stopped LiveMarketDataProvider");
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    void enableForPollTesting(Consumer<RawTickEvent> consumer) {
        this.tickConsumer = consumer;
        this.running.set(true);
    }

    BinanceMarketDataProvider getBinanceDelegate() {
        return binanceDelegate;
    }

    BiquoteMarketDataProvider getBiquoteDelegate() {
        return biquoteDelegate;
    }

    private boolean isBiquoteActivelyServing() {
        if (biquoteClient == null || !biquoteClient.isConfigured()) {
            return false;
        }
        ProviderHealthState state = biquoteClient.getHealthSnapshot().status();
        return state == ProviderHealthState.HEALTHY || state == ProviderHealthState.DEGRADED;
    }

    PollCycleSummary getLastPollCycleSummary() {
        return lastPollCycleSummary;
    }

    /**
     * Executes one health-aware Twelve Data poll cycle:
     * <ol>
     *   <li>Checks provider health first; skips polling when {@code AUTHENTICATION_FAILED},
     *       {@code RATE_LIMITED}, {@code TEMPORARILY_UNAVAILABLE} (before {@code nextRetryAt}),
     *       or {@code DISABLED}.</li>
     *   <li>If a recovery cooldown has elapsed, performs a single controlled recovery check.</li>
     *   <li>Excludes all confirmed {@code UNSUPPORTED} symbols from the negative cache.</li>
     *   <li>Retries any transiently failed batch from the previous cycle first.</li>
     *   <li>Probes an {@code UNKNOWN} symbol alone ONLY when provider health is {@code HEALTHY}.</li>
     *   <li>Batches {@code SUPPORTED} symbols in round-robin rotation.</li>
     * </ol>
     */
    void pollNextTwelveDataBatch() {
        if (!running.get()) {
            return;
        }
        synchronized (batchLock) {
            try {
                MarketDataProviderHealthRegistry healthRegistry = twelveDataClient.getHealthRegistry();
                if (healthRegistry != null && !healthRegistry.isRequestAllowed(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA)) {
                    ProviderHealthSnapshot snap = healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA);
                    lastPollCycleSummary = new PollCycleSummary(
                            "paused", 0, 0, 0, 0, 0, 0, 0, false, 0,
                            snap.status(), snap.errorCategory(), snap.lastHttpStatus(), snap.nextRetryAt(), List.of()
                    );
                    log.info("TwelveData cycle summary: provider=twelvedata mode=paused requested=0 fetched=0 published=0 providerFailed=0 creditsUsed=0 providerHealth={} errorCategory={} nextRetryAt={}",
                            snap.status(), snap.errorCategory(), snap.nextRetryAt());
                    return;
                }

                boolean biquoteServing = isBiquoteActivelyServing();
                List<SymbolEntity> allNonCrypto = symbolRepository.findByActiveTrueOrderByIdAsc().stream()
                        .filter(s -> !BinanceRestClient.KESTREL_TO_BINANCE.containsKey(s.getSymbol()))
                        .filter(s -> !(biquoteServing && biquoteClient.supportsSymbol(s.getSymbol())))
                        .toList();
                if (allNonCrypto.isEmpty()) {
                    return;
                }

                TwelveDataSymbolRegistry registry = twelveDataClient.getSymbolRegistry();
                Set<String> activeChartSymbols = activeSubscriptionProvider != null
                        ? activeSubscriptionProvider.getActiveCandleSymbols()
                        : Set.of();

                List<SymbolEntity> eligible = new ArrayList<>();
                List<SymbolEntity> supportedOnly = new ArrayList<>();
                List<SymbolEntity> activeSupported = new ArrayList<>();
                SymbolEntity firstActiveNeedingProbe = null;
                SymbolEntity firstNeedingProbe = null;
                int skippedUnsupported = 0;

                Map<String, SymbolEntity> eligibleByCode = new LinkedHashMap<>();
                for (SymbolEntity entity : allNonCrypto) {
                    TwelveDataSymbolRegistry.SymbolSupportStatus status = registry != null
                            ? registry.getStatus(entity.getSymbol())
                            : TwelveDataSymbolRegistry.SymbolSupportStatus.SUPPORTED;
                    if (status == TwelveDataSymbolRegistry.SymbolSupportStatus.UNSUPPORTED) {
                        skippedUnsupported++;
                        continue;
                    }
                    eligible.add(entity);
                    eligibleByCode.put(entity.getSymbol(), entity);
                    boolean isActivelyViewed = activeChartSymbols.contains(entity.getSymbol());
                    if (status == TwelveDataSymbolRegistry.SymbolSupportStatus.UNKNOWN) {
                        if (isActivelyViewed && firstActiveNeedingProbe == null) {
                            firstActiveNeedingProbe = entity;
                        }
                        if (firstNeedingProbe == null) {
                            firstNeedingProbe = entity;
                        }
                    } else {
                        supportedOnly.add(entity);
                        if (isActivelyViewed) {
                            activeSupported.add(entity);
                        }
                    }
                }

                if (eligible.isEmpty()) {
                    ProviderHealthState hState = healthRegistry != null
                            ? healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA).status()
                            : ProviderHealthState.HEALTHY;
                    lastPollCycleSummary = new PollCycleSummary(
                            "skip", 0, 0, 0, 0, 0, 0, 0, false, skippedUnsupported,
                            hState, "ALL_UNSUPPORTED", null, null, List.of()
                    );
                    log.info("TwelveData cycle summary: provider=twelvedata mode=skip requested=0 fetched=0 published=0 providerFailed=0 reason=ALL_UNSUPPORTED creditsUsed=0 skippedUnsupported={} providerHealth={}",
                            skippedUnsupported, hState);
                    return;
                }

                List<SymbolEntity> batchEntities = new ArrayList<>();
                List<String> batchCodes = new ArrayList<>();
                String mode = "batch";

                boolean recoveryDue = healthRegistry != null
                        && healthRegistry.isRecoveryCheckDue(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA);
                boolean healthyForDiscovery = healthRegistry == null
                        || healthRegistry.isHealthyForDiscoveryProbes(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA);

                if (recoveryDue) {
                    // Single controlled recovery probe: prefer an actively viewed or previously supported symbol
                    SymbolEntity candidate = !activeSupported.isEmpty()
                            ? activeSupported.get(0)
                            : (!supportedOnly.isEmpty() ? supportedOnly.get(0) : eligible.get(0));
                    batchEntities.add(candidate);
                    batchCodes.add(candidate.getSymbol());
                    mode = "recovery";
                } else {
                    // 1. Failed batch from previous cycle is retried first
                    if (!pendingRetryBatch.isEmpty()) {
                        for (String code : pendingRetryBatch) {
                            SymbolEntity entity = eligibleByCode.get(code);
                            if (entity != null) {
                                batchEntities.add(entity);
                                batchCodes.add(code);
                            }
                        }
                        if (!batchEntities.isEmpty()) {
                            mode = "retry";
                        }
                    }

                    // 2. If an actively viewed chart symbol (e.g. GBP/USD) is UNKNOWN, probe it first
                    if (batchEntities.isEmpty() && firstActiveNeedingProbe != null && healthyForDiscovery) {
                        batchEntities.add(firstActiveNeedingProbe);
                        batchCodes.add(firstActiveNeedingProbe.getSymbol());
                        mode = "probe_active";
                    }

                    // 3. Prioritize actively viewed SUPPORTED chart symbols every cycle, filling remaining batch slots via round-robin
                    if (batchEntities.isEmpty() && !activeSupported.isEmpty()) {
                        int maxBatch = Math.max(1, properties.getMarketdata().getTwelveData().getBatchSize());
                        Set<String> picked = new LinkedHashSet<>();
                        for (SymbolEntity active : activeSupported) {
                            if (batchEntities.size() >= maxBatch) {
                                break;
                            }
                            if (picked.add(active.getSymbol())) {
                                batchEntities.add(active);
                                batchCodes.add(active.getSymbol());
                            }
                        }
                        List<SymbolEntity> backgroundPool = supportedOnly.stream()
                                .filter(e -> !picked.contains(e.getSymbol()))
                                .toList();
                        int remaining = Math.min(maxBatch - batchEntities.size(), backgroundPool.size());
                        if (remaining > 0) {
                            int start = Math.floorMod(roundRobinCursor.getAndAdd(remaining), backgroundPool.size());
                            for (int i = 0; i < remaining; i++) {
                                SymbolEntity entity = backgroundPool.get((start + i) % backgroundPool.size());
                                batchEntities.add(entity);
                                batchCodes.add(entity.getSymbol());
                            }
                        }
                        mode = "priority_batch";
                    }

                    // 4. Background discovery probe of an UNKNOWN symbol alone once when no active chart needs polling
                    if (batchEntities.isEmpty() && firstNeedingProbe != null && healthyForDiscovery) {
                        batchEntities.add(firstNeedingProbe);
                        batchCodes.add(firstNeedingProbe.getSymbol());
                        mode = "probe";
                    }

                    // 5. Normal round-robin batch over SUPPORTED symbols (if degraded & no supported yet, wait)
                    if (batchEntities.isEmpty()) {
                        if (supportedOnly.isEmpty() && !healthyForDiscovery) {
                            ProviderHealthSnapshot snap = healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA);
                            lastPollCycleSummary = new PollCycleSummary(
                                    "skip", 0, 0, 0, 0, 0, 0, 0, false, skippedUnsupported,
                                    snap.status(), "AWAITING_HEALTHY_FOR_PROBE", snap.lastHttpStatus(), snap.nextRetryAt(), List.of()
                            );
                            log.info("TwelveData cycle summary: provider=twelvedata mode=skip requested=0 fetched=0 published=0 providerFailed=0 reason=AWAITING_HEALTHY_FOR_PROBE providerHealth={}",
                                    snap.status());
                            return;
                        }
                        List<SymbolEntity> pool = supportedOnly.isEmpty() ? eligible : supportedOnly;
                        int batchSize = Math.max(1, Math.min(properties.getMarketdata().getTwelveData().getBatchSize(), pool.size()));
                        int start = Math.floorMod(roundRobinCursor.getAndAdd(batchSize), pool.size());
                        for (int i = 0; i < batchSize; i++) {
                            SymbolEntity entity = pool.get((start + i) % pool.size());
                            batchEntities.add(entity);
                            batchCodes.add(entity.getSymbol());
                        }
                    }
                }

                TwelveDataClient.QuoteBatchOutcome outcome = twelveDataClient.fetchLatestQuotesWithOutcome(batchCodes);
                Map<String, TwelveDataClient.QuoteSnapshot> quotes = outcome.quotes() != null ? outcome.quotes() : Map.of();
                ProviderHealthSnapshot healthAfter = healthRegistry != null
                        ? healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA)
                        : new ProviderHealthSnapshot(
                                MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA,
                                outcome.providerHealthState() != null ? outcome.providerHealthState() : ProviderHealthState.HEALTHY,
                                null, null, null, 0, null,
                                outcome.errorCategory() != null ? outcome.errorCategory().name() : "NONE",
                                outcome.httpStatus(), null
                        );

                boolean providerLevelFailure = outcome.errorCategory() == TwelveDataClient.ErrorCategory.AUTHENTICATION_FAILED
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.ACCOUNT_PERMISSION_DENIED
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.RATE_LIMITED
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.PROVIDER_PAUSED
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.BUDGET_EXHAUSTED
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.TRANSIENT_NETWORK
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.TRANSIENT_SERVER
                        || outcome.errorCategory() == TwelveDataClient.ErrorCategory.CONFIG_ERROR;

                if (outcome.retryBatchNextCycle()) {
                    pendingRetryBatch = List.copyOf(batchCodes);
                    lastPollCycleSummary = new PollCycleSummary(
                            mode,
                            outcome.requestedCount(),
                            outcome.succeededCount(),
                            batchCodes.size(),
                            outcome.missingCount(),
                            outcome.invalidCount(),
                            0,
                            outcome.creditsUsed(),
                            true,
                            skippedUnsupported,
                            healthAfter.status(),
                            outcome.errorCategory() != null ? outcome.errorCategory().name() : outcome.failureReason(),
                            outcome.httpStatus(),
                            healthAfter.nextRetryAt(),
                            List.copyOf(batchCodes)
                    );
                    log.info("TwelveData cycle summary: provider=twelvedata mode={} requested={} fetched={} published=0 providerFailed={} missing=0 invalid=0 reason={} httpStatus={} errorCategory={} creditsUsed={} retryNext=true skippedUnsupported={} providerHealth={} nextRetryAt={} symbols={}",
                            mode, outcome.requestedCount(), outcome.succeededCount(), batchCodes.size(),
                            outcome.failureReason(), outcome.httpStatus(), outcome.errorCategory(),
                            outcome.creditsUsed(), skippedUnsupported, healthAfter.status(),
                            healthAfter.nextRetryAt(), batchCodes);
                    return;
                }

                pendingRetryBatch = List.of();

                Consumer<RawTickEvent> consumer = this.tickConsumer;
                RedisQuoteStore redisQuoteStore = redisQuoteStoreProvider.getIfAvailable();
                Instant receivedAt = Instant.now();

                int fetchedValid = 0;
                int invalidQuotes = outcome.invalidCount();
                int missingQuotes = outcome.missingCount();
                int published = 0;

                for (SymbolEntity entity : batchEntities) {
                    TwelveDataClient.QuoteSnapshot snap = quotes.get(entity.getSymbol());
                    if (snap == null) {
                        if (!providerLevelFailure && outcome.missingCount() == 0 && outcome.invalidCount() == 0) {
                            missingQuotes++;
                        }
                        continue;
                    }
                    if (snap.price() == null || snap.price().compareTo(BigDecimal.ZERO) <= 0) {
                        invalidQuotes++;
                        continue;
                    }
                    fetchedValid++;

                    int scale = Math.max(0, Math.min(entity.getPriceScale(), 8));
                    BigDecimal price = snap.price().setScale(scale, RoundingMode.HALF_UP);
                    BigDecimal halfSpread = LiveHistoricalCandleService.estimateHalfSpread(entity, price, scale);
                    BigDecimal minTick = BigDecimal.ONE.movePointLeft(scale);
                    BigDecimal bid = price.subtract(halfSpread).max(minTick).setScale(scale, RoundingMode.HALF_UP);
                    BigDecimal ask = price.add(halfSpread).setScale(scale, RoundingMode.HALF_UP);

                    if (redisQuoteStore != null && snap.previousClose() != null) {
                        redisQuoteStore.savePrevClose(
                                entity.getSymbol(),
                                snap.previousClose().setScale(scale, RoundingMode.HALF_UP)
                        );
                    }

                    Instant providerTs = snap.providerTimestamp();
                    Instant eventTs = providerTs != null ? providerTs : receivedAt;
                    LastPublishedQuote prevPublished = lastPublishedQuotes.get(entity.getSymbol());
                    if (prevPublished != null
                            && providerTs != null
                            && providerTs.equals(prevPublished.providerTimestamp())
                            && price.compareTo(prevPublished.price()) == 0) {
                        // Identical provider timestamp & price (e.g. closed market): do not fabricate duplicate ticks
                        continue;
                    }

                    BigDecimal incrementalVolume = computeIncrementalPollVolume(snap.volume(), prevPublished);
                    lastPublishedQuotes.put(
                            entity.getSymbol(),
                            new LastPublishedQuote(price, providerTs, snap.volume())
                    );

                    if (consumer != null) {
                        consumer.accept(new RawTickEvent(
                                entity.getSymbol(),
                                price,
                                bid,
                                ask,
                                incrementalVolume,
                                eventTs,
                                MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA,
                                TickType.POLL,
                                receivedAt
                        ));
                        published++;
                    }
                }

                int providerFailed = providerLevelFailure ? Math.max(0, batchCodes.size() - fetchedValid) : 0;
                lastPollCycleSummary = new PollCycleSummary(
                        mode,
                        batchCodes.size(),
                        fetchedValid,
                        providerFailed,
                        missingQuotes,
                        invalidQuotes,
                        published,
                        outcome.creditsUsed(),
                        false,
                        skippedUnsupported,
                        healthAfter.status(),
                        outcome.errorCategory() != null ? outcome.errorCategory().name() : outcome.failureReason(),
                        outcome.httpStatus(),
                        healthAfter.nextRetryAt(),
                        List.copyOf(batchCodes)
                );

                log.info("TwelveData cycle summary: provider=twelvedata mode={} requested={} fetched={} published={} providerFailed={} missing={} invalid={} reason={} httpStatus={} errorCategory={} creditsUsed={} retryNext=false skippedUnsupported={} providerHealth={} nextRetryAt={} symbols={}",
                        mode, batchCodes.size(), fetchedValid, published, providerFailed, missingQuotes, invalidQuotes,
                        outcome.failureReason(), outcome.httpStatus(), outcome.errorCategory(),
                        outcome.creditsUsed(), skippedUnsupported, healthAfter.status(),
                        healthAfter.nextRetryAt(), batchCodes);
            } catch (Throwable ex) {
                log.error("TwelveData cycle summary: provider=twelvedata failed reason={} message={}",
                        ex.getClass().getName(), ex.getMessage(), ex);
            }
        }
    }

    private static BigDecimal computeIncrementalPollVolume(BigDecimal rawVolume, LastPublishedQuote prevPublished) {
        if (rawVolume == null || rawVolume.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO;
        }
        if (prevPublished == null || prevPublished.rawDailyVolume() == null) {
            // Twelve Data /quote returns cumulative daily volume on equities; avoid spiking the first intraday bar
            return BigDecimal.ZERO;
        }
        BigDecimal delta = rawVolume.subtract(prevPublished.rawDailyVolume());
        return delta.compareTo(BigDecimal.ZERO) > 0 ? delta : BigDecimal.ZERO;
    }
}
