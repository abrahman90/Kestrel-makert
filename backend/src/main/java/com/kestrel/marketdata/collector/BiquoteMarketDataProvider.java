package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.JsonNode;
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
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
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
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

/**
 * Real-time keyless market-data provider backed by {@code biquote.io} for Forex, Gold ({@code XAU/USD}),
 * Silver ({@code XAG/USD}), Commodities, and Indices:
 * <ul>
 *   <li>Connects to the SignalR WebSocket hub ({@code /hubs/tick}) using the standard JSON hub protocol
 *       (delimited by ASCII {@code 0x1E}) to stream live {@code ReceiveTick} updates in &lt;100ms.</li>
 *   <li>Automatically falls back to fast batch polling of {@code /api/latest} (default every 1.5s,
 *       prioritizing active WebSocket chart + watchlist symbols) whenever SignalR is disabled, disconnected,
 *       or idle.</li>
 *   <li>Suppresses closed-market ({@code marketState="closed"}) and duplicate unchanged quotes so
 *       weekend/closed-market snapshots never fabricate fresh ticks or candles.</li>
 * </ul>
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.provider", havingValue = "biquote", matchIfMissing = false)
public class BiquoteMarketDataProvider implements MarketDataProvider {

    static final char SIGNALR_RECORD_SEPARATOR = '\u001e';
    static final int MAX_FRAME_BUFFER_CHARS = 131_072;
    private static final long SIGNALR_QUIET_FALLBACK_MS = 10_000L;
    private static final long SIGNALR_GAP_FILL_INTERVAL_MS = 5_000L;

    private record LastEmittedTick(BigDecimal price, BigDecimal bid, BigDecimal ask, Instant providerTimestamp) {
    }

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final SymbolRepository symbolRepository;
    private final BiquoteClient biquoteClient;
    private final ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider;
    private final ActiveSymbolSubscriptionProvider activeSubscriptionProvider;
    private final Clock clock;
    private final HttpClient httpClient;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean signalrConnected = new AtomicBoolean(false);
    private final AtomicInteger reconnectAttempts = new AtomicInteger(0);
    private final AtomicLong lastSignalrTickMillis = new AtomicLong(0L);
    private final AtomicLong lastGapFillPollMillis = new AtomicLong(0L);
    private final ConcurrentMap<String, Long> lastSignalrTickBySymbol = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, LastEmittedTick> lastEmittedBySymbol = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, LastEmittedTick> lastClosedSavedBySymbol = new ConcurrentHashMap<>();

    private volatile WebSocket signalrWebSocket;
    private volatile Consumer<RawTickEvent> tickConsumer;
    private ScheduledExecutorService scheduler;

    @Autowired
    public BiquoteMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            BiquoteClient biquoteClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider,
            ObjectProvider<ActiveSymbolSubscriptionProvider> activeSubscriptionProvider) {
        this(
                properties,
                objectMapper,
                symbolRepository,
                biquoteClient,
                redisQuoteStoreProvider,
                activeSubscriptionProvider != null ? activeSubscriptionProvider.getIfAvailable() : null,
                Clock.systemUTC()
        );
    }

    public BiquoteMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            BiquoteClient biquoteClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider,
            ActiveSymbolSubscriptionProvider activeSubscriptionProvider) {
        this(properties, objectMapper, symbolRepository, biquoteClient, redisQuoteStoreProvider, activeSubscriptionProvider, Clock.systemUTC());
    }

    BiquoteMarketDataProvider(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            SymbolRepository symbolRepository,
            BiquoteClient biquoteClient,
            ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider,
            ActiveSymbolSubscriptionProvider activeSubscriptionProvider,
            Clock clock) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.symbolRepository = symbolRepository;
        this.biquoteClient = biquoteClient;
        this.redisQuoteStoreProvider = redisQuoteStoreProvider;
        this.activeSubscriptionProvider = activeSubscriptionProvider;
        this.clock = clock != null ? clock : Clock.systemUTC();
        int connectTimeoutMs = Math.max(1000, properties.getMarketdata().getBiquote().getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .build();
    }

    @Override
    public String name() {
        return MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE;
    }

    @Override
    public synchronized void start(Consumer<RawTickEvent> tickConsumer) {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        this.tickConsumer = tickConsumer;
        if (!biquoteClient.isConfigured()) {
            log.info("BiquoteMarketDataProvider disabled via kestrel.marketdata.biquote.enabled=false");
            return;
        }

        this.reconnectAttempts.set(0);
        this.scheduler = Executors.newScheduledThreadPool(2, r -> {
            Thread t = new Thread(r, "kestrel-biquote-stream");
            t.setDaemon(true);
            return t;
        });

        if (properties.getMarketdata().getBiquote().isSignalrEnabled()) {
            connectSignalR();
        }

        long pollIntervalMs = Math.max(1000L, properties.getMarketdata().getBiquote().getPollIntervalMs());
        this.scheduler.scheduleWithFixedDelay(
                this::pollLatestBatchIfNeeded,
                1_500L,
                pollIntervalMs,
                TimeUnit.MILLISECONDS
        );
        log.info("Started BiquoteMarketDataProvider (signalr={}, fallbackPollIntervalMs={})",
                properties.getMarketdata().getBiquote().isSignalrEnabled(), pollIntervalMs);
    }

    @Override
    public synchronized void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        signalrConnected.set(false);
        WebSocket ws = this.signalrWebSocket;
        this.signalrWebSocket = null;
        if (ws != null) {
            try {
                ws.sendClose(WebSocket.NORMAL_CLOSURE, "shutdown");
            } catch (Exception ignored) {
                ws.abort();
            }
        }
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        lastSignalrTickBySymbol.clear();
        lastEmittedBySymbol.clear();
        lastClosedSavedBySymbol.clear();
        log.info("Stopped BiquoteMarketDataProvider");
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    void enableForTesting(Consumer<RawTickEvent> consumer) {
        this.tickConsumer = consumer;
        this.running.set(true);
    }

    WebSocket.Listener createSignalRListener(Consumer<RawTickEvent> consumer) {
        this.tickConsumer = consumer;
        return new SignalRListener();
    }

    long computeBackoffDelayMs(int attempt) {
        long base = Math.max(250L, properties.getMarketdata().getBiquote().getReconnectDelayMs());
        long max = Math.max(base, properties.getMarketdata().getBiquote().getMaxReconnectDelayMs());
        long exp = base * (1L << Math.min(attempt, 10));
        long capped = Math.min(max, exp);
        double jitterFactor = 0.5 + ThreadLocalRandom.current().nextDouble() * 0.5;
        return Math.max(250L, Math.round(capped * jitterFactor));
    }

    private void connectSignalR() {
        if (!running.get() || !biquoteClient.isConfigured()) {
            return;
        }
        try {
            Optional<String> token = biquoteClient.negotiateSignalRToken();
            URI wsUri = buildSignalRWebSocketUri(token.orElse(null));
            int connectTimeoutMs = Math.max(1000, properties.getMarketdata().getBiquote().getConnectTimeoutMs());

            log.info("Connecting to Biquote SignalR hub via {}", sanitizeHost(wsUri));
            httpClient.newWebSocketBuilder()
                    .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                    .buildAsync(wsUri, new SignalRListener())
                    .whenComplete((ws, error) -> {
                        if (error != null) {
                            signalrConnected.set(false);
                            Throwable cause = error.getCause() != null ? error.getCause() : error;
                            log.warn("Biquote SignalR connection failed ({}): {} — REST /api/latest polling active",
                                    sanitizeHost(wsUri), describeThrowable(cause), error);
                            scheduleSignalRReconnect();
                        } else {
                            this.signalrWebSocket = ws;
                            reconnectAttempts.set(0);
                            log.info("Connected to Biquote SignalR hub ({})", sanitizeHost(wsUri));
                        }
                    });
        } catch (Throwable ex) {
            signalrConnected.set(false);
            log.error("Failed to initiate Biquote SignalR connection: {}", describeThrowable(ex), ex);
            scheduleSignalRReconnect();
        }
    }

    URI buildSignalRWebSocketUri(String connectionToken) {
        String baseUrl = properties.getMarketdata().getBiquote().getBaseUrl().trim();
        while (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        String wsBase;
        if (baseUrl.startsWith("https://")) {
            wsBase = "wss://" + baseUrl.substring("https://".length());
        } else if (baseUrl.startsWith("http://")) {
            wsBase = "ws://" + baseUrl.substring("http://".length());
        } else {
            wsBase = baseUrl;
        }
        String hubPath = properties.getMarketdata().getBiquote().getHubPath();
        if (hubPath == null || hubPath.isBlank()) {
            hubPath = "/hubs/tick";
        } else if (!hubPath.startsWith("/")) {
            hubPath = "/" + hubPath;
        }
        if (connectionToken != null && !connectionToken.isBlank()) {
            return URI.create(wsBase + hubPath + "?id=" + URLEncoder.encode(connectionToken, StandardCharsets.UTF_8));
        }
        return URI.create(wsBase + hubPath);
    }

    private void scheduleSignalRReconnect() {
        if (!running.get() || scheduler == null || scheduler.isShutdown()) {
            return;
        }
        int attempt = reconnectAttempts.getAndIncrement();
        long delayMs = computeBackoffDelayMs(attempt);
        log.info("Scheduling Biquote SignalR reconnect attempt {} in {}ms", attempt + 1, delayMs);
        scheduler.schedule(this::connectSignalR, delayMs, TimeUnit.MILLISECONDS);
    }

    /**
     * Polls {@code /api/latest} prioritizing active chart + watchlist symbols whenever SignalR is
     * disconnected/quiet, or as a per-symbol gap-filler for any supported pair whose SignalR stream
     * has not pushed within {@link #SIGNALR_QUIET_FALLBACK_MS}.
     */
    void pollLatestBatchIfNeeded() {
        if (!running.get() || !biquoteClient.isConfigured()) {
            return;
        }
        long nowMs = clock.millis();
        if (signalrConnected.get() && (nowMs - lastSignalrTickMillis.get()) < SIGNALR_QUIET_FALLBACK_MS) {
            if ((nowMs - lastGapFillPollMillis.get()) < SIGNALR_GAP_FILL_INTERVAL_MS) {
                return;
            }
            lastGapFillPollMillis.set(nowMs);
            pollQuietSymbolsNow(nowMs);
            return;
        }
        pollLatestBatchNow();
    }

    int pollLatestBatchNow() {
        return pollSymbolsBatch(null);
    }

    int pollQuietSymbolsNow(long nowMs) {
        return pollSymbolsBatch(canonical ->
                (nowMs - lastSignalrTickBySymbol.getOrDefault(canonical, 0L)) >= SIGNALR_QUIET_FALLBACK_MS);
    }

    private int pollSymbolsBatch(java.util.function.Predicate<String> symbolFilter) {
        if (!running.get() || !biquoteClient.isConfigured()) {
            return 0;
        }
        List<SymbolEntity> supportedEntities = loadSupportedSymbols();
        if (supportedEntities.isEmpty()) {
            return 0;
        }

        Map<String, SymbolEntity> entityByCode = new LinkedHashMap<>();
        for (SymbolEntity entity : supportedEntities) {
            String canonical = entity.getSymbol().trim().toUpperCase(Locale.ROOT);
            if (symbolFilter == null || symbolFilter.test(canonical)) {
                entityByCode.put(canonical, entity);
            }
        }
        if (entityByCode.isEmpty()) {
            return 0;
        }

        List<String> prioritized = prioritizeSymbols(entityByCode.keySet());
        Map<String, BiquoteClient.BiquoteTick> ticks = biquoteClient.fetchLatestTicks(prioritized);
        if (ticks.isEmpty()) {
            return 0;
        }

        int emitted = 0;
        for (String canonical : prioritized) {
            BiquoteClient.BiquoteTick tick = ticks.get(canonical);
            if (tick == null) {
                continue;
            }
            if (processIncomingTick(tick, entityByCode.get(canonical), TickType.POLL)) {
                emitted++;
            }
        }
        return emitted;
    }

    /**
     * Processes an incoming Biquote tick (from SignalR {@code ReceiveTick} or {@code /api/latest} poll).
     * Suppresses closed-market ({@code marketState="closed"}) and unchanged duplicate ticks while
     * preserving last closing quotes cleanly in Redis.
     */
    boolean processIncomingTick(BiquoteClient.BiquoteTick tick, SymbolEntity entity, TickType tickType) {
        if (tick == null || tick.canonicalSymbol() == null || tick.canonicalSymbol().isBlank()) {
            return false;
        }
        String canonical = tick.canonicalSymbol().trim().toUpperCase(Locale.ROOT);
        if (!biquoteClient.supportsSymbol(canonical)) {
            return false;
        }
        BigDecimal rawPrice = tick.effectivePrice();
        if (rawPrice == null || rawPrice.compareTo(BigDecimal.ZERO) <= 0) {
            return false;
        }

        int scale = resolvePriceScale(canonical, entity);
        BigDecimal price = rawPrice.setScale(scale, RoundingMode.HALF_UP);
        BigDecimal minTick = BigDecimal.ONE.movePointLeft(scale);
        BigDecimal bid = (tick.bid() != null ? tick.bid() : rawPrice).max(minTick).setScale(scale, RoundingMode.HALF_UP);
        BigDecimal ask = (tick.ask() != null ? tick.ask() : rawPrice).max(minTick).setScale(scale, RoundingMode.HALF_UP);
        if (bid.compareTo(ask) > 0) {
            BigDecimal tmp = bid;
            bid = ask;
            ask = tmp;
        }

        Instant receivedAt = clock.instant();
        Instant providerTs = tick.timestamp() != null ? tick.timestamp() : receivedAt;

        // Closed market guard (e.g. Forex / Index weekend): preserve closing quote without emitting fake live ticks
        if (tick.isMarketClosed()) {
            LastEmittedTick prevClosed = lastClosedSavedBySymbol.get(canonical);
            boolean unchangedClosed = prevClosed != null
                    && price.compareTo(prevClosed.price()) == 0
                    && providerTs.equals(prevClosed.providerTimestamp());
            if (!unchangedClosed) {
                lastClosedSavedBySymbol.put(canonical, new LastEmittedTick(price, bid, ask, providerTs));
                RedisQuoteStore store = redisQuoteStoreProvider != null ? redisQuoteStoreProvider.getIfAvailable() : null;
                if (store != null) {
                    store.saveQuote(
                            canonical,
                            price,
                            bid,
                            ask,
                            BigDecimal.ZERO,
                            providerTs,
                            MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE,
                            receivedAt
                    );
                }
            }
            return false;
        }

        // Duplicate suppression: ignore unchanged quote snapshot (same price, bid, ask, and provider timestamp)
        LastEmittedTick prev = lastEmittedBySymbol.get(canonical);
        if (prev != null
                && price.compareTo(prev.price()) == 0
                && bid.compareTo(prev.bid()) == 0
                && ask.compareTo(prev.ask()) == 0
                && providerTs.equals(prev.providerTimestamp())) {
            return false;
        }
        lastEmittedBySymbol.put(canonical, new LastEmittedTick(price, bid, ask, providerTs));

        Consumer<RawTickEvent> consumer = this.tickConsumer;
        if (consumer == null) {
            return false;
        }

        consumer.accept(new RawTickEvent(
                canonical,
                price,
                bid,
                ask,
                BigDecimal.ZERO,
                providerTs,
                MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE,
                tickType != null ? tickType : TickType.TRADE,
                receivedAt
        ));
        return true;
    }

    /**
     * Handles one or more SignalR JSON frames delimited by ASCII {@code 0x1E}.
     */
    void handleSignalRPayload(String payload, WebSocket ws) {
        if (payload == null || payload.isEmpty()) {
            return;
        }
        String[] frames = payload.split(String.valueOf(SIGNALR_RECORD_SEPARATOR));
        Map<String, SymbolEntity> entityCache = null;

        for (String rawFrame : frames) {
            String trimmed = rawFrame.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            try {
                JsonNode frame = objectMapper.readTree(trimmed);
                if (frame == null || !frame.isObject()) {
                    continue;
                }
                // Empty object {} is the SignalR JSON protocol handshake acknowledgement
                if (!frame.has("type")) {
                    if (frame.has("error") && !frame.get("error").asText("").isBlank()) {
                        log.warn("Biquote SignalR handshake error: {}", frame.get("error").asText());
                        signalrConnected.set(false);
                        continue;
                    }
                    signalrConnected.set(true);
                    biquoteClient.getHealthRegistry().recordSuccess(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE, 101);
                    sendSubscribeInvocation(ws);
                    continue;
                }

                int type = frame.path("type").asInt(-1);
                if (type == 6) {
                    // SignalR server ping -> echo ping back
                    if (ws != null) {
                        ws.sendText("{\"type\":6}" + SIGNALR_RECORD_SEPARATOR, true);
                    }
                } else if (type == 7) {
                    // SignalR close message
                    signalrConnected.set(false);
                    scheduleSignalRReconnect();
                } else if (type == 1) {
                    String target = frame.path("target").asText("");
                    if ("ReceiveTick".equalsIgnoreCase(target)) {
                        JsonNode args = frame.get("arguments");
                        if (args != null && args.isArray()) {
                            if (entityCache == null) {
                                entityCache = loadSupportedEntityMap();
                            }
                            for (JsonNode arg : args) {
                                if (arg != null && arg.isArray()) {
                                    for (JsonNode nested : arg) {
                                        handleSignalRTickNode(nested, entityCache);
                                    }
                                } else {
                                    handleSignalRTickNode(arg, entityCache);
                                }
                            }
                        }
                    }
                }
            } catch (Exception ex) {
                log.debug("Ignored malformed Biquote SignalR frame: {} ({})",
                        ex.getClass().getSimpleName(), ex.getMessage(), ex);
            } catch (Throwable err) {
                log.error("Fatal error handling Biquote SignalR payload: {}", describeThrowable(err), err);
            }
        }
    }

    private void handleSignalRTickNode(JsonNode tickNode, Map<String, SymbolEntity> entityCache) {
        biquoteClient.parseTickNode(tickNode).ifPresent(tick -> {
            long nowMs = clock.millis();
            lastSignalrTickMillis.set(nowMs);
            if (tick.canonicalSymbol() != null && !tick.canonicalSymbol().isBlank()) {
                lastSignalrTickBySymbol.put(tick.canonicalSymbol().trim().toUpperCase(Locale.ROOT), nowMs);
            }
            biquoteClient.getHealthRegistry().recordSuccess(MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE, 200);
            SymbolEntity entity = entityCache != null ? entityCache.get(tick.canonicalSymbol()) : null;
            processIncomingTick(tick, entity, TickType.TRADE);
        });
    }

    private void sendSubscribeInvocation(WebSocket ws) {
        if (ws == null) {
            return;
        }
        List<SymbolEntity> entities = loadSupportedSymbols();
        if (entities.isEmpty()) {
            return;
        }
        List<String> bqSymbols = entities.stream()
                .map(e -> biquoteClient.toBiquoteSymbol(e.getSymbol()))
                .filter(s -> !s.isBlank())
                .distinct()
                .toList();
        if (bqSymbols.isEmpty()) {
            return;
        }
        try {
            Map<String, Object> invocation = new LinkedHashMap<>();
            invocation.put("type", 1);
            invocation.put("target", "Subscribe");
            invocation.put("arguments", List.of(bqSymbols));
            String frame = objectMapper.writeValueAsString(invocation) + SIGNALR_RECORD_SEPARATOR;
            ws.sendText(frame, true);
            log.info("Subscribed Biquote SignalR hub to {} symbols", bqSymbols.size());
        } catch (Exception ex) {
            log.debug("Failed to send Biquote SignalR Subscribe frame: {}", ex.getClass().getSimpleName());
        }
    }

    private List<SymbolEntity> loadSupportedSymbols() {
        try {
            return symbolRepository.findByActiveTrueOrderByIdAsc().stream()
                    .filter(s -> biquoteClient.supportsSymbol(s.getSymbol()))
                    .toList();
        } catch (Exception ex) {
            log.debug("Failed to load active Biquote symbols: {}", ex.getClass().getSimpleName());
            return List.of();
        }
    }

    private Map<String, SymbolEntity> loadSupportedEntityMap() {
        Map<String, SymbolEntity> map = new LinkedHashMap<>();
        for (SymbolEntity entity : loadSupportedSymbols()) {
            map.put(entity.getSymbol().trim().toUpperCase(Locale.ROOT), entity);
        }
        return map;
    }

    private List<String> prioritizeSymbols(Set<String> allSupportedCodes) {
        Set<String> ordered = new LinkedHashSet<>();
        if (activeSubscriptionProvider != null) {
            for (String activeChart : activeSubscriptionProvider.getActiveCandleSymbols()) {
                String norm = activeChart.trim().toUpperCase(Locale.ROOT);
                if (allSupportedCodes.contains(norm)) {
                    ordered.add(norm);
                }
            }
            for (String activeTick : activeSubscriptionProvider.getActiveTickSymbols()) {
                String norm = activeTick.trim().toUpperCase(Locale.ROOT);
                if (allSupportedCodes.contains(norm)) {
                    ordered.add(norm);
                }
            }
        }
        ordered.addAll(allSupportedCodes);
        return List.copyOf(ordered);
    }

    private static int resolvePriceScale(String canonical, SymbolEntity entity) {
        if (entity != null) {
            return Math.max(0, Math.min(entity.getPriceScale(), 8));
        }
        if (canonical.endsWith("/JPY")) {
            return 3;
        }
        if (canonical.startsWith("XAU/") || canonical.startsWith("XAG/") || !canonical.contains("/")) {
            return 2;
        }
        return 4;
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
            return "biquote";
        }
        return uri.getScheme() + "://" + uri.getHost();
    }

    private final class SignalRListener implements WebSocket.Listener {

        private final StringBuilder textBuffer = new StringBuilder();
        private boolean overflowing = false;

        @Override
        public void onOpen(WebSocket ws) {
            textBuffer.setLength(0);
            overflowing = false;
            ws.sendText("{\"protocol\":\"json\",\"version\":1}" + SIGNALR_RECORD_SEPARATOR, true);
            ws.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            try {
                if (data != null && !overflowing) {
                    if (textBuffer.length() + data.length() > MAX_FRAME_BUFFER_CHARS) {
                        overflowing = true;
                        textBuffer.setLength(0);
                        log.debug("Discarded oversized Biquote SignalR frame (> {} chars)", MAX_FRAME_BUFFER_CHARS);
                    } else {
                        textBuffer.append(data);
                    }
                }
                if (last) {
                    if (!overflowing && !textBuffer.isEmpty()) {
                        String full = textBuffer.toString();
                        textBuffer.setLength(0);
                        handleSignalRPayload(full, ws);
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
            signalrConnected.set(false);
            log.warn("Biquote SignalR closed (code={}, reason={}) — REST polling fallback active", statusCode, reason);
            scheduleSignalRReconnect();
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public void onError(WebSocket ws, Throwable error) {
            textBuffer.setLength(0);
            overflowing = false;
            signalrConnected.set(false);
            String errType = error != null ? error.getClass().getSimpleName() : "unknown";
            String summary = describeThrowable(error);
            biquoteClient.getHealthRegistry().recordTransientFailure(
                    MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE,
                    null,
                    errType,
                    "Biquote SignalR error: " + summary,
                    Math.max(1, properties.getMarketdata().getBiquote().getCircuitBreakerFailureThreshold()),
                    Duration.ofSeconds(Math.max(5L, properties.getMarketdata().getBiquote().getCircuitBreakerOpenSeconds()))
            );
            log.error("Biquote SignalR error ({}) — REST polling fallback active", summary, error);
            scheduleSignalRReconnect();
        }
    }
}
