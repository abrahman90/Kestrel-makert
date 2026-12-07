package com.kestrel.streaming.redis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.util.Timeframe;
import com.kestrel.streaming.websocket.MarketWebSocketHandler;
import com.kestrel.streaming.websocket.WsCloseCodes;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.connection.Message;
import org.springframework.data.redis.connection.MessageListener;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Receives Redis pub/sub messages on {@code ticks:*}, {@code candles:*}, {@code alerts:*},
 * and {@code control:disconnect:*} and applies them locally across all backend instances.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RedisStreamSubscriber implements MessageListener {

    public static final String TICKS_PREFIX = "ticks:";
    public static final String CANDLES_PREFIX = "candles:";
    public static final String ALERTS_PREFIX = "alerts:";
    public static final String DISCONNECT_PREFIX = "control:disconnect:";

    private final MarketWebSocketHandler webSocketHandler;
    private final ObjectMapper objectMapper;

    @Override
    public void onMessage(Message message, byte[] pattern) {
        String channel = new String(message.getChannel(), StandardCharsets.UTF_8);
        String body = new String(message.getBody(), StandardCharsets.UTF_8);

        if (channel.startsWith(TICKS_PREFIX)) {
            String symbol = channel.substring(TICKS_PREFIX.length()).trim().toUpperCase(Locale.ROOT);
            webSocketHandler.fanOutTick(symbol, body);
            return;
        }

        if (channel.startsWith(CANDLES_PREFIX)) {
            handleCandleMessage(channel.substring(CANDLES_PREFIX.length()).trim().toUpperCase(Locale.ROOT), body);
            return;
        }

        if (channel.startsWith(ALERTS_PREFIX)) {
            handleAlertMessage(channel.substring(ALERTS_PREFIX.length()), body);
            return;
        }

        if (channel.startsWith(DISCONNECT_PREFIX)) {
            handleDisconnectMessage(channel.substring(DISCONNECT_PREFIX.length()));
        }
    }

    private void handleCandleMessage(String symbol, String body) {
        try {
            JsonNode root = objectMapper.readTree(body);
            String msgType = root.path("type").asText("candle");
            if ("candles_refreshed".equals(msgType)) {
                JsonNode tfNode = root.get("timeframe");
                if (tfNode != null) {
                    Timeframe timeframe = Timeframe.fromCode(tfNode.asText());
                    webSocketHandler.fanOutCandlesRefreshed(symbol, timeframe, body);
                }
                return;
            }
            JsonNode tfNode = root.get("timeframe");
            JsonNode candleNode = root.get("candle");
            if (tfNode == null || candleNode == null) {
                return;
            }
            Timeframe timeframe = Timeframe.fromCode(tfNode.asText());
            boolean closed = root.has("closed") && root.get("closed").asBoolean(false);

            Map<String, Object> outbound = new LinkedHashMap<>();
            outbound.put("type", "candle");
            outbound.put("symbol", symbol);
            outbound.put("timeframe", timeframe.getCode());
            outbound.put("closed", closed);
            outbound.put("candle", candleNode);

            webSocketHandler.fanOutCandle(symbol, timeframe, objectMapper.writeValueAsString(outbound), closed);
        } catch (Exception ex) {
            log.debug("Ignored malformed Redis candle pub/sub payload on {}: {}", symbol, ex.getMessage());
        }
    }

    private void handleAlertMessage(String rawUserId, String body) {
        try {
            UUID userId = UUID.fromString(rawUserId);
            webSocketHandler.deliverAlertToUser(userId, body);
        } catch (IllegalArgumentException ex) {
            log.debug("Ignored Redis alert pub/sub message with invalid userId channel");
        }
    }

    private void handleDisconnectMessage(String rawUserId) {
        try {
            UUID userId = UUID.fromString(rawUserId);
            webSocketHandler.closeUserSessions(userId, WsCloseCodes.USER_DISABLED);
        } catch (IllegalArgumentException ex) {
            log.debug("Ignored Redis disconnect pub/sub message with invalid userId");
        }
    }
}
