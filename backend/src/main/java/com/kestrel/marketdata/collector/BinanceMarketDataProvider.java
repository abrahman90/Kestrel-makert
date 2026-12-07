package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.events.TickType;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Public Binance WebSocket market-data provider (crypto only, disabled by default).
 * Maps Binance USDT spot pairs (e.g. BTCUSDT) to platform symbols (BTC/USD) and
 * reconnects with exponential backoff plus jitter.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.provider", havingValue = "binance", matchIfMissing = false)
public class BinanceMarketDataProvider implements MarketDataProvider {

    static final int MAX_FRAME_BUFFER_CHARS = 65_536;

    public static final Map<String, String> BINANCE_TO_KESTREL = Map.of(
            "BTCUSDT", "BTC/USD",
            "ETHUSDT", "ETH/USD",
            "SOLUSDT", "SOL/USD",
            "XRPUSDT", "XRP/USD",
            "AVAXUSDT", "AVAX/USD"
    );

    private static final String VISION_WS_FALLBACK_URL = "wss://data-stream.binance.vision/stream";

    private record BestQuote(BigDecimal bid, BigDecimal ask, Instant updatedAt) {
    }

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final MarketDataProviderHealthRegistry healthRegistry;
    private final HttpClient httpClient;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicInteger reconnectAttempts = new AtomicInteger(0);
    private final ConcurrentMap<String, BestQuote> latestQuotes = new ConcurrentHashMap<>();

    private volatile WebSocket webSocket;
    private volatile Consumer<RawTickEvent> tickConsumer;
    private ScheduledExecutorService reconnectExecutor;

    @Autowired
    public BinanceMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            ObjectProvider<MarketDataProviderHealthRegistry> healthRegistryProvider) {
        this(
                properties,
                objectMapper,
                healthRegistryProvider != null ? healthRegistryProvider.getIfAvailable() : null
        );
    }

    public BinanceMarketDataProvider(KestrelProperties properties, ObjectMapper objectMapper) {
        this(properties, objectMapper, (MarketDataProviderHealthRegistry) null);
    }

    public BinanceMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            MarketDataProviderHealthRegistry healthRegistry) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.healthRegistry = healthRegistry;
        int connectTimeoutMs = Math.max(1000, properties.getMarketdata().getBinance().getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .build();
    }

    @Override
    public String name() {
        return "binance";
    }

    @Override
    public synchronized void start(Consumer<RawTickEvent> tickConsumer) {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        this.tickConsumer = tickConsumer;
        this.reconnectAttempts.set(0);
        this.reconnectExecutor = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "kestrel-binance-reconnect");
            t.setDaemon(true);
            return t;
        });
        connect();
    }

    @Override
    public synchronized void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        WebSocket ws = this.webSocket;
        this.webSocket = null;
        if (ws != null) {
            try {
                ws.sendClose(WebSocket.NORMAL_CLOSURE, "shutdown");
            } catch (Exception ignored) {
                ws.abort();
            }
        }
        if (reconnectExecutor != null) {
            reconnectExecutor.shutdownNow();
            reconnectExecutor = null;
        }
        log.info("Stopped BinanceMarketDataProvider");
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    public static String mapBinanceSymbol(String binanceSymbol) {
        if (binanceSymbol == null) {
            return null;
        }
        return BINANCE_TO_KESTREL.get(binanceSymbol.trim().toUpperCase(Locale.ROOT));
    }

    /**
     * Computes exponential backoff delay with 50%–100% jitter.
     */
    public long computeBackoffDelayMs(int attempt) {
        long base = Math.max(250L, properties.getMarketdata().getBinance().getReconnectDelayMs());
        long max = Math.max(base, properties.getMarketdata().getBinance().getMaxReconnectDelayMs());
        long exp = base * (1L << Math.min(attempt, 10));
        long capped = Math.min(max, exp);
        double jitterFactor = 0.5 + ThreadLocalRandom.current().nextDouble() * 0.5;
        return Math.max(250L, Math.round(capped * jitterFactor));
    }

    /**
     * Package-private factory for unit testing WebSocket frame accumulation and demand signaling.
     */
    WebSocket.Listener createListener(Consumer<RawTickEvent> consumer) {
        this.tickConsumer = consumer;
        return new Listener();
    }

    /**
     * Builds the combined Binance WebSocket stream list subscribing to both executed aggregate
     * trades ({@code @aggTrade}) for accurate OHLC candle aggregation and top-of-book quotes
     * ({@code @bookTicker}) for live bid/ask updates.
     */
    String buildStreamQuery() {
        return BINANCE_TO_KESTREL.keySet().stream()
                .sorted()
                .flatMap(s -> {
                    String lower = s.toLowerCase(Locale.ROOT);
                    return Stream.of(lower + "@aggTrade", lower + "@bookTicker");
                })
                .collect(Collectors.joining("/"));
    }

    private void connect() {
        if (!running.get()) {
            return;
        }
        String streams = buildStreamQuery();
        String configuredUrl = properties.getMarketdata().getBinance().getWsUrl();
        String baseUrl = (reconnectAttempts.get() % 2 == 1 && !VISION_WS_FALLBACK_URL.equalsIgnoreCase(configuredUrl))
                ? VISION_WS_FALLBACK_URL
                : configuredUrl;
        URI uri = URI.create(baseUrl + "?streams=" + streams);
        int connectTimeoutMs = Math.max(1000, properties.getMarketdata().getBinance().getConnectTimeoutMs());

        log.info("Connecting to Binance public WebSocket stream ({} crypto pairs, aggTrade + bookTicker) via {}",
                BINANCE_TO_KESTREL.size(), sanitizeHost(uri));
        httpClient.newWebSocketBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .buildAsync(uri, new Listener())
                .whenComplete((ws, error) -> {
                    if (error != null) {
                        Throwable cause = error.getCause() != null ? error.getCause() : error;
                        String summary = describeThrowable(cause);
                        if (healthRegistry != null) {
                            healthRegistry.recordTransientFailure(
                                    MarketDataProviderHealthRegistry.PROVIDER_BINANCE,
                                    null,
                                    cause.getClass().getSimpleName(),
                                    "Binance WebSocket connection failed: " + summary,
                                    3,
                                    Duration.ofSeconds(30)
                            );
                        }
                        log.warn("Binance WebSocket connection failed ({}): {}",
                                sanitizeHost(uri), summary, error);
                        scheduleReconnect();
                    } else {
                        this.webSocket = ws;
                        reconnectAttempts.set(0);
                        if (healthRegistry != null) {
                            healthRegistry.recordSuccess(MarketDataProviderHealthRegistry.PROVIDER_BINANCE, 101);
                        }
                        log.info("Connected to Binance WebSocket stream ({})", sanitizeHost(uri));
                    }
                });
    }

    private void scheduleReconnect() {
        if (!running.get() || reconnectExecutor == null || reconnectExecutor.isShutdown()) {
            return;
        }
        int attempt = reconnectAttempts.getAndIncrement();
        long delayMs = computeBackoffDelayMs(attempt);
        log.info("Scheduling Binance WebSocket reconnect attempt {} in {}ms", attempt + 1, delayMs);
        reconnectExecutor.schedule(this::connect, delayMs, TimeUnit.MILLISECONDS);
    }

    void handleMessage(String payload) {
        if (payload == null || payload.isBlank()) {
            return;
        }
        try {
            JsonNode root = objectMapper.readTree(payload);
            String streamName = root.has("stream") ? root.path("stream").asText("") : "";
            JsonNode data = root.has("data") ? root.get("data") : root;
            if (data == null || !data.has("s")) {
                return;
            }
            String kestrelSymbol = mapBinanceSymbol(data.get("s").asText());
            if (kestrelSymbol == null) {
                return;
            }
            Instant receivedAt = Instant.now();
            String eventType = data.path("e").asText("");

            // 1. Executed trade event (@aggTrade or @trade): drives accurate OHLC candles and traded volume
            boolean isTradeStream = streamName.endsWith("@aggTrade")
                    || streamName.endsWith("@trade")
                    || "aggTrade".equalsIgnoreCase(eventType)
                    || "trade".equalsIgnoreCase(eventType);
            if (isTradeStream && data.has("p")) {
                BigDecimal tradePrice = new BigDecimal(data.get("p").asText());
                if (tradePrice.compareTo(BigDecimal.ZERO) <= 0) {
                    return;
                }
                BigDecimal tradeQty = data.has("q")
                        ? new BigDecimal(data.get("q").asText())
                        : BigDecimal.ZERO;
                if (tradeQty.compareTo(BigDecimal.ZERO) < 0) {
                    tradeQty = BigDecimal.ZERO;
                }
                long tradeTimeMs = data.has("T") ? data.path("T").asLong(0L) : data.path("E").asLong(0L);
                Instant providerTs = tradeTimeMs > 0L ? Instant.ofEpochMilli(tradeTimeMs) : receivedAt;

                BestQuote quote = latestQuotes.get(kestrelSymbol);
                BigDecimal bid = (quote != null && quote.bid() != null) ? quote.bid() : tradePrice;
                BigDecimal ask = (quote != null && quote.ask() != null) ? quote.ask() : tradePrice;
                if (bid.compareTo(ask) > 0) {
                    bid = tradePrice;
                    ask = tradePrice;
                }

                if (healthRegistry != null) {
                    healthRegistry.recordSuccess(MarketDataProviderHealthRegistry.PROVIDER_BINANCE, 200);
                }
                Consumer<RawTickEvent> consumer = this.tickConsumer;
                if (consumer != null) {
                    consumer.accept(new RawTickEvent(
                            kestrelSymbol,
                            tradePrice,
                            bid,
                            ask,
                            tradeQty,
                            providerTs,
                            name(),
                            TickType.TRADE,
                            receivedAt
                    ));
                }
                return;
            }

            // 2. Top-of-book quote event (@bookTicker): updates live bid/ask without distorting OHLC or traded volume
            if (data.has("b") && data.has("a")) {
                BigDecimal bid = new BigDecimal(data.get("b").asText());
                BigDecimal ask = new BigDecimal(data.get("a").asText());
                if (bid.compareTo(BigDecimal.ZERO) <= 0 || ask.compareTo(BigDecimal.ZERO) <= 0 || bid.compareTo(ask) > 0) {
                    return;
                }
                latestQuotes.put(kestrelSymbol, new BestQuote(bid, ask, receivedAt));
                BigDecimal mid = bid.add(ask).divide(BigDecimal.valueOf(2), 8, RoundingMode.HALF_UP);

                if (healthRegistry != null) {
                    healthRegistry.recordSuccess(MarketDataProviderHealthRegistry.PROVIDER_BINANCE, 200);
                }
                Consumer<RawTickEvent> consumer = this.tickConsumer;
                if (consumer != null) {
                    consumer.accept(new RawTickEvent(
                            kestrelSymbol,
                            mid,
                            bid,
                            ask,
                            BigDecimal.ZERO,
                            receivedAt,
                            name(),
                            TickType.QUOTE,
                            receivedAt
                    ));
                }
            }
        } catch (Exception ex) {
            log.debug("Ignored malformed Binance WebSocket payload: {} ({})",
                    ex.getClass().getSimpleName(), ex.getMessage(), ex);
        } catch (Throwable err) {
            log.error("Fatal error handling Binance WebSocket frame: {}", describeThrowable(err), err);
        }
    }

    private static String describeThrowable(Throwable t) {
        if (t == null) {
            return "unknown";
        }
        StringBuilder sb = new StringBuilder();
        Throwable cur = t;
        int depth = 0;
        while (cur != null && depth < 5) {
            if (depth > 0) {
                sb.append(" <- ");
            }
            sb.append(cur.getClass().getName());
            if (cur.getMessage() != null && !cur.getMessage().isBlank()) {
                sb.append(": ").append(cur.getMessage());
            }
            cur = cur.getCause() != cur ? cur.getCause() : null;
            depth++;
        }
        return sb.toString();
    }

    private static String sanitizeHost(URI uri) {
        if (uri == null || uri.getHost() == null) {
            return "binance";
        }
        return uri.getScheme() + "://" + uri.getHost();
    }

    /**
     * Per-connection WebSocket listener that reassembles fragmented text frames in a dedicated
     * buffer until {@code last == true}, guards buffer size, clears state on close/error, and
     * explicitly signals demand with {@code ws.request(1)} on every frame.
     */
    private final class Listener implements WebSocket.Listener {

        private final StringBuilder textBuffer = new StringBuilder();
        private boolean overflowing = false;

        @Override
        public void onOpen(WebSocket ws) {
            textBuffer.setLength(0);
            overflowing = false;
            ws.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            try {
                if (data != null && !overflowing) {
                    if (textBuffer.length() + data.length() > MAX_FRAME_BUFFER_CHARS) {
                        overflowing = true;
                        textBuffer.setLength(0);
                        log.debug("Discarded oversized Binance WebSocket text frame (> {} chars)", MAX_FRAME_BUFFER_CHARS);
                    } else {
                        textBuffer.append(data);
                    }
                }
                if (last) {
                    if (!overflowing && textBuffer.length() > 0) {
                        String fullMessage = textBuffer.toString();
                        textBuffer.setLength(0);
                        handleMessage(fullMessage);
                    } else {
                        textBuffer.setLength(0);
                        overflowing = false;
                    }
                }
            } finally {
                ws.request(1);
            }
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public CompletionStage<?> onPing(WebSocket ws, ByteBuffer message) {
            ws.request(1);
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public CompletionStage<?> onPong(WebSocket ws, ByteBuffer message) {
            ws.request(1);
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public CompletionStage<?> onBinary(WebSocket ws, ByteBuffer data, boolean last) {
            ws.request(1);
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public CompletionStage<?> onClose(WebSocket ws, int statusCode, String reason) {
            textBuffer.setLength(0);
            overflowing = false;
            log.warn("Binance WebSocket closed (code={}, reason={})", statusCode, reason);
            scheduleReconnect();
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public void onError(WebSocket ws, Throwable error) {
            textBuffer.setLength(0);
            overflowing = false;
            String errType = error != null ? error.getClass().getSimpleName() : "unknown";
            String summary = describeThrowable(error);
            if (healthRegistry != null) {
                healthRegistry.recordTransientFailure(
                        MarketDataProviderHealthRegistry.PROVIDER_BINANCE,
                        null,
                        errType,
                        "Binance WebSocket error: " + summary,
                        3,
                        Duration.ofSeconds(30)
                );
            }
            log.error("Binance WebSocket error: {}", summary, error);
            scheduleReconnect();
        }
    }
}
