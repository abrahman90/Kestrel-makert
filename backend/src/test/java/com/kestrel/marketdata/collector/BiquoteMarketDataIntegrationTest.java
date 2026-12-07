package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.ActiveSymbolSubscriptionProvider;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.events.TickType;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.MarketDataStatus;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.CandleTimeBuckets;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.api.MarketStatusResponse;
import com.kestrel.marketdata.application.InstrumentView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.MarketDataStatusView;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.math.BigDecimal;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpHeaders;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Comprehensive tests for keyless {@code biquote.io} integration covering:
 * - Outbound & inbound symbol normalization (EUR/USD, GBP/JPY, XAU/USD, BTC/USD, Indices)
 * - /api/latest repeated-param batch parsing & active-symbol prioritization
 * - SignalR /hubs/tick JSON protocol handshake, Subscribe, ping, and ReceiveTick streaming
 * - Closed-market (marketState="closed") and duplicate unchanged quote suppression
 * - Historical OHLC candle backfill parsing + ascending sort + OhlcAggregator seeding
 * - MarketDataProviderHealthRegistry (PROVIDER_BIQUOTE) transitions, MarketDataStatusView exposure,
 *   LIVE status resolution (no STALE/DELAYED), and LiveMarketDataProvider primary/fallback routing.
 */
class BiquoteMarketDataIntegrationTest {

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant start) {
            this.now = start;
        }

        void advanceSeconds(long seconds) {
            this.now = this.now.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<String> mockHttp(int status, String body, Map<String, List<String>> headers) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(status);
        when(response.body()).thenReturn(body);
        when(response.headers()).thenReturn(HttpHeaders.of(headers, (k, v) -> true));
        return response;
    }

    private SymbolEntity symbolEntity(long id, String sym, AssetClass assetClass, int scale) {
        return SymbolEntity.builder()
                .id(id)
                .symbol(sym)
                .name(sym)
                .exchange("OANDA")
                .assetClass(assetClass)
                .sector("Markets")
                .priceScale(scale)
                .active(true)
                .build();
    }

    @Test
    void normalizesSymbolsBidirectionallyAndRoutesOnlyNonCryptoForexMetalsAndIndices() {
        KestrelProperties props = new KestrelProperties();
        DefaultProviderSymbolMapper mapper = new DefaultProviderSymbolMapper(props);
        BiquoteClient client = new BiquoteClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                new MarketDataProviderHealthRegistry(),
                mapper,
                Clock.systemUTC(),
                req -> mockHttp(200, "[]", Map.of())
        );

        // Outbound normalization
        assertThat(client.toBiquoteSymbol("EUR/USD")).isEqualTo("EURUSD");
        assertThat(client.toBiquoteSymbol("GBP/JPY")).isEqualTo("GBPJPY");
        assertThat(client.toBiquoteSymbol("XAU/USD")).isEqualTo("XAUUSD");
        assertThat(client.toBiquoteSymbol("BTC/USD")).isEqualTo("BTCUSD");
        assertThat(client.toBiquoteSymbol("SPX")).isEqualTo("US500");
        assertThat(client.toBiquoteSymbol("NDX")).isEqualTo("NAS100");
        assertThat(client.toBiquoteSymbol("DJI")).isEqualTo("US30");
        assertThat(client.toBiquoteSymbol("DAX")).isEqualTo("DE40");
        assertThat(client.toBiquoteSymbol("FTSE")).isEqualTo("UK100");

        // Inbound normalization
        assertThat(client.toCanonicalSymbol("EURUSD")).contains("EUR/USD");
        assertThat(client.toCanonicalSymbol("GBPJPY")).contains("GBP/JPY");
        assertThat(client.toCanonicalSymbol("XAUUSD")).contains("XAU/USD");
        assertThat(client.toCanonicalSymbol("BTCUSD")).contains("BTC/USD");
        assertThat(client.toCanonicalSymbol("US500")).contains("SPX");
        assertThat(client.toCanonicalSymbol("USTEC")).contains("NDX");
        assertThat(client.toCanonicalSymbol("NAS100")).contains("NDX");
        assertThat(client.toCanonicalSymbol("US30")).contains("DJI");
        assertThat(client.toCanonicalSymbol("DE40")).contains("DAX");
        assertThat(client.toCanonicalSymbol("UK100")).contains("FTSE");

        // Routing boundaries: Forex/Gold/Indices supported; Binance crypto & US equities stay on their dedicated providers
        assertThat(client.supportsSymbol("EUR/USD")).isTrue();
        assertThat(client.supportsSymbol("GBP/JPY")).isTrue();
        assertThat(client.supportsSymbol("XAU/USD")).isTrue();
        assertThat(client.supportsSymbol("SPX")).isTrue();
        assertThat(client.supportsSymbol("BTC/USD")).isFalse();
        assertThat(client.supportsSymbol("ETH/USD")).isFalse();
        assertThat(client.supportsSymbol("NVDA")).isFalse();
        assertThat(client.supportsSymbol("NO_SUCH_SYM")).isFalse();

        // Timeframe mapping (1m..1D -> 1d; W1/MO1 fall back)
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.M1)).contains("1m");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.M5)).contains("5m");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.M15)).contains("15m");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.M30)).contains("30m");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.H1)).contains("1h");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.H4)).contains("4h");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.D1)).contains("1d");
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.W1)).isEmpty();
        assertThat(BiquoteClient.toBiquoteInterval(Timeframe.MO1)).isEmpty();
    }

    @Test
    @SuppressWarnings("unchecked")
    void pollsBatchLatestQuotesPrioritizingActiveSymbolsAndSuppressesClosedAndDuplicateQuotes() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T15:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        AtomicReference<String> capturedQuery = new AtomicReference<>();

        String latestJson = """
                [
                  {
                    "symbol": "XAUUSD",
                    "bid": 2648.40,
                    "ask": 2648.80,
                    "mid": 2648.60,
                    "timestamp": "2026-12-04T14:59:59Z",
                    "marketState": "open",
                    "quoteAgeSeconds": 1
                  },
                  {
                    "symbol": "GBPJPY",
                    "bid": 191.420,
                    "ask": 191.450,
                    "mid": 191.435,
                    "timestamp": "2026-12-04T14:59:58Z",
                    "marketState": "open",
                    "quoteAgeSeconds": 2
                  },
                  {
                    "symbol": "EURUSD",
                    "bid": 1.0840,
                    "ask": 1.0842,
                    "mid": 1.0841,
                    "timestamp": "2026-12-02T21:59:00Z",
                    "marketState": "closed",
                    "stale": true,
                    "quoteAgeSeconds": 147659
                  }
                ]
                """;

        BiquoteClient client = new BiquoteClient(
                props,
                mapper,
                healthRegistry,
                new DefaultProviderSymbolMapper(props),
                clock,
                req -> {
                    capturedQuery.set(req.uri().getRawQuery());
                    return mockHttp(200, latestJson, Map.of());
                }
        );

        SymbolEntity eur = symbolEntity(6L, "EUR/USD", AssetClass.FOREX, 4);
        SymbolEntity gbpJpy = symbolEntity(27L, "GBP/JPY", AssetClass.FOREX, 3);
        SymbolEntity xau = symbolEntity(22L, "XAU/USD", AssetClass.COMMODITY, 2);
        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(eur, gbpJpy, xau));

        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(quoteStore);

        // Active chart is XAU/USD; watchlist watches GBP/JPY -> query must put XAUUSD & GBPJPY first!
        ActiveSymbolSubscriptionProvider activeSubs = new ActiveSymbolSubscriptionProvider() {
            @Override
            public Set<String> getActiveCandleSymbols() {
                return Set.of("XAU/USD");
            }

            @Override
            public Set<String> getActiveTickSymbols() {
                return Set.of("GBP/JPY");
            }
        };

        BiquoteMarketDataProvider provider = new BiquoteMarketDataProvider(
                props, mapper, symRepo, client, redisProvider, activeSubs, clock);
        List<RawTickEvent> emitted = new ArrayList<>();
        provider.enableForTesting(emitted::add);

        int firstCount = provider.pollLatestBatchNow();
        assertThat(capturedQuery.get()).isEqualTo("symbols=XAUUSD&symbols=GBPJPY&symbols=EURUSD");
        assertThat(firstCount).isEqualTo(2);
        assertThat(emitted).extracting(RawTickEvent::symbol).containsExactly("XAU/USD", "GBP/JPY");

        RawTickEvent goldTick = emitted.get(0);
        assertThat(goldTick.provider()).isEqualTo(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE);
        assertThat(goldTick.price()).isEqualByComparingTo("2648.60");
        assertThat(goldTick.bid()).isEqualByComparingTo("2648.40");
        assertThat(goldTick.ask()).isEqualByComparingTo("2648.80");
        assertThat(goldTick.timestamp()).isEqualTo(Instant.parse("2026-12-04T14:59:59Z"));
        assertThat(goldTick.receivedAt()).isEqualTo(clock.instant());
        assertThat(goldTick.tickType()).isEqualTo(TickType.POLL);

        // Closed EUR/USD quote was NOT emitted as a live RawTickEvent, but WAS saved to Redis with real timestamp
        verify(quoteStore).saveQuote(
                eq("EUR/USD"),
                eq(new BigDecimal("1.0841")),
                eq(new BigDecimal("1.0840")),
                eq(new BigDecimal("1.0842")),
                eq(BigDecimal.ZERO),
                eq(Instant.parse("2026-12-02T21:59:00Z")),
                eq("biquote"),
                eq(clock.instant())
        );

        // Second poll with identical unchanged prices & timestamps emits 0 duplicate ticks
        int secondCount = provider.pollLatestBatchNow();
        assertThat(secondCount).isZero();
        assertThat(emitted).hasSize(2);
    }

    @Test
    @SuppressWarnings("unchecked")
    void parsesSignalRHandshakeSubscribePingAndFragmentedReceiveTickFrames() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T15:10:00Z"));
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);

        BiquoteClient client = new BiquoteClient(
                props, mapper, healthRegistry, new DefaultProviderSymbolMapper(props), clock,
                req -> mockHttp(200, "[]", Map.of()));

        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(22L, "XAU/USD", AssetClass.COMMODITY, 2),
                symbolEntity(1L, "SPX", AssetClass.INDEX, 2)
        ));
        ObjectProvider<RedisQuoteStore> emptyRedis = mock(ObjectProvider.class);
        when(emptyRedis.getIfAvailable()).thenReturn(null);

        BiquoteMarketDataProvider provider = new BiquoteMarketDataProvider(
                props, mapper, symRepo, client, emptyRedis, null, clock);

        List<RawTickEvent> emitted = new ArrayList<>();
        WebSocket.Listener listener = provider.createSignalRListener(emitted::add);

        List<String> outboundFrames = new ArrayList<>();
        WebSocket mockWs = mock(WebSocket.class);
        when(mockWs.sendText(anyString(), anyBoolean())).thenAnswer(inv -> {
            outboundFrames.add(inv.getArgument(0));
            return CompletableFuture.completedFuture(mockWs);
        });

        // 1. onOpen sends SignalR JSON protocol handshake
        listener.onOpen(mockWs);
        assertThat(outboundFrames).containsExactly("{\"protocol\":\"json\",\"version\":1}\u001e");

        // 2. Server replies {} handshake ack -> client invokes Subscribe(["XAUUSD","US500"])
        listener.onText(mockWs, "{}\u001e", true);
        assertThat(outboundFrames).hasSize(2);
        assertThat(outboundFrames.get(1)).contains("\"target\":\"Subscribe\"", "XAUUSD", "US500");

        // 3. Server sends ping type 6 -> client echoes type 6
        listener.onText(mockWs, "{\"type\":6}\u001e", true);
        assertThat(outboundFrames).hasSize(3);
        assertThat(outboundFrames.get(2)).isEqualTo("{\"type\":6}\u001e");

        // 4. Server streams fragmented ReceiveTick with open Gold + closed SPX in the same batch
        String receiveTick = "{\"type\":1,\"target\":\"ReceiveTick\",\"arguments\":[{"
                + "\"symbol\":\"XAUUSD\",\"bid\":2655.10,\"ask\":2655.50,\"mid\":2655.30,"
                + "\"timestamp\":\"2026-12-04T15:10:00Z\",\"marketState\":\"open\"}]}\u001e"
                + "{\"type\":1,\"target\":\"ReceiveTick\",\"arguments\":[{"
                + "\"symbol\":\"US500\",\"bid\":6050.00,\"ask\":6050.50,\"mid\":6050.25,"
                + "\"timestamp\":\"2026-12-04T15:09:59Z\",\"marketState\":\"closed\"}]}\u001e";
        int midIdx = receiveTick.length() / 2;
        listener.onText(mockWs, receiveTick.substring(0, midIdx), false);
        assertThat(emitted).isEmpty();
        listener.onText(mockWs, receiveTick.substring(midIdx), true);

        // Only open XAU/USD tick emitted; closed US500 suppressed!
        assertThat(emitted).hasSize(1);
        RawTickEvent tick = emitted.get(0);
        assertThat(tick.symbol()).isEqualTo("XAU/USD");
        assertThat(tick.price()).isEqualByComparingTo("2655.30");
        assertThat(tick.bid()).isEqualByComparingTo("2655.10");
        assertThat(tick.ask()).isEqualByComparingTo("2655.50");
        assertThat(tick.provider()).isEqualTo("biquote");
        assertThat(tick.tickType()).isEqualTo(TickType.TRADE);
        assertThat(healthRegistry.getSnapshot("biquote").status()).isEqualTo(ProviderHealthState.HEALTHY);
    }

    @Test
    @SuppressWarnings("unchecked")
    void parsesBiquoteOhlcBackfillAscendingAndSeedsOhlcAggregatorInLiveHistoricalCandleService() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry();

        Instant currentH1 = CandleTimeBuckets.bucketStart(Timeframe.H1, Instant.now());
        Instant prevH1 = currentH1.minusSeconds(3600);

        // Biquote returns bars newest-first with tickVolume when volume == 0
        String ohlcJson = """
                {
                  "symbol": "XAUUSD",
                  "interval": "1h",
                  "bars": [
                    {
                      "openTime": "%s",
                      "open": 2650.00,
                      "high": 2658.50,
                      "low": 2647.20,
                      "close": 2654.10,
                      "volume": 0,
                      "tickVolume": 1420,
                      "isOpen": true
                    },
                    {
                      "openTime": "%s",
                      "open": 2642.00,
                      "high": 2651.00,
                      "low": 2640.50,
                      "close": 2650.00,
                      "volume": 0,
                      "tickVolume": 1180,
                      "isOpen": false
                    }
                  ]
                }
                """.formatted(currentH1.toString(), prevH1.toString());

        AtomicReference<String> requestedPath = new AtomicReference<>();
        BiquoteClient biquoteClient = new BiquoteClient(
                props, mapper, healthRegistry, new DefaultProviderSymbolMapper(props), Clock.systemUTC(),
                req -> {
                    requestedPath.set(req.uri().getPath() + "?" + req.uri().getRawQuery());
                    return mockHttp(200, ohlcJson, Map.of());
                }
        );

        SymbolEntity xau = symbolEntity(22L, "XAU/USD", AssetClass.COMMODITY, 2);
        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findBySymbol("XAU/USD")).thenReturn(Optional.of(xau));

        CandleBatchWriter writer = mock(CandleBatchWriter.class);
        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        MarketDataQueryService queryService = mock(MarketDataQueryService.class);
        BinanceRestClient binanceRest = new BinanceRestClient(props, mapper);
        TwelveDataClient twelveData = mock(TwelveDataClient.class);
        when(twelveData.isConfigured()).thenReturn(false);

        OhlcAggregator aggregator = new OhlcAggregator(new SimpleMeterRegistry());
        ObjectProvider<BiquoteClient> bqProvider = mock(ObjectProvider.class);
        when(bqProvider.getIfAvailable()).thenReturn(biquoteClient);
        ObjectProvider<OhlcAggregator> aggProvider = mock(ObjectProvider.class);
        when(aggProvider.getIfAvailable()).thenReturn(aggregator);

        LiveHistoricalCandleService historicalService = new LiveHistoricalCandleService(
                props, symRepo, writer, quoteStore, queryService, binanceRest, twelveData, bqProvider, aggProvider);

        LiveHistoricalCandleService.RefreshResult result =
                historicalService.ensureFreshRealCandles("XAU/USD", Timeframe.H1, 200);

        assertThat(requestedPath.get()).isEqualTo("/api/XAUUSD/ohlc?interval=1h&limit=200");
        assertThat(result.fresh()).isTrue();
        assertThat(result.dataSource()).isEqualTo("biquote");

        // Verify OhlcAggregator was seeded with current open bar and preserves historical open/low on next live tick!
        aggregator.aggregateForTimeframe(new NormalizedTickEvent(
                22L, "XAU/USD",
                new BigDecimal("2661.00"), new BigDecimal("2660.80"), new BigDecimal("2661.20"),
                BigDecimal.ZERO, currentH1.plusSeconds(120), 2, "biquote", TickType.TRADE, Instant.now()
        ), Timeframe.H1);

        CandleUpdateEvent forming = aggregator.getFormingCandle("XAU/USD", Timeframe.H1).orElseThrow();
        assertThat(forming.open()).isEqualByComparingTo("2650.00");
        assertThat(forming.low()).isEqualByComparingTo("2647.20");
        assertThat(forming.high()).isEqualByComparingTo("2661.00");
        assertThat(forming.close()).isEqualByComparingTo("2661.00");
        assertThat(forming.volume()).isEqualByComparingTo("1420");
    }

    @Test
    @SuppressWarnings("unchecked")
    void tracksBiquoteHealthTransitionsExposesStatusAndMarksBiquoteQuotesLiveWithoutDelayedOrStale() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T15:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");
        props.getMarketdata().getBiquote().setCircuitBreakerFailureThreshold(2);
        props.getMarketdata().getBiquote().setCircuitBreakerOpenSeconds(30L);

        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        AtomicInteger callSeq = new AtomicInteger(0);

        BiquoteClient biquoteClient = new BiquoteClient(
                props, mapper, healthRegistry, new DefaultProviderSymbolMapper(props), clock,
                req -> {
                    int call = callSeq.incrementAndGet();
                    if (call == 1) {
                        return mockHttp(429, "rate limited", Map.of("Retry-After", List.of("20")));
                    }
                    if (call == 2) {
                        throw new HttpConnectTimeoutException("connect timeout");
                    }
                    return mockHttp(200, "[{\"symbol\":\"XAUUSD\",\"bid\":2650.0,\"ask\":2650.4,\"mid\":2650.2,\"timestamp\":\"2026-12-04T15:01:00Z\",\"marketState\":\"open\"}]", Map.of());
                }
        );

        // 1. HTTP 429 -> RATE_LIMITED with Retry-After cooldown
        biquoteClient.fetchLatestTicks(List.of("XAU/USD"));
        assertThat(healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE).status())
                .isEqualTo(ProviderHealthState.RATE_LIMITED);

        // 2. After cooldown -> timeout -> TEMPORARILY_UNAVAILABLE (threshold reached)
        clock.advanceSeconds(25);
        biquoteClient.fetchLatestTicks(List.of("XAU/USD"));
        assertThat(healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE).status())
                .isEqualTo(ProviderHealthState.TEMPORARILY_UNAVAILABLE);

        // 3. After circuit breaker cooldown -> recovery succeeds -> HEALTHY!
        clock.advanceSeconds(35);
        Map<String, BiquoteClient.BiquoteTick> recovered = biquoteClient.fetchLatestTicks(List.of("XAU/USD"));
        assertThat(recovered).containsKey("XAU/USD");
        assertThat(healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE).status())
                .isEqualTo(ProviderHealthState.HEALTHY);

        // 4. Verify MarketDataQueryService exposes biquote in /api/v1/market/status AND marks live quotes LIVE!
        SymbolEntity xau = symbolEntity(22L, "XAU/USD", AssetClass.COMMODITY, 2);
        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findBySymbolIn(List.of("XAU/USD"))).thenReturn(List.of(xau));
        CandleReadRepository candleRepo = mock(CandleReadRepository.class);
        when(candleRepo.findLatestDescending(any(), any(), any())).thenReturn(List.of());
        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        when(quoteStore.getQuotes(anyList())).thenReturn(Map.of(
                "XAU/USD",
                new RedisQuoteStore.QuoteRecord(
                        "XAU/USD", new BigDecimal("2650.20"), new BigDecimal("2650.00"),
                        new BigDecimal("2650.40"), BigDecimal.ZERO, clock.instant().minusSeconds(2),
                        new BigDecimal("2640.00"), "biquote", clock.instant()
                )
        ));

        TwelveDataSymbolRegistry tdRegistry = new TwelveDataSymbolRegistry(props, clock);
        // Even if Twelve Data marked XAU/USD unsupported, Biquote still serves it as LIVE!
        tdRegistry.markUnsupported("XAU/USD", "PLAN_RESTRICTED");

        MarketDataQueryService queryService = new MarketDataQueryService(
                symRepo, candleRepo, quoteStore, props, tdRegistry, null, biquoteClient, null, healthRegistry, null, clock);

        MarketDataStatusView statusView = queryService.getMarketStatus();
        MarketStatusResponse statusResponse = MarketStatusResponse.from(statusView);
        assertThat(statusView.providers()).containsKey(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE);
        assertThat(statusResponse.providers().get("biquote").status()).isEqualTo("HEALTHY");

        List<InstrumentView> quotes = queryService.getQuotes(List.of("XAU/USD"));
        assertThat(quotes).hasSize(1);
        assertThat(quotes.get(0).dataStatus()).isEqualTo(MarketDataStatus.LIVE);
        assertThat(quotes.get(0).dataSource()).isEqualTo("biquote");
        assertThat(quotes.get(0).providerName()).isEqualTo("biquote");
    }

    @Test
    @SuppressWarnings("unchecked")
    void liveMarketDataProviderRoutesForexAndGoldToBiquoteAndFallsBackToTwelveDataWhenBiquoteUnavailable() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T15:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");
        props.getMarketdata().getTwelveData().setApiKey("valid_td_key_1234567890abcdef");
        props.getMarketdata().getTwelveData().setBatchSize(4);

        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);
        TwelveDataSymbolRegistry tdRegistry = new TwelveDataSymbolRegistry(props, clock);
        tdRegistry.markSupported("NVDA");
        tdRegistry.markSupported("XAU/USD");
        tdRegistry.markSupported("GBP/USD");

        BiquoteClient biquoteClient = new BiquoteClient(
                props, mapper, healthRegistry, new DefaultProviderSymbolMapper(props), clock,
                req -> mockHttp(200, "[]", Map.of()));
        healthRegistry.recordSuccess(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE, 200);

        List<List<String>> tdBatches = new ArrayList<>();
        TwelveDataClient tdClient = mock(TwelveDataClient.class);
        when(tdClient.getSymbolRegistry()).thenReturn(tdRegistry);
        when(tdClient.getHealthRegistry()).thenReturn(healthRegistry);
        when(tdClient.fetchLatestQuotesWithOutcome(anyList())).thenAnswer(inv -> {
            List<String> batch = List.copyOf(inv.getArgument(0));
            tdBatches.add(batch);
            return new TwelveDataClient.QuoteBatchOutcome(Map.of(), batch.size(), 0, 0, "OK", batch.size(), false);
        });

        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(16L, "NVDA", AssetClass.STOCK, 2),
                symbolEntity(7L, "GBP/USD", AssetClass.FOREX, 4),
                symbolEntity(22L, "XAU/USD", AssetClass.COMMODITY, 2)
        ));
        ObjectProvider<RedisQuoteStore> emptyRedis = mock(ObjectProvider.class);
        when(emptyRedis.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider liveProvider = new LiveMarketDataProvider(
                props, mapper, symRepo, tdClient, emptyRedis, null, biquoteClient);
        liveProvider.enableForPollTesting(t -> {});

        // When Biquote is HEALTHY -> Twelve Data polls ONLY equity NVDA (never wastes credits on GBP/USD or XAU/USD!)
        liveProvider.pollNextTwelveDataBatch();
        assertThat(tdBatches).containsExactly(List.of("NVDA"));

        // When Biquote goes TEMPORARILY_UNAVAILABLE -> Twelve Data automatically acts as fallback for GBP/USD & XAU/USD!
        healthRegistry.recordTransientFailure(
                MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE, 503, "TRANSIENT_SERVER", "down", 1, java.time.Duration.ofSeconds(60));
        liveProvider.pollNextTwelveDataBatch();
        assertThat(tdBatches.get(1)).containsExactlyInAnyOrder("NVDA", "GBP/USD", "XAU/USD");
    }

    @Test
    @SuppressWarnings("unchecked")
    void gapFillsQuietSymbolsViaRestEvenWhileSignalRActivelyStreamsAnotherPair() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T15:10:00Z"));
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        MarketDataProviderHealthRegistry healthRegistry = new MarketDataProviderHealthRegistry(clock);

        List<String> capturedQueries = new ArrayList<>();
        String latestResponse = "["
                + "{\"symbol\":\"GBPJPY\",\"bid\":208.70,\"ask\":208.74,\"mid\":208.72,"
                + "\"timestamp\":\"2026-12-04T15:10:02Z\",\"marketState\":\"open\"},"
                + "{\"symbol\":\"US500\",\"bid\":6051.00,\"ask\":6051.50,\"mid\":6051.25,"
                + "\"timestamp\":\"2026-12-04T15:10:02Z\",\"marketState\":\"open\"}"
                + "]";
        BiquoteClient client = new BiquoteClient(
                props, mapper, healthRegistry, new DefaultProviderSymbolMapper(props), clock,
                req -> {
                    capturedQueries.add(req.uri().getQuery());
                    return mockHttp(200, latestResponse, Map.of());
                });

        SymbolRepository symRepo = mock(SymbolRepository.class);
        when(symRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                symbolEntity(6L, "EUR/USD", AssetClass.FOREX, 4),
                symbolEntity(8L, "GBP/JPY", AssetClass.FOREX, 3),
                symbolEntity(1L, "SPX", AssetClass.INDEX, 2)
        ));
        ObjectProvider<RedisQuoteStore> emptyRedis = mock(ObjectProvider.class);
        when(emptyRedis.getIfAvailable()).thenReturn(null);

        BiquoteMarketDataProvider provider = new BiquoteMarketDataProvider(
                props, mapper, symRepo, client, emptyRedis, null, clock);

        List<RawTickEvent> emitted = new ArrayList<>();
        WebSocket.Listener listener = provider.createSignalRListener(emitted::add);
        WebSocket mockWs = mock(WebSocket.class);
        when(mockWs.sendText(anyString(), anyBoolean())).thenReturn(CompletableFuture.completedFuture(mockWs));

        // SignalR connects and receives a live tick ONLY for EUR/USD (GBP/JPY and SPX stay quiet on SignalR)
        listener.onOpen(mockWs);
        listener.onText(mockWs, "{}\u001e", true);
        listener.onText(mockWs, "{\"type\":1,\"target\":\"ReceiveTick\",\"arguments\":[{"
                + "\"symbol\":\"EURUSD\",\"bid\":1.0840,\"ask\":1.0842,\"mid\":1.0841,"
                + "\"timestamp\":\"2026-12-04T15:10:00Z\",\"marketState\":\"open\"}]}\u001e", true);

        assertThat(emitted).extracting(RawTickEvent::symbol).containsExactly("EUR/USD");

        provider.enableForTesting(emitted::add);

        // Even though SignalR is connected and EUR/USD ticked <1s ago, quiet pairs (GBP/JPY & SPX) get gap-filled via REST!
        provider.pollLatestBatchIfNeeded();
        assertThat(capturedQueries).hasSize(1);
        assertThat(capturedQueries.get(0)).isEqualTo("symbols=GBPJPY&symbols=US500");
        assertThat(emitted).extracting(RawTickEvent::symbol).containsExactly("EUR/USD", "GBP/JPY", "SPX");

        // Throttled within <5s gap-fill interval
        clock.advanceSeconds(2);
        provider.pollLatestBatchIfNeeded();
        assertThat(capturedQueries).hasSize(1);

        // Runs again once 5s gap-fill interval elapses
        clock.advanceSeconds(3);
        provider.pollLatestBatchIfNeeded();
        assertThat(capturedQueries).hasSize(2);
    }
}
