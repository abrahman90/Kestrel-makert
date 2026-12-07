package com.kestrel.streaming;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.ActiveSymbolSubscriptionProvider;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.events.TickType;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.common.security.UserActiveChecker;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.LatestTickSnapshot;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.collector.DefaultProviderSymbolMapper;
import com.kestrel.marketdata.collector.LiveMarketDataProvider;
import com.kestrel.marketdata.collector.MarketDataProviderHealthRegistry;
import com.kestrel.marketdata.collector.TwelveDataClient;
import com.kestrel.marketdata.collector.TwelveDataSymbolRegistry;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleId;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.kafka.CandleAggregationConsumer;
import com.kestrel.streaming.application.MarketStreamService;
import com.kestrel.streaming.application.SubscriptionRegistry;
import com.kestrel.streaming.redis.RedisStreamSubscriber;
import com.kestrel.streaming.websocket.MarketHandshakeInterceptor;
import com.kestrel.streaming.websocket.MarketWebSocketHandler;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.connection.DefaultMessage;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * End-to-end verification of the Kestrel real-time candlestick streaming pipeline across:
 * - Crypto (BTC/USD, ETH/USD) and Forex (GBP/USD, EUR/USD)
 * - Timeframes (1m, 5m, 15m, 1h, 4h, 1D)
 * - Historical candle seeding + live OHLC progression + interval rollover finalization
 * - Trade vs Quote-only (@bookTicker) separation
 * - Local WebSocket fanOutTick/fanOutCandle fallback when Redis Pub/Sub is inactive
 * - Redis Pub/Sub fan-out preserving the {@code closed} flag
 * - Symbol switching, timeframe switching, disconnection, reconnection, and priority polling for GBP/USD
 */
class RealtimeCandlestickStreamingPipelineTest {

    private ObjectMapper objectMapper;
    private KestrelProperties properties;
    private SimpleMeterRegistry meterRegistry;
    private SubscriptionRegistry subscriptionRegistry;
    private OhlcAggregator ohlcAggregator;
    private MarketDataQueryService queryService;
    private MarketWebSocketHandler webSocketHandler;
    private MarketStreamService marketStreamService;
    private RedisQuoteStore redisQuoteStore;
    private CandleBatchWriter candleBatchWriter;
    private CandleReadRepository candleReadRepository;
    private KafkaTemplate<String, String> kafkaTemplate;
    private CandleAggregationConsumer aggregationConsumer;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        objectMapper = new ObjectMapper().findAndRegisterModules();
        properties = new KestrelProperties();
        meterRegistry = new SimpleMeterRegistry();
        subscriptionRegistry = new SubscriptionRegistry(properties, meterRegistry);
        ohlcAggregator = new OhlcAggregator(meterRegistry);

        queryService = mock(MarketDataQueryService.class);
        when(queryService.isActiveSymbolExact(any())).thenAnswer(inv -> {
            String sym = inv.getArgument(0);
            return Set.of("BTC/USD", "ETH/USD", "GBP/USD", "EUR/USD").contains(sym);
        });
        when(queryService.getLatestTickSnapshot(any())).thenReturn(Optional.empty());
        when(queryService.getLatestFormingCandle(any(), any())).thenAnswer(inv ->
                ohlcAggregator.getFormingCandle(inv.getArgument(0), inv.getArgument(1)));

        UserActiveChecker userActiveChecker = mock(UserActiveChecker.class);
        when(userActiveChecker.isUserEnabled(any())).thenReturn(true);

        webSocketHandler = new MarketWebSocketHandler(
                subscriptionRegistry,
                queryService,
                userActiveChecker,
                objectMapper,
                properties,
                meterRegistry
        );

        ObjectProvider<StringRedisTemplate> emptyRedisProvider = mock(ObjectProvider.class);
        when(emptyRedisProvider.getIfAvailable()).thenReturn(null);
        ObjectProvider<RedisMessageListenerContainer> emptyContainerProvider = mock(ObjectProvider.class);
        when(emptyContainerProvider.getIfAvailable()).thenReturn(null);
        ObjectProvider<RedisResilienceGuard> guardProvider = mock(ObjectProvider.class);
        when(guardProvider.getIfAvailable()).thenReturn(new RedisResilienceGuard(properties));

        marketStreamService = new MarketStreamService(
                emptyRedisProvider,
                webSocketHandler,
                subscriptionRegistry,
                objectMapper,
                guardProvider,
                emptyContainerProvider
        );

        redisQuoteStore = new RedisQuoteStore(emptyRedisProvider, objectMapper);
        candleBatchWriter = mock(CandleBatchWriter.class);
        candleReadRepository = mock(CandleReadRepository.class);
        when(candleReadRepository.findById(any())).thenReturn(Optional.empty());
        kafkaTemplate = mock(KafkaTemplate.class);

        ObjectProvider<com.kestrel.common.events.RealtimeMarketBroadcaster> broadcasterProvider = mock(ObjectProvider.class);
        when(broadcasterProvider.getIfAvailable()).thenReturn(marketStreamService);
        ObjectProvider<CandleReadRepository> readRepoProvider = mock(ObjectProvider.class);
        when(readRepoProvider.getIfAvailable()).thenReturn(candleReadRepository);

        aggregationConsumer = new CandleAggregationConsumer(
                ohlcAggregator,
                candleBatchWriter,
                redisQuoteStore,
                kafkaTemplate,
                objectMapper,
                properties,
                meterRegistry,
                broadcasterProvider,
                readRepoProvider
        );
    }

    @Test
    void gbpUsdLiveTicksUpdateOhlcAndBroadcastViaWebSocketFallbackAcrossTimeframesAndRollover() throws Exception {
        RecordingWsSession ws = new RecordingWsSession("ws-gbp-1", UUID.randomUUID());
        webSocketHandler.afterConnectionEstablished(ws.mockSession());

        // Subscribe to GBP/USD across 1m, 5m, 15m, 1h, 4h, 1D
        webSocketHandler.handleMessage(ws.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"GBP/USD\"],\"timeframes\":[\"1m\",\"5m\",\"15m\",\"1h\",\"4h\",\"1D\"]}"));

        // Process exact 3-tick sequence from spec inside the 12:00:00Z minute: 1.3030 -> 1.3035 -> 1.3028
        aggregationConsumer.processNormalizedTick(pollTick(7L, "GBP/USD", "1.3030", "2026-12-04T12:00:05Z", 4));
        aggregationConsumer.processNormalizedTick(pollTick(7L, "GBP/USD", "1.3035", "2026-12-04T12:00:25Z", 4));
        aggregationConsumer.processNormalizedTick(pollTick(7L, "GBP/USD", "1.3028", "2026-12-04T12:00:45Z", 4));

        // Rollover into next 1m interval 12:01:00Z at 1.3042
        aggregationConsumer.processNormalizedTick(pollTick(7L, "GBP/USD", "1.3042", "2026-12-04T12:01:05Z", 4));

        ws.awaitAtLeast(4, 3);
        List<JsonNode> frames = ws.parsedMessages(objectMapper);

        // Verify finalized 1m candle (closed=true) was NEVER lost via conflation and has exact O/H/L/C
        List<JsonNode> closedM1 = frames.stream()
                .filter(n -> "candle".equals(n.path("type").asText())
                        && "GBP/USD".equals(n.path("symbol").asText())
                        && "1m".equals(n.path("timeframe").asText())
                        && n.path("closed").asBoolean(false))
                .toList();
        assertThat(closedM1).hasSize(1);
        JsonNode finalBar = closedM1.get(0).get("candle");
        assertThat(finalBar.get("time").asLong()).isEqualTo(Instant.parse("2026-12-04T12:00:00Z").getEpochSecond());
        assertThat(finalBar.get("open").asDouble()).isEqualTo(1.3030);
        assertThat(finalBar.get("high").asDouble()).isEqualTo(1.3035);
        assertThat(finalBar.get("low").asDouble()).isEqualTo(1.3028);
        assertThat(finalBar.get("close").asDouble()).isEqualTo(1.3028);

        // Verify new 12:01 forming candle opened strictly from 1.3042 (not synthetic flat bar)
        List<JsonNode> nextM1 = frames.stream()
                .filter(n -> "candle".equals(n.path("type").asText())
                        && "GBP/USD".equals(n.path("symbol").asText())
                        && "1m".equals(n.path("timeframe").asText())
                        && !n.path("closed").asBoolean(false)
                        && n.path("candle").path("time").asLong() == Instant.parse("2026-12-04T12:01:00Z").getEpochSecond())
                .toList();
        assertThat(nextM1).isNotEmpty();
        JsonNode openedBar = nextM1.get(nextM1.size() - 1).get("candle");
        assertThat(openedBar.get("open").asDouble()).isEqualTo(1.3042);
        assertThat(openedBar.get("close").asDouble()).isEqualTo(1.3042);

        // Verify higher timeframes (5m, 15m, 1h, 4h, 1D) all received live forming updates too
        for (String tf : List.of("5m", "15m", "1h", "4h", "1D")) {
            Optional<CandleUpdateEvent> forming = ohlcAggregator.getFormingCandle("GBP/USD", Timeframe.fromCode(tf));
            assertThat(forming).isPresent();
            assertThat(forming.get().open()).isEqualByComparingTo("1.3030");
            assertThat(forming.get().high()).isEqualByComparingTo("1.3042");
            assertThat(forming.get().low()).isEqualByComparingTo("1.3028");
            assertThat(forming.get().close()).isEqualByComparingTo("1.3042");
        }
    }

    @Test
    void seedsFormingCandleFromHistoricalDbRowSoFirstLiveTickPreservesHistoricalOpenHighLowVolume() {
        Instant h1Open = Instant.parse("2026-12-04T12:00:00Z");
        CandleEntity historicalH1 = CandleEntity.builder()
                .id(new CandleId(11L, Timeframe.H1, h1Open))
                .open(new BigDecimal("94500.00"))
                .high(new BigDecimal("95200.00"))
                .low(new BigDecimal("94300.00"))
                .close(new BigDecimal("95000.00"))
                .volume(new BigDecimal("1250.50"))
                .build();
        when(candleReadRepository.findById(new CandleId(11L, Timeframe.H1, h1Open)))
                .thenReturn(Optional.of(historicalH1));

        // First live BTC/USD trade arrives mid-hour at 95350.00 with 2.25 BTC volume
        aggregationConsumer.processNormalizedTick(new NormalizedTickEvent(
                11L, "BTC/USD",
                new BigDecimal("95350.00"), new BigDecimal("95349.50"), new BigDecimal("95350.50"),
                new BigDecimal("2.25"),
                Instant.parse("2026-12-04T12:35:10Z"),
                2, "binance", TickType.TRADE, Instant.parse("2026-12-04T12:35:10Z")
        ));

        CandleUpdateEvent h1 = ohlcAggregator.getFormingCandle("BTC/USD", Timeframe.H1).orElseThrow();
        assertThat(h1.open()).isEqualByComparingTo("94500.00");   // preserved historical Open!
        assertThat(h1.low()).isEqualByComparingTo("94300.00");    // preserved historical Low!
        assertThat(h1.high()).isEqualByComparingTo("95350.00");   // extended by new live High!
        assertThat(h1.close()).isEqualByComparingTo("95350.00");  // updated to live Close!
        assertThat(h1.volume()).isEqualByComparingTo("1252.75");  // accumulated historical + live volume!
    }

    @Test
    void quoteOnlyBookTickerUpdatesBidAskWithoutMutatingOhlcCandlesOrTradedVolume() throws Exception {
        RecordingWsSession ws = new RecordingWsSession("ws-btc-quote", UUID.randomUUID());
        webSocketHandler.afterConnectionEstablished(ws.mockSession());
        webSocketHandler.handleMessage(ws.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"BTC/USD\"],\"timeframes\":[\"1m\"]}"));

        // Send a QUOTE-only (@bookTicker) update
        aggregationConsumer.processNormalizedTick(new NormalizedTickEvent(
                11L, "BTC/USD",
                new BigDecimal("95100.50"), new BigDecimal("95100.20"), new BigDecimal("95100.80"),
                BigDecimal.ZERO,
                Instant.parse("2026-12-04T12:00:05Z"),
                2, "binance", TickType.QUOTE, Instant.parse("2026-12-04T12:00:05Z")
        ));

        // Must NOT create or persist any OHLC candle!
        assertThat(ohlcAggregator.getFormingCandle("BTC/USD", Timeframe.M1)).isEmpty();
        verify(candleBatchWriter, never()).upsertBatch(anyList());

        // But tick subscriber DOES receive the live bid/ask quote update
        ws.awaitAtLeast(1, 3);
        List<JsonNode> frames = ws.parsedMessages(objectMapper);
        assertThat(frames).anyMatch(n -> "tick".equals(n.path("type").asText())
                && "BTC/USD".equals(n.path("symbol").asText())
                && "QUOTE".equals(n.path("tickType").asText())
                && n.path("bid").asDouble() == 95100.20
                && n.path("ask").asDouble() == 95100.80);
    }

    @Test
    void handlesSymbolSwitchingTimeframeSwitchingInitialFormingSnapshotAndReconnect() throws Exception {
        // Seed an active ETH/USD 5m forming candle before client subscribes
        aggregationConsumer.processNormalizedTick(new NormalizedTickEvent(
                12L, "ETH/USD",
                new BigDecimal("3420.00"), new BigDecimal("3419.50"), new BigDecimal("3420.50"),
                new BigDecimal("10.00"),
                Instant.parse("2026-12-04T12:05:10Z"),
                2, "binance", TickType.TRADE, Instant.parse("2026-12-04T12:05:10Z")
        ));
        when(queryService.getLatestTickSnapshot("ETH/USD")).thenReturn(Optional.of(
                new LatestTickSnapshot("ETH/USD", new BigDecimal("3420.00"),
                        new BigDecimal("3419.50"), new BigDecimal("3420.50"),
                        Instant.parse("2026-12-04T12:05:10Z").getEpochSecond())
        ));

        UUID userId = UUID.randomUUID();
        RecordingWsSession ws1 = new RecordingWsSession("ws-switch-1", userId);
        webSocketHandler.afterConnectionEstablished(ws1.mockSession());

        // Subscribe to ETH/USD 5m -> immediately gets BOTH latest tick AND latest forming candle!
        webSocketHandler.handleMessage(ws1.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"ETH/USD\"],\"timeframes\":[\"5m\"]}"));
        ws1.awaitAtLeast(2, 3);

        List<JsonNode> initFrames = ws1.parsedMessages(objectMapper);
        assertThat(initFrames.get(0).path("type").asText()).isEqualTo("tick");
        assertThat(initFrames.get(1).path("type").asText()).isEqualTo("candle");
        assertThat(initFrames.get(1).path("timeframe").asText()).isEqualTo("5m");
        assertThat(initFrames.get(1).path("candle").path("close").asDouble()).isEqualTo(3420.00);

        // Switch timeframe: unsubscribe ETH/USD 5m, subscribe ETH/USD 15m
        webSocketHandler.handleMessage(ws1.mockSession(), new TextMessage(
                "{\"action\":\"unsubscribe\",\"symbols\":[\"ETH/USD\"],\"timeframes\":[\"5m\"]}"));
        webSocketHandler.handleMessage(ws1.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"ETH/USD\"],\"timeframes\":[\"15m\"]}"));
        assertThat(subscriptionRegistry.getCandleSubscribers("ETH/USD", Timeframe.M5)).isEmpty();
        assertThat(subscriptionRegistry.getCandleSubscribers("ETH/USD", Timeframe.M15)).hasSize(1);

        // Switch symbol: unsubscribe ETH/USD 15m, subscribe EUR/USD 1h
        webSocketHandler.handleMessage(ws1.mockSession(), new TextMessage(
                "{\"action\":\"unsubscribe\",\"symbols\":[\"ETH/USD\"],\"timeframes\":[\"15m\"]}"));
        webSocketHandler.handleMessage(ws1.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"EUR/USD\"],\"timeframes\":[\"1h\"]}"));
        assertThat(subscriptionRegistry.getActiveCandleSymbols()).containsExactly("EUR/USD");

        // Disconnect ws1 -> registry cleaned up completely
        webSocketHandler.afterConnectionClosed(ws1.mockSession(), CloseStatus.NORMAL);
        assertThat(subscriptionRegistry.activeConnectionCount()).isZero();
        assertThat(subscriptionRegistry.getActiveCandleSymbols()).isEmpty();

        // Reconnect ws2 -> re-subscribe EUR/USD 1h and receive subsequent live candle update
        RecordingWsSession ws2 = new RecordingWsSession("ws-switch-2", userId);
        webSocketHandler.afterConnectionEstablished(ws2.mockSession());
        webSocketHandler.handleMessage(ws2.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"EUR/USD\"],\"timeframes\":[\"1h\"]}"));

        aggregationConsumer.processNormalizedTick(pollTick(6L, "EUR/USD", "1.0865", "2026-12-04T12:10:00Z", 4));
        ws2.awaitAtLeast(2, 3);
        assertThat(ws2.parsedMessages(objectMapper)).anyMatch(n ->
                "candle".equals(n.path("type").asText())
                        && "EUR/USD".equals(n.path("symbol").asText())
                        && "1h".equals(n.path("timeframe").asText())
                        && n.path("candle").path("close").asDouble() == 1.0865);
    }

    @Test
    void redisStreamSubscriberPreservesClosedFlagOnFanOutCandle() throws Exception {
        RecordingWsSession ws = new RecordingWsSession("ws-redis-sub", UUID.randomUUID());
        webSocketHandler.afterConnectionEstablished(ws.mockSession());
        webSocketHandler.handleMessage(ws.mockSession(), new TextMessage(
                "{\"action\":\"subscribe\",\"symbols\":[\"GBP/USD\"],\"timeframes\":[\"1h\"]}"));

        RedisStreamSubscriber subscriber = new RedisStreamSubscriber(webSocketHandler, objectMapper);
        String body = "{\"type\":\"candle\",\"symbol\":\"GBP/USD\",\"timeframe\":\"1h\",\"closed\":true,"
                + "\"candle\":{\"time\":1764849600,\"open\":1.3010,\"high\":1.3055,\"low\":1.3002,\"close\":1.3048,\"volume\":0}}";
        subscriber.onMessage(
                new DefaultMessage("candles:GBP/USD".getBytes(StandardCharsets.UTF_8), body.getBytes(StandardCharsets.UTF_8)),
                null
        );

        ws.awaitAtLeast(1, 3);
        JsonNode msg = ws.parsedMessages(objectMapper).get(0);
        assertThat(msg.path("type").asText()).isEqualTo("candle");
        assertThat(msg.path("symbol").asText()).isEqualTo("GBP/USD");
        assertThat(msg.path("timeframe").asText()).isEqualTo("1h");
        assertThat(msg.path("closed").asBoolean()).isTrue();
        assertThat(msg.path("candle").path("close").asDouble()).isEqualTo(1.3048);
    }

    @Test
    void gbpUsdAndEurUsdRouteToTwelveDataNotBinance() {
        KestrelProperties tdProps = new KestrelProperties();
        DefaultProviderSymbolMapper mapper = new DefaultProviderSymbolMapper(tdProps);

        assertThat(mapper.toProviderSymbol(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA, "GBP/USD"))
                .isEqualTo("GBP/USD");
        assertThat(mapper.toProviderSymbol(MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA, "EUR/USD"))
                .isEqualTo("EUR/USD");
        assertThat(com.kestrel.marketdata.collector.BinanceRestClient.KESTREL_TO_BINANCE)
                .doesNotContainKeys("GBP/USD", "EUR/USD")
                .containsKeys("BTC/USD", "ETH/USD");
    }

    private static NormalizedTickEvent pollTick(long symbolId, String symbol, String price, String isoTs, int scale) {
        BigDecimal p = new BigDecimal(price);
        Instant ts = Instant.parse(isoTs);
        return new NormalizedTickEvent(
                symbolId, symbol, p, p.subtract(new BigDecimal("0.0001")), p.add(new BigDecimal("0.0001")),
                BigDecimal.ZERO, ts, scale, MarketDataProviderHealthRegistry.PROVIDER_TWELVE_DATA, TickType.POLL, ts);
    }

    private static final class RecordingWsSession {
        private final WebSocketSession mockSession;
        private final List<String> sent = new CopyOnWriteArrayList<>();

        RecordingWsSession(String id, UUID userId) throws Exception {
            this.mockSession = mock(WebSocketSession.class);
            when(mockSession.getId()).thenReturn(id);
            when(mockSession.isOpen()).thenReturn(true);
            when(mockSession.getAttributes()).thenReturn(Map.of(MarketHandshakeInterceptor.ATTR_USER_ID, userId));
            doAnswer(inv -> {
                WebSocketMessage<?> msg = inv.getArgument(0);
                if (msg instanceof TextMessage tm) {
                    sent.add(tm.getPayload());
                }
                return null;
            }).when(mockSession).sendMessage(any(WebSocketMessage.class));
        }

        WebSocketSession mockSession() {
            return mockSession;
        }

        void awaitAtLeast(int count, long timeoutSeconds) throws InterruptedException {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
            while (sent.size() < count && System.nanoTime() < deadline) {
                Thread.sleep(15);
            }
            assertThat(sent.size()).as("Expected at least %d WS frames, got %d: %s", count, sent.size(), sent)
                    .isGreaterThanOrEqualTo(count);
        }

        List<JsonNode> parsedMessages(ObjectMapper mapper) throws Exception {
            List<JsonNode> nodes = new ArrayList<>(sent.size());
            for (String s : sent) {
                nodes.add(mapper.readTree(s));
            }
            return nodes;
        }
    }
}
