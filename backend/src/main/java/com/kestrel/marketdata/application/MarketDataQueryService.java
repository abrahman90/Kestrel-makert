package com.kestrel.marketdata.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.MarketDataStatus;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.collector.BinanceRestClient;
import com.kestrel.marketdata.collector.BiquoteClient;
import com.kestrel.marketdata.collector.InstrumentSeedCatalog;
import com.kestrel.marketdata.collector.MarketDataProviderHealthRegistry;
import com.kestrel.marketdata.collector.ProviderHealthSnapshot;
import com.kestrel.marketdata.collector.TwelveDataClient;
import com.kestrel.marketdata.collector.TwelveDataSymbolRegistry;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.MaSignal;
import com.kestrel.marketdata.domain.MarketStatus;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

@Service
public class MarketDataQueryService {

    public static final int MAX_CANDLE_LIMIT = 5000;

    private final SymbolRepository symbolRepository;
    private final CandleReadRepository candleReadRepository;
    private final RedisQuoteStore redisQuoteStore;
    private final KestrelProperties properties;
    private final TwelveDataSymbolRegistry symbolRegistry;
    private final TwelveDataClient twelveDataClient;
    private final BiquoteClient biquoteClient;
    private final MarketDataProviderHealthRegistry providerHealthRegistry;
    private final RedisResilienceGuard redisResilienceGuard;
    private final OhlcAggregator ohlcAggregator;
    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    private final ConcurrentMap<Long, CachedStats> statsCache = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, CachedSymbolId> symbolIdCache = new ConcurrentHashMap<>();
    private volatile java.util.Set<String> knownSymbolsCache = java.util.Set.of();
    private volatile long knownSymbolsCacheExpiresAtMs = 0L;
    private final java.util.concurrent.atomic.AtomicLong statsCacheHits = new java.util.concurrent.atomic.AtomicLong(0);
    private final java.util.concurrent.atomic.AtomicLong statsCacheMisses = new java.util.concurrent.atomic.AtomicLong(0);

    private record CachedSymbolId(long symbolId, long expiresAtMillis) {
    }

    public record QuoteFreshness(boolean hasFreshLiveQuote, Long quoteAgeSeconds) {
    }

    private record CachedStats(SymbolStats stats, long expiresAtMillis) {
    }

    private record SymbolStats(
            double prevClose,
            double high24h,
            double low24h,
            double high52w,
            double low52w,
            double volume24h,
            double rsi14,
            MaSignal maSignal,
            List<Double> sparkline,
            Double latestCandleClose,
            Instant latestCandleTime
    ) {
    }

    @Autowired
    public MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            ObjectProvider<TwelveDataSymbolRegistry> symbolRegistryProvider,
            ObjectProvider<TwelveDataClient> twelveDataClientProvider,
            ObjectProvider<RedisResilienceGuard> redisResilienceGuardProvider,
            ObjectProvider<MarketDataProviderHealthRegistry> providerHealthRegistryProvider,
            ObjectProvider<OhlcAggregator> ohlcAggregatorProvider,
            ObjectProvider<BiquoteClient> biquoteClientProvider,
            ObjectProvider<JdbcTemplate> jdbcTemplateProvider) {
        this(
                symbolRepository,
                candleReadRepository,
                redisQuoteStore,
                properties,
                symbolRegistryProvider != null ? symbolRegistryProvider.getIfAvailable() : null,
                twelveDataClientProvider != null ? twelveDataClientProvider.getIfAvailable() : null,
                biquoteClientProvider != null ? biquoteClientProvider.getIfAvailable() : null,
                redisResilienceGuardProvider != null ? redisResilienceGuardProvider.getIfAvailable() : null,
                providerHealthRegistryProvider != null ? providerHealthRegistryProvider.getIfAvailable() : null,
                ohlcAggregatorProvider != null ? ohlcAggregatorProvider.getIfAvailable() : null,
                jdbcTemplateProvider != null ? jdbcTemplateProvider.getIfAvailable() : null,
                Clock.systemUTC()
        );
    }

    MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            Clock clock) {
        this(symbolRepository, candleReadRepository, redisQuoteStore, properties, null, null, null, null, null, null, clock);
    }

    MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            TwelveDataSymbolRegistry symbolRegistry,
            TwelveDataClient twelveDataClient,
            RedisResilienceGuard redisResilienceGuard,
            Clock clock) {
        this(symbolRepository, candleReadRepository, redisQuoteStore, properties,
                symbolRegistry, twelveDataClient, null, redisResilienceGuard, null, null, clock);
    }

    public MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            TwelveDataSymbolRegistry symbolRegistry,
            TwelveDataClient twelveDataClient,
            RedisResilienceGuard redisResilienceGuard,
            MarketDataProviderHealthRegistry providerHealthRegistry,
            Clock clock) {
        this(symbolRepository, candleReadRepository, redisQuoteStore, properties,
                symbolRegistry, twelveDataClient, null, redisResilienceGuard, providerHealthRegistry, null, clock);
    }

    public MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            TwelveDataSymbolRegistry symbolRegistry,
            TwelveDataClient twelveDataClient,
            RedisResilienceGuard redisResilienceGuard,
            MarketDataProviderHealthRegistry providerHealthRegistry,
            OhlcAggregator ohlcAggregator,
            Clock clock) {
        this(symbolRepository, candleReadRepository, redisQuoteStore, properties,
                symbolRegistry, twelveDataClient, null, redisResilienceGuard, providerHealthRegistry, ohlcAggregator, clock);
    }

    public MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            TwelveDataSymbolRegistry symbolRegistry,
            TwelveDataClient twelveDataClient,
            BiquoteClient biquoteClient,
            RedisResilienceGuard redisResilienceGuard,
            MarketDataProviderHealthRegistry providerHealthRegistry,
            OhlcAggregator ohlcAggregator,
            Clock clock) {
        this(symbolRepository, candleReadRepository, redisQuoteStore, properties, symbolRegistry,
                twelveDataClient, biquoteClient, redisResilienceGuard, providerHealthRegistry,
                ohlcAggregator, null, clock);
    }

    public MarketDataQueryService(
            SymbolRepository symbolRepository,
            CandleReadRepository candleReadRepository,
            RedisQuoteStore redisQuoteStore,
            KestrelProperties properties,
            TwelveDataSymbolRegistry symbolRegistry,
            TwelveDataClient twelveDataClient,
            BiquoteClient biquoteClient,
            RedisResilienceGuard redisResilienceGuard,
            MarketDataProviderHealthRegistry providerHealthRegistry,
            OhlcAggregator ohlcAggregator,
            JdbcTemplate jdbcTemplate,
            Clock clock) {
        this.symbolRepository = symbolRepository;
        this.candleReadRepository = candleReadRepository;
        this.redisQuoteStore = redisQuoteStore;
        this.properties = properties;
        this.symbolRegistry = symbolRegistry;
        this.twelveDataClient = twelveDataClient;
        this.biquoteClient = biquoteClient;
        this.redisResilienceGuard = redisResilienceGuard;
        this.providerHealthRegistry = providerHealthRegistry != null
                ? providerHealthRegistry
                : (twelveDataClient != null ? twelveDataClient.getHealthRegistry()
                        : (biquoteClient != null ? biquoteClient.getHealthRegistry() : null));
        this.ohlcAggregator = ohlcAggregator;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    public MarketDataStatusView getMarketStatus() {
        String provider = properties.getMarketdata().getProvider();
        boolean redisAvailable = redisResilienceGuard == null || redisResilienceGuard.isAvailable();
        String redisState = redisResilienceGuard != null
                ? redisResilienceGuard.getState().name()
                : RedisResilienceGuard.CircuitState.CLOSED.name();

        boolean tdConfigured = twelveDataClient != null && twelveDataClient.isConfigured();
        String tdState = twelveDataClient != null
                ? twelveDataClient.getCircuitState().name()
                : TwelveDataClient.CircuitState.CLOSED.name();
        int minUsed = twelveDataClient != null ? twelveDataClient.getMinuteCreditsUsed() : 0;
        int dayUsed = twelveDataClient != null ? twelveDataClient.getDailyCreditsUsed() : 0;

        List<MarketDataStatusView.UnsupportedSymbolView> unsupported = symbolRegistry != null
                ? symbolRegistry.listUnsupported().stream()
                .map(u -> new MarketDataStatusView.UnsupportedSymbolView(
                        u.symbol(), u.reason(), u.markedAt(), u.expiresAt()))
                .toList()
                : List.of();
        List<String> supported = symbolRegistry != null ? symbolRegistry.listSupported() : List.of();

        Map<String, MarketDataStatusView.ProviderHealthView> providerHealthViews = new LinkedHashMap<>();
        if (biquoteClient != null) {
            // Ensure biquote is registered in health status even before the first live tick arrives
            biquoteClient.isConfigured();
            biquoteClient.getHealthSnapshot();
        }
        if (providerHealthRegistry != null) {
            for (Map.Entry<String, ProviderHealthSnapshot> entry : providerHealthRegistry.getAllSnapshots().entrySet()) {
                ProviderHealthSnapshot s = entry.getValue();
                providerHealthViews.put(entry.getKey(), new MarketDataStatusView.ProviderHealthView(
                        s.providerName(),
                        s.status().name(),
                        s.lastSuccessAt(),
                        s.lastFailureAt(),
                        s.lastHealthCheckAt(),
                        s.consecutiveFailures(),
                        s.nextRetryAt(),
                        s.errorCategory(),
                        s.lastHttpStatus(),
                        s.lastErrorSummary()
                ));
            }
        }

        return new MarketDataStatusView(
                provider,
                redisAvailable,
                redisState,
                tdConfigured,
                tdState,
                minUsed,
                dayUsed,
                unsupported,
                supported,
                providerHealthViews
        );
    }

    @Transactional(readOnly = true)
    public List<InstrumentView> listSymbols(String category, String query) {
        List<SymbolEntity> symbols;
        if (category != null && !category.isBlank() && !"All".equalsIgnoreCase(category.trim())) {
            AssetClass assetClass = AssetClass.fromString(category);
            symbols = symbolRepository.findByAssetClassAndActiveTrueOrderByIdAsc(assetClass);
        } else {
            symbols = symbolRepository.findByActiveTrueOrderByIdAsc();
        }

        String q = (query == null) ? "" : query.trim().toLowerCase(Locale.ROOT);
        List<SymbolEntity> filtered = q.isEmpty()
                ? symbols
                : symbols.stream()
                .filter(s -> s.getSymbol().toLowerCase(Locale.ROOT).contains(q)
                        || s.getName().toLowerCase(Locale.ROOT).contains(q)
                        || s.getSector().toLowerCase(Locale.ROOT).contains(q))
                .toList();

        return buildInstrumentViews(filtered);
    }

    @Transactional(readOnly = true)
    public List<InstrumentView> getQuotes(List<String> rawSymbols) {
        if (rawSymbols == null || rawSymbols.isEmpty()) {
            return List.of();
        }
        List<String> normalized = rawSymbols.stream()
                .filter(s -> s != null && !s.isBlank())
                .map(s -> s.trim().toUpperCase(Locale.ROOT))
                .distinct()
                .toList();
        if (normalized.isEmpty()) {
            return List.of();
        }

        Map<String, SymbolEntity> byCode = new LinkedHashMap<>();
        for (SymbolEntity entity : symbolRepository.findBySymbolIn(normalized)) {
            byCode.put(entity.getSymbol(), entity);
        }

        List<SymbolEntity> ordered = new ArrayList<>(normalized.size());
        for (String code : normalized) {
            SymbolEntity entity = byCode.get(code);
            if (entity != null && entity.isActive()) {
                ordered.add(entity);
            }
        }
        return buildInstrumentViews(ordered);
    }

    public record BoundedCandleQueryResult(
            List<CandleView> candles,
            boolean historyLimitReached,
            int historyLimitBars,
            Instant cutoffOpenTime
    ) {
    }

    private record CachedDepthCutoff(Instant cutoffOpenTime, long expiresAtMillis) {
    }

    private final ConcurrentMap<String, CachedDepthCutoff> depthCutoffCache = new ConcurrentHashMap<>();

    public void evictDepthCutoffCache(long symbolId, Timeframe timeframe) {
        if (timeframe == null) {
            return;
        }
        String prefix = symbolId + "|" + timeframe.getCode() + "|";
        depthCutoffCache.keySet().removeIf(k -> k.startsWith(prefix));
    }

    private long resolveSymbolIdFast(String rawSymbol) {
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        long nowMs = clock.millis();
        CachedSymbolId cached = symbolIdCache.get(normalized);
        if (cached != null && nowMs < cached.expiresAtMillis()) {
            return cached.symbolId();
        }
        SymbolEntity symbol = symbolRepository.findBySymbol(normalized)
                .orElseThrow(() -> KestrelException.notFound("SYMBOL_NOT_FOUND", "Unknown symbol: " + rawSymbol));
        symbolIdCache.put(normalized, new CachedSymbolId(symbol.getId(), nowMs + 300_000L));
        return symbol.getId();
    }

    private List<CandleView> queryCandlesJdbcFast(
            long symbolId,
            Timeframe timeframe,
            Instant from,
            Instant to,
            Instant before,
            int limit) {
        String tfCode = timeframe.getCode();
        List<CandleView> rows;
        if (before != null) {
            if (from != null) {
                rows = jdbcTemplate.query(
                        """
                        SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                               open::double precision AS o,
                               high::double precision AS h,
                               low::double precision AS l,
                               close::double precision AS c,
                               volume::double precision AS v
                        FROM candles
                        WHERE symbol_id = ? AND timeframe = ? AND open_time >= ? AND open_time < ?
                        ORDER BY open_time DESC
                        LIMIT ?
                        """,
                        MarketDataQueryService::mapJdbcCandleRow,
                        symbolId, tfCode, Timestamp.from(from), Timestamp.from(before), limit);
            } else {
                // Chunk-pruning fast path: bound lower open_time so TimescaleDB scans ~2-15 chunks
                // instead of planning all 1000+ historical 7-day chunks; fall back only if < limit.
                Instant prunedFrom = computeChunkPruningLowerBound(before, timeframe, limit);
                if (prunedFrom != null) {
                    rows = jdbcTemplate.query(
                            """
                            SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                                   open::double precision AS o,
                                   high::double precision AS h,
                                   low::double precision AS l,
                                   close::double precision AS c,
                                   volume::double precision AS v
                            FROM candles
                            WHERE symbol_id = ? AND timeframe = ? AND open_time >= ? AND open_time < ?
                            ORDER BY open_time DESC
                            LIMIT ?
                            """,
                            MarketDataQueryService::mapJdbcCandleRow,
                            symbolId, tfCode, Timestamp.from(prunedFrom), Timestamp.from(before), limit);
                    if (rows.size() >= limit) {
                        Collections.reverse(rows);
                        return rows;
                    }
                }
                rows = jdbcTemplate.query(
                        """
                        SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                               open::double precision AS o,
                               high::double precision AS h,
                               low::double precision AS l,
                               close::double precision AS c,
                               volume::double precision AS v
                        FROM candles
                        WHERE symbol_id = ? AND timeframe = ? AND open_time < ?
                        ORDER BY open_time DESC
                        LIMIT ?
                        """,
                        MarketDataQueryService::mapJdbcCandleRow,
                        symbolId, tfCode, Timestamp.from(before), limit);
            }
            Collections.reverse(rows);
            return rows;
        }
        if (from == null && to == null) {
            Instant prunedFrom = computeChunkPruningLowerBound(clock.instant(), timeframe, limit);
            if (prunedFrom != null) {
                rows = jdbcTemplate.query(
                        """
                        SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                               open::double precision AS o,
                               high::double precision AS h,
                               low::double precision AS l,
                               close::double precision AS c,
                               volume::double precision AS v
                        FROM candles
                        WHERE symbol_id = ? AND timeframe = ? AND open_time >= ?
                        ORDER BY open_time DESC
                        LIMIT ?
                        """,
                        MarketDataQueryService::mapJdbcCandleRow,
                        symbolId, tfCode, Timestamp.from(prunedFrom), limit);
                if (rows.size() >= limit || (timeframe == Timeframe.D1 && rows.size() >= 200)) {
                    Collections.reverse(rows);
                    return rows;
                }
            }
            rows = jdbcTemplate.query(
                    """
                    SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                           open::double precision AS o,
                           high::double precision AS h,
                           low::double precision AS l,
                           close::double precision AS c,
                           volume::double precision AS v
                    FROM candles
                    WHERE symbol_id = ? AND timeframe = ?
                    ORDER BY open_time DESC
                    LIMIT ?
                    """,
                    MarketDataQueryService::mapJdbcCandleRow,
                    symbolId, tfCode, limit);
            Collections.reverse(rows);
            return rows;
        }
        Instant lower = from != null ? from : Instant.EPOCH;
        Instant upper = to != null ? to : Instant.parse("9999-12-31T23:59:59Z");
        if (to != null) {
            rows = jdbcTemplate.query(
                    """
                    SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                           open::double precision AS o,
                           high::double precision AS h,
                           low::double precision AS l,
                           close::double precision AS c,
                           volume::double precision AS v
                    FROM candles
                    WHERE symbol_id = ? AND timeframe = ? AND open_time >= ? AND open_time <= ?
                    ORDER BY open_time DESC
                    LIMIT ?
                    """,
                    MarketDataQueryService::mapJdbcCandleRow,
                    symbolId, tfCode, Timestamp.from(lower), Timestamp.from(upper), limit);
            Collections.reverse(rows);
            return rows;
        }
        return jdbcTemplate.query(
                """
                SELECT EXTRACT(EPOCH FROM open_time)::bigint AS t,
                       open::double precision AS o,
                       high::double precision AS h,
                       low::double precision AS l,
                       close::double precision AS c,
                       volume::double precision AS v
                FROM candles
                WHERE symbol_id = ? AND timeframe = ? AND open_time >= ? AND open_time <= ?
                ORDER BY open_time ASC
                LIMIT ?
                """,
                MarketDataQueryService::mapJdbcCandleRow,
                symbolId, tfCode, Timestamp.from(lower), Timestamp.from(upper), limit);
    }

    /**
     * Computes a generous lower timestamp bound for TimescaleDB chunk exclusion so latest-500
     * and cursor-paginated queries inspect only a handful of 7-day chunks instead of planning
     * 1000+ historical chunks spanning 20 years of monthly bars.
     */
    private static Instant computeChunkPruningLowerBound(Instant anchor, Timeframe timeframe, int limit) {
        if (anchor == null || timeframe == null) {
            return null;
        }
        long bars = Math.max(50, limit);
        long lookbackSeconds = switch (timeframe) {
            case M1 -> Math.max(14L * 86400L, bars * 60L * 4L);
            case M5 -> Math.max(28L * 86400L, bars * 300L * 4L);
            case M15 -> Math.max(56L * 86400L, bars * 900L * 4L);
            case M30 -> Math.max(90L * 86400L, bars * 1800L * 3L);
            case H1 -> Math.max(150L * 86400L, bars * 3600L * 3L);
            case H4 -> Math.max(365L * 86400L, bars * 14400L * 2L);
            case D1 -> Math.max(800L * 86400L, bars * 86400L * 2L);
            case W1, MO1 -> -1L; // Small total bar counts across multi-year spans; query unbounded
        };
        if (lookbackSeconds <= 0L) {
            return null;
        }
        return anchor.minusSeconds(lookbackSeconds);
    }

    private static CandleView mapJdbcCandleRow(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        return new CandleView(
                rs.getLong("t"),
                rs.getDouble("o"),
                rs.getDouble("h"),
                rs.getDouble("l"),
                rs.getDouble("c"),
                rs.getDouble("v")
        );
    }

    /**
     * Single Redis lookup returning both live-quote freshness and quote age seconds (halves Redis
     * RTT overhead on GET /api/v1/candles compared to separate hasFreshLiveQuote + computeQuoteAgeSeconds calls).
     */
    public QuoteFreshness resolveQuoteFreshness(String rawSymbol, Timeframe timeframe, List<CandleView> candles) {
        Instant now = clock.instant();
        if (rawSymbol != null && !rawSymbol.isBlank()) {
            String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
            Optional<RedisQuoteStore.QuoteRecord> live = redisQuoteStore.getQuote(normalized);
            if (live.isPresent() && live.get().timestamp() != null) {
                long ageSeconds = Math.max(0L, Duration.between(live.get().timestamp(), now).getSeconds());
                long freshWindow = timeframe != null ? Math.max(180L, timeframe.getDurationSeconds() * 2L) : 180L;
                return new QuoteFreshness(ageSeconds <= freshWindow, ageSeconds);
            }
        }
        if (candles != null && !candles.isEmpty()) {
            long latestEpoch = candles.get(candles.size() - 1).time();
            return new QuoteFreshness(false, Math.max(0L, now.getEpochSecond() - latestEpoch));
        }
        return new QuoteFreshness(false, null);
    }

    @Transactional(readOnly = true)
    public BoundedCandleQueryResult getCandlesWithinPlanLimit(
            String rawSymbol,
            Timeframe timeframe,
            Instant from,
            Instant to,
            Instant before,
            int limit,
            int maxHistoryBars) {
        if (rawSymbol == null || rawSymbol.isBlank()) {
            throw KestrelException.badRequest("SYMBOL_REQUIRED", "symbol query parameter is required");
        }
        if (timeframe == null) {
            throw KestrelException.badRequest("INVALID_TIMEFRAME", "Valid timeframe is required");
        }
        if (limit < 1) {
            throw KestrelException.badRequest(
                    "INVALID_LIMIT", "limit must be between 1 and " + MAX_CANDLE_LIMIT);
        }

        int safePlanCap = Math.max(1, maxHistoryBars);
        boolean limitExceededPlan = limit > safePlanCap;
        int effectiveLimit = Math.min(Math.min(limit, safePlanCap), MAX_CANDLE_LIMIT);

        // Hot path: latest window (first load) executes a single indexed query with zero extra DB work.
        if (before == null && from == null && to == null) {
            List<CandleView> latest = getCandles(rawSymbol, timeframe, null, null, null, effectiveLimit);
            return new BoundedCandleQueryResult(latest, limitExceededPlan, safePlanCap, null);
        }

        long symbolId = resolveSymbolIdFast(rawSymbol);
        Instant cutoff = resolveDepthCutoffCached(symbolId, timeframe, safePlanCap);
        boolean limitReached = limitExceededPlan;

        if (cutoff != null) {
            // Strictly older than the plan's oldest allowed bar -> return empty page immediately
            if (before != null && !before.isAfter(cutoff)) {
                return new BoundedCandleQueryResult(List.of(), true, safePlanCap, cutoff);
            }
            if (to != null && to.isBefore(cutoff)) {
                return new BoundedCandleQueryResult(List.of(), true, safePlanCap, cutoff);
            }

            Instant effectiveFrom = from;
            if (effectiveFrom == null) {
                effectiveFrom = cutoff;
            } else if (effectiveFrom.isBefore(cutoff)) {
                effectiveFrom = cutoff;
                limitReached = true;
            }

            List<CandleView> views;
            if (jdbcTemplate != null) {
                views = queryCandlesJdbcFast(symbolId, timeframe, effectiveFrom, to, before, effectiveLimit);
            } else {
                List<CandleEntity> entities;
                if (before != null) {
                    List<CandleEntity> desc = new ArrayList<>(candleReadRepository.findRangeBeforeDescending(
                            symbolId, timeframe, effectiveFrom, before, PageRequest.of(0, effectiveLimit)));
                    Collections.reverse(desc);
                    entities = desc;
                } else if (to != null) {
                    List<CandleEntity> desc = new ArrayList<>(candleReadRepository.findRangeDescendingBounded(
                            symbolId, timeframe, effectiveFrom, to, PageRequest.of(0, effectiveLimit)));
                    Collections.reverse(desc);
                    entities = desc;
                } else {
                    entities = candleReadRepository.findRangeAscending(
                            symbolId, timeframe, effectiveFrom, null, PageRequest.of(0, effectiveLimit));
                }
                views = toCandleViews(entities);
            }
            if (before != null && (views.isEmpty()
                    || views.get(0).time() <= cutoff.getEpochSecond()
                    || (from == null && views.size() < effectiveLimit))) {
                limitReached = true;
            }
            return new BoundedCandleQueryResult(views, limitReached, safePlanCap, cutoff);
        }

        // DB currently stores fewer than safePlanCap bars, so all stored bars are within plan depth
        List<CandleView> views = getCandles(rawSymbol, timeframe, from, to, before, effectiveLimit);
        return new BoundedCandleQueryResult(views, limitReached, safePlanCap, null);
    }

    private Instant resolveDepthCutoffCached(long symbolId, Timeframe timeframe, int maxHistoryBars) {
        String key = symbolId + "|" + timeframe.getCode() + "|" + maxHistoryBars;
        long nowMs = clock.millis();
        CachedDepthCutoff cached = depthCutoffCache.get(key);
        if (cached != null && nowMs < cached.expiresAtMillis()) {
            return cached.cutoffOpenTime();
        }
        List<Instant> rows = candleReadRepository.findOpenTimesDescending(
                symbolId, timeframe, PageRequest.of(Math.max(0, maxHistoryBars - 1), 1));
        Instant cutoff = rows.isEmpty() ? null : rows.get(0);
        depthCutoffCache.put(key, new CachedDepthCutoff(cutoff, nowMs + 15_000L));
        return cutoff;
    }

    private static List<CandleView> toCandleViews(List<CandleEntity> entities) {
        return entities.stream()
                .map(c -> new CandleView(
                        c.getId().getOpenTime().getEpochSecond(),
                        c.getOpen().doubleValue(),
                        c.getHigh().doubleValue(),
                        c.getLow().doubleValue(),
                        c.getClose().doubleValue(),
                        c.getVolume().doubleValue()))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<CandleView> getCandles(
            String rawSymbol,
            Timeframe timeframe,
            Instant from,
            Instant to,
            int limit) {
        return getCandles(rawSymbol, timeframe, from, to, null, limit);
    }

    @Transactional(readOnly = true)
    public List<CandleView> getCandles(
            String rawSymbol,
            Timeframe timeframe,
            Instant from,
            Instant to,
            Instant before,
            int limit) {
        if (rawSymbol == null || rawSymbol.isBlank()) {
            throw KestrelException.badRequest("SYMBOL_REQUIRED", "symbol query parameter is required");
        }
        if (timeframe == null) {
            throw KestrelException.badRequest("INVALID_TIMEFRAME", "Valid timeframe is required");
        }
        if (limit < 1 || limit > MAX_CANDLE_LIMIT) {
            throw KestrelException.badRequest(
                    "INVALID_LIMIT", "limit must be between 1 and " + MAX_CANDLE_LIMIT);
        }

        long symbolId = resolveSymbolIdFast(rawSymbol);
        if (jdbcTemplate != null) {
            return queryCandlesJdbcFast(symbolId, timeframe, from, to, before, limit);
        }

        List<CandleEntity> entities;
        if (before != null) {
            List<CandleEntity> desc = from != null
                    ? new ArrayList<>(candleReadRepository.findRangeBeforeDescending(
                            symbolId, timeframe, from, before, PageRequest.of(0, limit)))
                    : new ArrayList<>(candleReadRepository.findLatestBeforeDescending(
                            symbolId, timeframe, before, PageRequest.of(0, limit)));
            Collections.reverse(desc);
            entities = desc;
        } else if (from == null && to == null) {
            List<CandleEntity> desc = new ArrayList<>(
                    candleReadRepository.findLatestDescending(symbolId, timeframe, PageRequest.of(0, limit)));
            Collections.reverse(desc);
            entities = desc;
        } else {
            entities = candleReadRepository.findRangeAscending(
                    symbolId, timeframe, from, to, PageRequest.of(0, limit));
        }

        return toCandleViews(entities);
    }

    public boolean hasFreshLiveQuote(String rawSymbol, Timeframe timeframe) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return false;
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        Optional<RedisQuoteStore.QuoteRecord> live = redisQuoteStore.getQuote(normalized);
        if (live.isEmpty() || live.get().timestamp() == null) {
            return false;
        }
        long ageSeconds = Math.max(0L, Duration.between(live.get().timestamp(), clock.instant()).getSeconds());
        long freshWindow = Math.max(180L, timeframe.getDurationSeconds() * 2L);
        return ageSeconds <= freshWindow;
    }

    public Long computeQuoteAgeSeconds(String rawSymbol, List<CandleView> candles) {
        Instant now = clock.instant();
        if (rawSymbol != null && !rawSymbol.isBlank()) {
            String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
            Optional<RedisQuoteStore.QuoteRecord> live = redisQuoteStore.getQuote(normalized);
            if (live.isPresent() && live.get().timestamp() != null) {
                return Math.max(0L, Duration.between(live.get().timestamp(), now).getSeconds());
            }
        }
        if (candles != null && !candles.isEmpty()) {
            long latestEpoch = candles.get(candles.size() - 1).time();
            return Math.max(0L, now.getEpochSecond() - latestEpoch);
        }
        return null;
    }

    @Transactional(readOnly = true)
    public SymbolRef requireSymbol(String rawSymbol) {
        if (rawSymbol == null || rawSymbol.isBlank()) {
            throw KestrelException.badRequest("SYMBOL_REQUIRED", "symbol is required");
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        SymbolEntity entity = symbolRepository.findBySymbol(normalized)
                .orElseThrow(() -> KestrelException.notFound("SYMBOL_NOT_FOUND", "Unknown symbol: " + rawSymbol));
        return toRef(entity);
    }

    @Transactional(readOnly = true)
    public Map<String, SymbolRef> findActiveSymbolsByCodes(Collection<String> rawCodes) {
        if (rawCodes == null || rawCodes.isEmpty()) {
            return Map.of();
        }
        List<String> normalized = rawCodes.stream()
                .filter(s -> s != null && !s.isBlank())
                .map(s -> s.trim().toUpperCase(Locale.ROOT))
                .distinct()
                .toList();
        if (normalized.isEmpty()) {
            return Map.of();
        }
        Map<String, SymbolRef> map = new LinkedHashMap<>();
        for (SymbolEntity entity : symbolRepository.findBySymbolIn(normalized)) {
            if (entity.isActive()) {
                map.put(entity.getSymbol(), toRef(entity));
            }
        }
        return map;
    }

    @Transactional(readOnly = true)
    public List<SymbolRef> listAllActiveSymbolRefs() {
        return symbolRepository.findByActiveTrueOrderByIdAsc().stream()
                .map(MarketDataQueryService::toRef)
                .toList();
    }

    @Transactional(readOnly = true)
    public Map<Long, SymbolRef> findSymbolsByIds(Collection<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return Map.of();
        }
        Map<Long, SymbolRef> map = new LinkedHashMap<>();
        for (SymbolEntity entity : symbolRepository.findByIdIn(ids)) {
            map.put(entity.getId(), toRef(entity));
        }
        return map;
    }

    @Transactional(readOnly = true)
    public BigDecimal getCurrentPrice(String rawSymbol) {
        SymbolRef sym = requireSymbol(rawSymbol);
        Optional<RedisQuoteStore.QuoteRecord> quote = redisQuoteStore.getQuote(sym.symbol());
        if (quote.isPresent()) {
            return quote.get().price();
        }
        List<CandleEntity> latest = candleReadRepository.findLatestDescending(
                sym.id(), Timeframe.H1, PageRequest.of(0, 1));
        if (!latest.isEmpty()) {
            return latest.get(0).getClose();
        }
        InstrumentSeedCatalog.SeedProfile seed = InstrumentSeedCatalog.find(sym.symbol())
                .orElseGet(() -> InstrumentSeedCatalog.fallbackFor(sym.symbol(), sym.category(), sym.decimals()));
        return BigDecimal.valueOf(seed.price()).setScale(sym.decimals(), RoundingMode.HALF_UP);
    }

    @Transactional(readOnly = true)
    public boolean isActiveSymbolExact(String symbol) {
        if (symbol == null || symbol.isBlank()) {
            return false;
        }
        return symbolRepository.findBySymbol(symbol)
                .map(s -> s.isActive() && s.getSymbol().equals(symbol))
                .orElse(false);
    }

    public Optional<LatestTickSnapshot> getLatestTickSnapshot(String symbol) {
        if (symbol == null || symbol.isBlank()) {
            return Optional.empty();
        }
        return redisQuoteStore.getQuote(symbol)
                .map(q -> new LatestTickSnapshot(
                        q.symbol(),
                        q.price(),
                        q.bid(),
                        q.ask(),
                        q.timestamp().getEpochSecond()
                ));
    }

    public Optional<CandleUpdateEvent> getLatestFormingCandle(String symbol, Timeframe timeframe) {
        if (ohlcAggregator == null || symbol == null || symbol.isBlank() || timeframe == null) {
            return Optional.empty();
        }
        return ohlcAggregator.getFormingCandle(symbol, timeframe);
    }

    @Transactional(readOnly = true)
    public List<InstrumentSnapshot> listInstrumentSnapshots(String category) {
        return listSymbols(category, null).stream()
                .map(InstrumentSnapshot::from)
                .toList();
    }

    public Optional<FreshQuote> getLiveQuote(String symbol) {
        if (symbol == null || symbol.isBlank()) {
            return Optional.empty();
        }
        String normalized = symbol.trim().toUpperCase(Locale.ROOT);
        return redisQuoteStore.getQuote(normalized)
                .map(q -> new FreshQuote(q.symbol(), q.price(), q.bid(), q.ask(), q.timestamp()));
    }

    public double getStatsCacheHitRatio() {
        long hits = statsCacheHits.get();
        long total = hits + statsCacheMisses.get();
        return total == 0 ? 1.0 : (double) hits / total;
    }

    public long getStatsCacheHits() {
        return statsCacheHits.get();
    }

    public long getStatsCacheMisses() {
        return statsCacheMisses.get();
    }

    public void evictStatsCache() {
        statsCache.clear();
        statsCacheHits.set(0);
        statsCacheMisses.set(0);
    }

    public void evictStatsCacheForSymbol(Long symbolId) {
        if (symbolId != null) {
            statsCache.remove(symbolId);
        }
    }

    private List<InstrumentView> buildInstrumentViews(List<SymbolEntity> symbols) {
        if (symbols.isEmpty()) {
            return List.of();
        }
        Instant now = clock.instant();
        List<String> codes = symbols.stream().map(SymbolEntity::getSymbol).toList();
        Map<String, RedisQuoteStore.QuoteRecord> liveQuotes = redisQuoteStore.getQuotes(codes);

        List<InstrumentView> views = new ArrayList<>(symbols.size());
        for (SymbolEntity symbol : symbols) {
            views.add(assembleInstrumentView(symbol, liveQuotes.get(symbol.getSymbol()), now));
        }
        return views;
    }

    InstrumentView assembleInstrumentView(
            SymbolEntity symbol,
            RedisQuoteStore.QuoteRecord liveQuote,
            Instant now) {

        InstrumentSeedCatalog.SeedProfile seed = InstrumentSeedCatalog.find(symbol.getSymbol())
                .orElseGet(() -> InstrumentSeedCatalog.fallbackFor(
                        symbol.getSymbol(), symbol.getAssetClass(), symbol.getPriceScale()));

        int decimals = symbol.getPriceScale();
        String configuredProvider = properties.getMarketdata().getProvider() == null
                ? "simulated"
                : properties.getMarketdata().getProvider().trim().toLowerCase(Locale.ROOT);
        boolean isSimulated = "simulated".equals(configuredProvider);
        boolean isBinancePair = BinanceRestClient.KESTREL_TO_BINANCE.containsKey(symbol.getSymbol());
        boolean isBiquoteSymbol = biquoteClient != null
                && biquoteClient.isConfigured()
                && biquoteClient.supportsSymbol(symbol.getSymbol());

        // Unsupported Twelve Data symbol in live mode -> expose dataSource='unavailable' & UNAVAILABLE
        // unless served by Binance (crypto) or keyless Biquote (Forex, Gold, Indices)
        if (!isSimulated && !isBinancePair && !isBiquoteSymbol
                && symbolRegistry != null && symbolRegistry.isUnsupported(symbol.getSymbol())) {
            MarketStatus status = InstrumentFormatter.computeMarketStatus(symbol.getAssetClass(), symbol.getExchange(), now);
            return new InstrumentView(
                    symbol.getSymbol(),
                    symbol.getName(),
                    symbol.getExchange(),
                    symbol.getAssetClass(),
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    InstrumentFormatter.formatSpread(symbol.getAssetClass(), 0.0, decimals),
                    0.0,
                    InstrumentFormatter.formatVolumeLabel(symbol.getAssetClass(), 0.0),
                    seed.marketCapBillions(),
                    InstrumentFormatter.formatMarketCapLabel(seed.marketCapBillions()),
                    decimals,
                    status,
                    50.0,
                    MaSignal.NEUTRAL,
                    symbol.getSector(),
                    List.of(),
                    "unavailable",
                    null,
                    MarketDataStatus.UNAVAILABLE,
                    MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA,
                    null,
                    null
            );
        }

        SymbolStats stats = getOrComputeStats(symbol, seed);

        double price;
        double bid;
        double ask;
        Long quoteAgeSeconds;
        String dataSource;
        MarketDataStatus dataStatus;
        String providerName;
        Instant lastUpdatedAt;

        if (liveQuote != null) {
            price = round(liveQuote.price().doubleValue(), decimals);
            bid = round(liveQuote.bid().doubleValue(), decimals);
            ask = round(liveQuote.ask().doubleValue(), decimals);
            lastUpdatedAt = liveQuote.timestamp();
            quoteAgeSeconds = lastUpdatedAt != null
                    ? Math.max(0L, Duration.between(lastUpdatedAt, now).getSeconds())
                    : null;

            boolean seededOrSimulatedQuote = isSimulated
                    || "simulated".equalsIgnoreCase(liveQuote.source());
            if (seededOrSimulatedQuote) {
                dataSource = "simulated";
                dataStatus = MarketDataStatus.SIMULATED;
                providerName = "simulated";
            } else {
                boolean isBiquoteQuote = MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE.equalsIgnoreCase(liveQuote.source())
                        || (isBiquoteSymbol && (liveQuote.source() == null || liveQuote.source().isBlank()));
                dataSource = resolveLiveQuoteDataSource(configuredProvider, isBinancePair, isBiquoteQuote, quoteAgeSeconds);
                providerName = (liveQuote.source() != null && !liveQuote.source().isBlank())
                        ? liveQuote.source().trim().toLowerCase(Locale.ROOT)
                        : (isBinancePair
                                ? MarketDataProviderHealthRegistry.PROVIDER_BINANCE
                                : (isBiquoteSymbol
                                        ? MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE
                                        : MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA));
                dataStatus = resolveLiveQuoteDataStatus(isBinancePair, isBiquoteQuote, dataSource, quoteAgeSeconds);
            }
        } else if (stats.latestCandleClose() != null && stats.latestCandleClose() > 0.0) {
            // Redis unavailable or empty -> fall back to latest candle close from TimescaleDB with db_stale & age
            price = round(stats.latestCandleClose(), decimals);
            double halfSpread = seed.spreadWidth() / 2.0;
            bid = round(Math.max(Math.pow(10, -decimals), price - halfSpread), decimals);
            ask = round(price + halfSpread, decimals);
            lastUpdatedAt = stats.latestCandleTime();
            quoteAgeSeconds = lastUpdatedAt != null
                    ? Math.max(0L, Duration.between(lastUpdatedAt, now).getSeconds())
                    : null;
            if (isSimulated) {
                dataSource = "simulated";
                dataStatus = MarketDataStatus.SIMULATED;
                providerName = "simulated";
            } else {
                dataSource = "db_stale";
                dataStatus = MarketDataStatus.STALE;
                providerName = isBinancePair
                        ? MarketDataProviderHealthRegistry.PROVIDER_BINANCE
                        : (isBiquoteSymbol
                                ? MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE
                                : MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA);
            }
        } else if (isSimulated) {
            price = round(seed.price(), decimals);
            double halfSpread = seed.spreadWidth() / 2.0;
            bid = round(Math.max(Math.pow(10, -decimals), price - halfSpread), decimals);
            ask = round(price + halfSpread, decimals);
            quoteAgeSeconds = null;
            lastUpdatedAt = null;
            dataSource = "simulated";
            dataStatus = MarketDataStatus.SIMULATED;
            providerName = "simulated";
        } else {
            // Live mode with neither Redis quote nor DB candle -> never fabricate a seed price
            price = 0.0;
            bid = 0.0;
            ask = 0.0;
            quoteAgeSeconds = null;
            lastUpdatedAt = null;
            dataSource = "unavailable";
            dataStatus = MarketDataStatus.UNAVAILABLE;
            providerName = isBinancePair
                    ? MarketDataProviderHealthRegistry.PROVIDER_BINANCE
                    : (isBiquoteSymbol
                            ? MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE
                            : MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA);
        }

        double rawPrevClose = (liveQuote != null && liveQuote.prevClose() != null
                && liveQuote.prevClose().compareTo(BigDecimal.ZERO) > 0)
                ? liveQuote.prevClose().doubleValue()
                : stats.prevClose();
        if (liveQuote != null && rawPrevClose > 0.0
                && (liveQuote.prevClose() == null || liveQuote.prevClose().compareTo(BigDecimal.ZERO) <= 0)
                && Math.abs(price - rawPrevClose) / rawPrevClose > 0.25) {
            rawPrevClose = price;
        }
        double prevClose = price == 0.0 && "unavailable".equals(dataSource) ? 0.0 : round(rawPrevClose, decimals);
        double change = round(price - prevClose, decimals);
        double changePercent = prevClose == 0.0 ? 0.0 : round((change / prevClose) * 100.0, 2);
        double high24h = price == 0.0 && "unavailable".equals(dataSource) ? 0.0 : round(Math.max(stats.high24h(), price), decimals);
        double low24h = price == 0.0 && "unavailable".equals(dataSource) ? 0.0 : round(Math.min(stats.low24h(), price), decimals);
        double high52w = price == 0.0 && "unavailable".equals(dataSource) ? 0.0 : round(Math.max(stats.high52w(), high24h), decimals);
        double low52w = price == 0.0 && "unavailable".equals(dataSource) ? 0.0 : round(Math.min(stats.low52w(), low24h), decimals);
        double spreadVal = Math.max(0.0, ask - bid);

        String spreadLabel = InstrumentFormatter.formatSpread(symbol.getAssetClass(), spreadVal, decimals);
        String volumeLabel = InstrumentFormatter.formatVolumeLabel(symbol.getAssetClass(), stats.volume24h());
        Double marketCap = seed.marketCapBillions();
        String marketCapLabel = InstrumentFormatter.formatMarketCapLabel(marketCap);
        MarketStatus status = InstrumentFormatter.computeMarketStatus(symbol.getAssetClass(), symbol.getExchange(), now);

        return new InstrumentView(
                symbol.getSymbol(),
                symbol.getName(),
                symbol.getExchange(),
                symbol.getAssetClass(),
                price,
                prevClose,
                change,
                changePercent,
                high24h,
                low24h,
                high52w,
                low52w,
                bid,
                ask,
                spreadLabel,
                stats.volume24h(),
                volumeLabel,
                marketCap,
                marketCapLabel,
                decimals,
                status,
                stats.rsi14(),
                stats.maSignal(),
                symbol.getSector(),
                stats.sparkline(),
                dataSource,
                quoteAgeSeconds,
                dataStatus,
                providerName,
                lastUpdatedAt,
                quoteAgeSeconds
        );
    }

    private MarketDataStatus resolveLiveQuoteDataStatus(
            boolean isBinancePair,
            boolean isBiquoteQuote,
            String dataSource,
            Long ageSeconds) {
        if (dataSource != null && dataSource.endsWith("_stale")) {
            return MarketDataStatus.STALE;
        }
        if (isBinancePair || isBiquoteQuote) {
            return MarketDataStatus.LIVE;
        }
        long pollSeconds = Math.max(15L, properties.getMarketdata().getTwelveData().getPollIntervalMs() / 1000L);
        if (ageSeconds != null && ageSeconds > pollSeconds) {
            return MarketDataStatus.DELAYED;
        }
        return MarketDataStatus.LIVE;
    }

    private String resolveLiveQuoteDataSource(
            String configuredProvider,
            boolean isBinancePair,
            boolean isBiquoteQuote,
            Long ageSeconds) {
        if ("simulated".equals(configuredProvider)) {
            return "simulated";
        }
        if (isBinancePair) {
            boolean stale = ageSeconds != null && ageSeconds > 60L;
            return stale ? "binance_stale" : "binance";
        }
        if (isBiquoteQuote) {
            boolean stale = ageSeconds != null && ageSeconds > 60L;
            return stale ? "biquote_stale" : MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE;
        }
        long pollSeconds = Math.max(15L, properties.getMarketdata().getTwelveData().getPollIntervalMs() / 1000L);
        long staleThresholdSeconds = Math.max(180L, pollSeconds * 3L);
        boolean stale = ageSeconds != null && ageSeconds > staleThresholdSeconds;
        return stale ? "twelvedata_stale" : "twelvedata";
    }

    private SymbolStats getOrComputeStats(SymbolEntity symbol, InstrumentSeedCatalog.SeedProfile seed) {
        long nowMs = clock.millis();
        CachedStats cached = statsCache.get(symbol.getId());
        if (cached != null && cached.expiresAtMillis() > nowMs) {
            statsCacheHits.incrementAndGet();
            return cached.stats();
        }

        statsCacheMisses.incrementAndGet();
        SymbolStats computed = computeStatsFromCandles(symbol, seed);
        long ttlMs = Math.max(1L, properties.getMarketdata().getStatsCacheTtlSeconds()) * 1000L;
        statsCache.put(symbol.getId(), new CachedStats(computed, nowMs + ttlMs));
        return computed;
    }

    private SymbolStats computeStatsFromCandles(SymbolEntity symbol, InstrumentSeedCatalog.SeedProfile seed) {
        List<CandleEntity> hourlyAsc = new ArrayList<>(
                candleReadRepository.findLatestDescending(symbol.getId(), Timeframe.H1, PageRequest.of(0, 120)));
        Collections.reverse(hourlyAsc);

        List<CandleEntity> dailyAsc = new ArrayList<>(
                candleReadRepository.findLatestDescending(symbol.getId(), Timeframe.D1, PageRequest.of(0, 260)));
        Collections.reverse(dailyAsc);

        if (hourlyAsc.isEmpty()) {
            CandleEntity latestFallback = dailyAsc.isEmpty() ? null : dailyAsc.get(dailyAsc.size() - 1);
            if (latestFallback == null) {
                List<CandleEntity> m1 = candleReadRepository.findLatestDescending(
                        symbol.getId(), Timeframe.M1, PageRequest.of(0, 1));
                if (!m1.isEmpty()) {
                    latestFallback = m1.get(0);
                }
            }
            Double latestClose = latestFallback == null ? null : latestFallback.getClose().doubleValue();
            Instant latestTime = latestFallback == null ? null : latestFallback.getId().getOpenTime();
            double basePrice = latestClose != null ? latestClose : seed.price();
            return new SymbolStats(
                    latestClose != null ? latestClose : seed.prevClose(),
                    basePrice,
                    basePrice,
                    basePrice,
                    basePrice,
                    seed.volume24h(),
                    50.0,
                    MaSignal.NEUTRAL,
                    List.of(basePrice),
                    latestClose,
                    latestTime
            );
        }

        double[] closes = hourlyAsc.stream().mapToDouble(c -> c.getClose().doubleValue()).toArray();
        double rsi14 = TechnicalIndicatorCalculator.latestRsi14(closes);
        MaSignal maSignal = TechnicalIndicatorCalculator.computeMaSignal(closes);

        int last24Start = Math.max(0, hourlyAsc.size() - 24);
        double high24h = Double.NEGATIVE_INFINITY;
        double low24h = Double.POSITIVE_INFINITY;
        double vol24h = 0.0;
        for (int i = last24Start; i < hourlyAsc.size(); i++) {
            CandleEntity c = hourlyAsc.get(i);
            high24h = Math.max(high24h, c.getHigh().doubleValue());
            low24h = Math.min(low24h, c.getLow().doubleValue());
            vol24h += c.getVolume().doubleValue();
        }

        CandleEntity latestHourly = hourlyAsc.get(hourlyAsc.size() - 1);
        double latestHourlyClose = latestHourly.getClose().doubleValue();
        boolean dailyConsistentWithHourly = dailyAsc.size() >= 2
                && latestHourlyClose > 0.0
                && Math.abs(dailyAsc.get(dailyAsc.size() - 1).getClose().doubleValue() - latestHourlyClose) / latestHourlyClose <= 0.15;

        double prevClose;
        if (dailyConsistentWithHourly) {
            prevClose = dailyAsc.get(dailyAsc.size() - 2).getClose().doubleValue();
        } else if (hourlyAsc.size() > 24) {
            prevClose = hourlyAsc.get(hourlyAsc.size() - 25).getClose().doubleValue();
        } else {
            prevClose = seed.prevClose();
        }

        double high52w = high24h;
        double low52w = low24h;
        if (dailyConsistentWithHourly) {
            for (CandleEntity d : dailyAsc) {
                high52w = Math.max(high52w, d.getHigh().doubleValue());
                low52w = Math.min(low52w, d.getLow().doubleValue());
            }
        } else {
            for (CandleEntity h : hourlyAsc) {
                high52w = Math.max(high52w, h.getHigh().doubleValue());
                low52w = Math.min(low52w, h.getLow().doubleValue());
            }
        }

        double[] sparkArr = TechnicalIndicatorCalculator.lastN(closes, 9);
        List<Double> sparkline = new ArrayList<>(sparkArr.length);
        for (double v : sparkArr) {
            sparkline.add(round(v, symbol.getPriceScale()));
        }

        return new SymbolStats(
                prevClose,
                high24h,
                low24h,
                high52w,
                low52w,
                vol24h > 0 ? vol24h : seed.volume24h(),
                rsi14,
                maSignal,
                sparkline,
                latestHourlyClose,
                latestHourly.getId().getOpenTime()
        );
    }

    /**
     * Checks whether a normalized symbol code exists in the {@code symbols} table, using a short
     * 60s in-memory cache (with single-row DB fallback on miss) so analytics batch validation
     * avoids per-event DB queries.
     */
    @Transactional(readOnly = true)
    public boolean symbolExists(String rawSymbol) {
        if (rawSymbol == null || rawSymbol.isBlank()) {
            return false;
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        long nowMs = clock.millis();
        java.util.Set<String> cached = this.knownSymbolsCache;
        if (nowMs >= this.knownSymbolsCacheExpiresAtMs || cached.isEmpty()) {
            java.util.Set<String> refreshed = new java.util.HashSet<>();
            for (SymbolEntity s : symbolRepository.findAll()) {
                if (s.getSymbol() != null && !s.getSymbol().isBlank()) {
                    refreshed.add(s.getSymbol().trim().toUpperCase(Locale.ROOT));
                }
            }
            cached = java.util.Set.copyOf(refreshed);
            this.knownSymbolsCache = cached;
            this.knownSymbolsCacheExpiresAtMs = nowMs + 60_000L;
        }
        if (cached.contains(normalized)) {
            return true;
        }
        if (symbolRepository.findBySymbol(normalized).isPresent()) {
            java.util.Set<String> expanded = new java.util.HashSet<>(cached);
            expanded.add(normalized);
            this.knownSymbolsCache = java.util.Set.copyOf(expanded);
            return true;
        }
        return false;
    }

    private static SymbolRef toRef(SymbolEntity e) {
        return new SymbolRef(
                e.getId(),
                e.getSymbol(),
                e.getName(),
                e.getExchange(),
                e.getAssetClass(),
                e.getSector(),
                e.getPriceScale(),
                e.isActive()
        );
    }

    private static double round(double value, int decimals) {
        if (!Double.isFinite(value)) {
            return 0.0;
        }
        return BigDecimal.valueOf(value).setScale(decimals, RoundingMode.HALF_UP).doubleValue();
    }
}
