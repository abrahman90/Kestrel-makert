package com.kestrel.streaming.websocket;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.streaming.application.SubscriptionRegistry;
import com.kestrel.streaming.application.WsTicketService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.util.MultiValueMap;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.UriComponentsBuilder;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Authenticates WebSocket upgrades on {@code /ws/market}:
 * 1. Validates the Origin header against configured CORS origins.
 * 2. Atomically consumes a single-use Redis ticket from {@code ?ticket=...} (no JWT in URL).
 * 3. Checks per-user connection limits before establishing the session.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class MarketHandshakeInterceptor implements HandshakeInterceptor {

    public static final String ATTR_USER_ID = "kestrel.ws.userId";

    private final WsTicketService wsTicketService;
    private final SubscriptionRegistry subscriptionRegistry;
    private final KestrelProperties properties;

    @Override
    public boolean beforeHandshake(
            ServerHttpRequest request,
            ServerHttpResponse response,
            WebSocketHandler wsHandler,
            Map<String, Object> attributes) {

        String origin = request.getHeaders().getFirst(HttpHeaders.ORIGIN);
        if (!isOriginAllowed(origin)) {
            wsTicketService.recordRejected("invalid_origin");
            response.setStatusCode(HttpStatus.FORBIDDEN);
            log.warn("Rejected WebSocket handshake with disallowed Origin header");
            return false;
        }

        MultiValueMap<String, String> queryParams = UriComponentsBuilder.fromUri(request.getURI())
                .build()
                .getQueryParams();
        String ticket = queryParams.getFirst("ticket");

        Optional<UUID> maybeUserId = wsTicketService.consumeTicket(ticket);
        if (maybeUserId.isEmpty()) {
            response.setStatusCode(HttpStatus.UNAUTHORIZED);
            return false;
        }

        UUID userId = maybeUserId.get();
        if (!subscriptionRegistry.canAcceptUserConnection(userId)) {
            wsTicketService.recordRejected("max_connections");
            response.setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
            log.warn("Rejected WebSocket handshake for user {}: max connections per user reached", userId);
            return false;
        }

        attributes.put(ATTR_USER_ID, userId);
        return true;
    }

    @Override
    public void afterHandshake(
            ServerHttpRequest request,
            ServerHttpResponse response,
            WebSocketHandler wsHandler,
            Exception exception) {
        // No-op
    }

    private boolean isOriginAllowed(String origin) {
        if (origin == null || origin.isBlank()) {
            return !properties.getWebsocket().isRequireOriginHeader();
        }
        List<String> allowed = properties.getSecurity().getCors().getAllowedOrigins();
        if (allowed == null || allowed.isEmpty()) {
            return false;
        }
        String trimmed = origin.trim();
        for (String candidate : allowed) {
            if (trimmed.equalsIgnoreCase(candidate.trim())) {
                return true;
            }
        }
        return false;
    }
}
