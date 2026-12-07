package com.kestrel.streaming.websocket;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.security.UserActiveChecker;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.LatestTickSnapshot;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.streaming.application.ClientMessageValidator;
import com.kestrel.streaming.application.SubscriptionRegistry;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PongMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Slf4j
@Component
public class MarketWebSocketHandler extends TextWebSocketHandler {

    private static final String PONG_PAYLOAD = "{\"type\":\"pong\"}";

    private final SubscriptionRegistry subscriptionRegistry;
    private final MarketDataQueryService marketDataQueryService;
    private final UserActiveChecker userActiveChecker;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;

    private final Counter messagesSentCounter;
    private final Counter messagesDroppedCounter;
    private final Counter slowConsumerClosedCounter;
    private final ExecutorService sendExecutor = Executors.newVirtualThreadPerTaskExecutor();

    public MarketWebSocketHandler(
            SubscriptionRegistry subscriptionRegistry,
            MarketDataQueryService marketDataQueryService,
            UserActiveChecker userActiveChecker,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.subscriptionRegistry = subscriptionRegistry;
        this.marketDataQueryService = marketDataQueryService;
        this.userActiveChecker = userActiveChecker;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.messagesSentCounter = meterRegistry.counter("kestrel.ws.messages.sent");
        this.messagesDroppedCounter = meterRegistry.counter("kestrel.ws.messages.dropped");
        this.slowConsumerClosedCounter = meterRegistry.counter("kestrel.ws.sessions.closed.slow_consumer");
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession rawSession) throws Exception {
        Object attr = rawSession.getAttributes().get(MarketHandshakeInterceptor.ATTR_USER_ID);
        if (!(attr instanceof UUID userId)) {
            rawSession.close(WsCloseCodes.SESSION_EXPIRED);
            return;
        }

        int maxSize = Math.max(256, properties.getWebsocket().getMaxMessageSizeBytes());
        rawSession.setTextMessageSizeLimit(maxSize + 256);

        Instant now = Instant.now();
        Instant expiresAt = now.plusSeconds(Math.max(60L, properties.getWebsocket().getMaxSessionDurationSeconds()));
        ClientSession client = new ClientSession(
                rawSession,
                userId,
                now,
                expiresAt,
                properties.getWebsocket().getOutgoingQueueCapacity(),
                properties.getWebsocket().getSendTimeoutMs(),
                properties.getWebsocket().getMaxMessagesPerSecond(),
                sendExecutor,
                messagesSentCounter,
                messagesDroppedCounter,
                slowConsumerClosedCounter,
                s -> subscriptionRegistry.unregister(s.getSessionId())
        );

        if (!subscriptionRegistry.register(client)) {
            rawSession.close(WsCloseCodes.TOO_MANY_CONNECTIONS);
            return;
        }
        log.debug("WebSocket session {} established for user {}", client.getSessionId(), userId);
    }

    @Override
    protected void handleTextMessage(WebSocketSession rawSession, TextMessage message) {
        ClientSession client = subscriptionRegistry.getSession(rawSession.getId());
        if (client == null) {
            return;
        }
        client.touchActivity(System.currentTimeMillis());

        String payload = message.getPayload();
        int maxBytes = Math.max(256, properties.getWebsocket().getMaxMessageSizeBytes());
        if (payload.getBytes(StandardCharsets.UTF_8).length > maxBytes) {
            sendError(client, "MESSAGE_TOO_LARGE", "Message exceeds max size of " + maxBytes + " bytes");
            client.closeAsync(WsCloseCodes.MESSAGE_TOO_BIG);
            return;
        }

        if (!client.tryConsumeIncomingQuota()) {
            sendError(client, "RATE_LIMIT_EXCEEDED", "Incoming message rate limit exceeded");
            return;
        }

        ClientMessageValidator.ValidationResult result = ClientMessageValidator.parseAndValidate(
                payload, objectMapper, marketDataQueryService::isActiveSymbolExact);

        if (!result.isValid()) {
            // Keep connection open on protocol/symbol/timeframe validation errors
            sendError(client, result.errorCode(), result.errorMessage());
            return;
        }

        ClientMessageValidator.ParsedCommand cmd = result.command();
        switch (cmd.action()) {
            case PING -> client.enqueue(null, PONG_PAYLOAD);
            case SUBSCRIBE -> handleSubscribe(client, cmd.symbols(), cmd.timeframes());
            case UNSUBSCRIBE -> subscriptionRegistry.unsubscribe(client, cmd.symbols(), cmd.timeframes());
        }
    }

    @Override
    protected void handlePongMessage(WebSocketSession rawSession, PongMessage message) {
        ClientSession client = subscriptionRegistry.getSession(rawSession.getId());
        if (client != null) {
            client.touchActivity(System.currentTimeMillis());
        }
    }

    @Override
    public void handleTransportError(WebSocketSession rawSession, Throwable exception) {
        ClientSession client = subscriptionRegistry.getSession(rawSession.getId());
        if (client != null) {
            client.markClosedByTransport();
        } else {
            subscriptionRegistry.unregister(rawSession.getId());
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession rawSession, CloseStatus status) {
        ClientSession client = subscriptionRegistry.getSession(rawSession.getId());
        if (client != null) {
            client.markClosedByTransport();
        } else {
            subscriptionRegistry.unregister(rawSession.getId());
        }
    }

    public void fanOutTick(String symbol, String tickJson) {
        if (symbol == null || symbol.isBlank() || tickJson == null) {
            return;
        }
        String normalizedSymbol = symbol.trim().toUpperCase(Locale.ROOT);
        Set<ClientSession> subscribers = subscriptionRegistry.getTickSubscribers(normalizedSymbol);
        if (subscribers.isEmpty()) {
            return;
        }
        String conflationKey = "tick:" + normalizedSymbol;
        for (ClientSession session : subscribers) {
            session.enqueue(conflationKey, tickJson);
        }
    }

    public void fanOutCandle(String symbol, Timeframe timeframe, String candleJson, boolean closed) {
        if (symbol == null || symbol.isBlank() || timeframe == null || candleJson == null) {
            return;
        }
        String normalizedSymbol = symbol.trim().toUpperCase(Locale.ROOT);
        Set<ClientSession> subscribers = subscriptionRegistry.getCandleSubscribers(normalizedSymbol, timeframe);
        if (subscribers.isEmpty()) {
            return;
        }
        // Forming candle updates can conflate; closed candles are never dropped via conflation
        String conflationKey = closed ? null : ("candle:" + normalizedSymbol + ":" + timeframe.getCode());
        for (ClientSession session : subscribers) {
            session.enqueue(conflationKey, candleJson);
        }
    }

    public void fanOutCandlesRefreshed(String symbol, Timeframe timeframe, String refreshJson) {
        if (symbol == null || timeframe == null || refreshJson == null) {
            return;
        }
        String normalizedSymbol = symbol.trim().toUpperCase(Locale.ROOT);
        Set<ClientSession> subscribers = subscriptionRegistry.getCandleSubscribers(normalizedSymbol, timeframe);
        if (subscribers.isEmpty()) {
            return;
        }
        for (ClientSession session : subscribers) {
            session.enqueue(null, refreshJson);
        }
    }

    public void deliverAlertToUser(UUID userId, String alertJson) {
        Set<ClientSession> sessions = subscriptionRegistry.getSessionsForUser(userId);
        if (sessions.isEmpty()) {
            return;
        }
        for (ClientSession session : sessions) {
            session.enqueue(null, alertJson);
        }
    }

    public int closeUserSessions(UUID userId, CloseStatus closeStatus) {
        Set<ClientSession> sessions = subscriptionRegistry.getSessionsForUser(userId);
        if (sessions.isEmpty()) {
            return 0;
        }
        int closed = 0;
        for (ClientSession session : sessions) {
            session.closeNow(closeStatus);
            closed++;
        }
        return closed;
    }

    @Scheduled(fixedDelayString = "${kestrel.websocket.heartbeat-interval-ms:30000}")
    public void runHeartbeatAndSessionSweep() {
        Instant now = Instant.now();
        long nowMillis = now.toEpochMilli();
        long idleTimeoutMs = Math.max(10_000L, properties.getWebsocket().getIdleTimeoutMs());

        for (ClientSession session : subscriptionRegistry.getAllSessions()) {
            if (!session.isOpen()) {
                subscriptionRegistry.unregister(session.getSessionId());
                continue;
            }
            if (now.isAfter(session.getExpiresAt())) {
                session.closeAsync(WsCloseCodes.SESSION_EXPIRED);
                continue;
            }
            if (!userActiveChecker.isUserEnabled(session.getUserId())) {
                session.closeAsync(WsCloseCodes.USER_DISABLED);
                continue;
            }
            if (nowMillis - session.getLastActivityMillis() > idleTimeoutMs) {
                session.closeAsync(WsCloseCodes.IDLE_TIMEOUT);
                continue;
            }
            session.sendPingAsync();
        }
    }

    @PreDestroy
    public void gracefulShutdown() {
        var sessions = subscriptionRegistry.getAllSessions();
        if (!sessions.isEmpty()) {
            log.info("Graceful shutdown: closing {} active WebSocket sessions with 1001 GOING_AWAY", sessions.size());
            for (ClientSession session : sessions) {
                session.closeNow(WsCloseCodes.GOING_AWAY);
            }
        }
        sendExecutor.shutdownNow();
    }

    private void handleSubscribe(ClientSession client, List<String> symbols, List<Timeframe> timeframes) {
        boolean accepted = subscriptionRegistry.subscribe(client, symbols, timeframes);
        if (!accepted) {
            sendError(client, "SUBSCRIPTION_LIMIT_EXCEEDED",
                    "Subscription limit of " + properties.getWebsocket().getMaxSubscriptionsPerSession() + " exceeded");
            return;
        }

        // Push latest quote immediately from Redis/cache and latest active forming candle so UI does not wait
        for (String symbol : symbols) {
            Optional<LatestTickSnapshot> snapshot = marketDataQueryService.getLatestTickSnapshot(symbol);
            snapshot.ifPresent(tick -> {
                try {
                    Map<String, Object> msg = new LinkedHashMap<>();
                    msg.put("type", "tick");
                    msg.put("symbol", tick.symbol());
                    msg.put("price", tick.price());
                    msg.put("bid", tick.bid());
                    msg.put("ask", tick.ask());
                    msg.put("time", tick.time());
                    client.enqueue("tick:" + symbol, objectMapper.writeValueAsString(msg));
                } catch (Exception ex) {
                    log.debug("Failed to serialize initial quote for {}: {}", symbol, ex.getMessage());
                }
            });

            if (timeframes != null && !timeframes.isEmpty()) {
                for (Timeframe tf : timeframes) {
                    Optional<CandleUpdateEvent> forming = marketDataQueryService.getLatestFormingCandle(symbol, tf);
                    forming.ifPresent(candle -> {
                        try {
                            Map<String, Object> candleBody = new LinkedHashMap<>();
                            candleBody.put("time", candle.time());
                            candleBody.put("open", candle.open());
                            candleBody.put("high", candle.high());
                            candleBody.put("low", candle.low());
                            candleBody.put("close", candle.close());
                            candleBody.put("volume", candle.volume());

                            Map<String, Object> msg = new LinkedHashMap<>();
                            msg.put("type", "candle");
                            msg.put("symbol", candle.symbol());
                            msg.put("timeframe", tf.getCode());
                            msg.put("closed", candle.closed());
                            msg.put("candle", candleBody);

                            client.enqueue("candle:" + symbol + ":" + tf.getCode(), objectMapper.writeValueAsString(msg));
                        } catch (Exception ex) {
                            log.debug("Failed to serialize initial forming candle for {} {}: {}",
                                    symbol, tf.getCode(), ex.getMessage());
                        }
                    });
                }
            }
        }
    }

    private void sendError(ClientSession client, String code, String message) {
        try {
            Map<String, Object> err = new LinkedHashMap<>();
            err.put("type", "error");
            err.put("code", code);
            err.put("message", message);
            client.enqueue(null, objectMapper.writeValueAsString(err));
        } catch (Exception ex) {
            log.debug("Failed to serialize WebSocket error frame: {}", ex.getMessage());
        }
    }
}
