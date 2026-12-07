package com.kestrel.streaming.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RealtimeMarketBroadcaster;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.common.util.Timeframe;
import com.kestrel.streaming.redis.RedisStreamSubscriber;
import com.kestrel.streaming.websocket.MarketWebSocketHandler;
import com.kestrel.streaming.websocket.WsCloseCodes;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Cross-module facade for pushing real-time ticks, candles, and alert notifications,
 * disconnecting disabled users' WebSocket sessions across all instances, and reporting active
 * connection counts. Falls back cleanly to local delivery whenever Redis Pub/Sub is unavailable.
 */
@Slf4j
@Service
public class MarketStreamService implements RealtimeMarketBroadcaster {

    private final ObjectProvider<StringRedisTemplate> redisTemplateProvider;
    private final ObjectProvider<RedisMessageListenerContainer> listenerContainerProvider;
    private final MarketWebSocketHandler webSocketHandler;
    private final SubscriptionRegistry subscriptionRegistry;
    private final ObjectMapper objectMapper;
    private final RedisResilienceGuard redisResilienceGuard;

    @Autowired
    public MarketStreamService(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            MarketWebSocketHandler webSocketHandler,
            SubscriptionRegistry subscriptionRegistry,
            ObjectMapper objectMapper,
            ObjectProvider<RedisResilienceGuard> redisResilienceGuardProvider,
            ObjectProvider<RedisMessageListenerContainer> listenerContainerProvider) {
        this.redisTemplateProvider = redisTemplateProvider;
        this.listenerContainerProvider = listenerContainerProvider;
        this.webSocketHandler = webSocketHandler;
        this.subscriptionRegistry = subscriptionRegistry;
        this.objectMapper = objectMapper;
        RedisResilienceGuard guard = redisResilienceGuardProvider != null ? redisResilienceGuardProvider.getIfAvailable() : null;
        this.redisResilienceGuard = guard != null ? guard : new RedisResilienceGuard(new KestrelProperties());
    }

    public MarketStreamService(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            MarketWebSocketHandler webSocketHandler,
            SubscriptionRegistry subscriptionRegistry,
            ObjectMapper objectMapper,
            ObjectProvider<RedisResilienceGuard> redisResilienceGuardProvider) {
        this(redisTemplateProvider, webSocketHandler, subscriptionRegistry, objectMapper, redisResilienceGuardProvider, null);
    }

    public MarketStreamService(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            MarketWebSocketHandler webSocketHandler,
            SubscriptionRegistry subscriptionRegistry,
            ObjectMapper objectMapper) {
        this(redisTemplateProvider, webSocketHandler, subscriptionRegistry, objectMapper, null, null);
    }

    @Override
    public boolean isRedisPubSubActive() {
        if (!redisResilienceGuard.isAvailable()) {
            return false;
        }
        RedisMessageListenerContainer container = listenerContainerProvider != null
                ? listenerContainerProvider.getIfAvailable()
                : null;
        return container != null && container.isRunning();
    }

    @Override
    public void broadcastTick(String symbol, String tickJson) {
        webSocketHandler.fanOutTick(symbol, tickJson);
    }

    @Override
    public void broadcastCandle(String symbol, Timeframe timeframe, String candleJson, boolean closed) {
        webSocketHandler.fanOutCandle(symbol, timeframe, candleJson, closed);
    }

    @Override
    public void broadcastCandlesRefreshed(String symbol, Timeframe timeframe, String refreshJson) {
        webSocketHandler.fanOutCandlesRefreshed(symbol, timeframe, refreshJson);
    }

    public void publishAlertToUser(UUID userId, String alertId, String symbol, String message) {
        publishAlertToUser(userId, null, alertId, symbol, null, null, null, null, message);
    }

    public void publishAlertToUser(
            UUID userId,
            String triggerEventId,
            String alertId,
            String symbol,
            String condition,
            String targetPrice,
            String triggeredPrice,
            java.time.Instant triggeredAt,
            String message) {
        String json;
        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("type", "alert");
            if (triggerEventId != null && !triggerEventId.isBlank()) {
                payload.put("triggerEventId", triggerEventId);
            }
            payload.put("alertId", alertId);
            payload.put("symbol", symbol);
            if (condition != null && !condition.isBlank()) {
                payload.put("condition", condition);
            }
            if (targetPrice != null && !targetPrice.isBlank()) {
                payload.put("targetPrice", targetPrice);
            }
            if (triggeredPrice != null && !triggeredPrice.isBlank()) {
                payload.put("triggeredPrice", triggeredPrice);
            }
            if (triggeredAt != null) {
                payload.put("triggeredAt", triggeredAt.toString());
            }
            payload.put("message", message);
            json = objectMapper.writeValueAsString(payload);
        } catch (Exception ex) {
            log.warn("Failed to serialize WebSocket alert for user {}: {}", userId, ex.getClass().getSimpleName());
            return;
        }

        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis != null) {
            boolean sent = redisResilienceGuard.executeBestEffort(
                    "pubsub.publishAlert",
                    () -> redis.convertAndSend(RedisStreamSubscriber.ALERTS_PREFIX + userId, json)
            );
            if (sent) {
                return;
            }
        }
        webSocketHandler.deliverAlertToUser(userId, json);
    }

    /**
     * Immediately closes all open WebSocket sessions belonging to {@code userId} with
     * close code {@code 4403 USER_DISABLED}, propagating via Redis pub/sub when available.
     */
    public void disconnectUserSessions(UUID userId) {
        webSocketHandler.closeUserSessions(userId, WsCloseCodes.USER_DISABLED);
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis != null) {
            redisResilienceGuard.executeBestEffort(
                    "pubsub.disconnectUser",
                    () -> redis.convertAndSend(RedisStreamSubscriber.DISCONNECT_PREFIX + userId, "disabled")
            );
        }
    }

    public int activeConnectionCount() {
        return subscriptionRegistry.activeConnectionCount();
    }
}
