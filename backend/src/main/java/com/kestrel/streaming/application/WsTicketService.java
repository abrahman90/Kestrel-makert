package com.kestrel.streaming.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.TokenHashUtil;
import com.kestrel.common.security.UserActiveChecker;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Optional;
import java.util.UUID;

/**
 * Issues and atomically consumes single-use WebSocket handshake tickets stored in Redis.
 * Raw tickets are never stored in Redis (only SHA-256 hashes) and never logged.
 */
@Slf4j
@Service
public class WsTicketService {

    static final String KEY_PREFIX = "ws:ticket:";

    private final ObjectProvider<StringRedisTemplate> redisTemplateProvider;
    private final UserActiveChecker userActiveChecker;
    private final KestrelProperties properties;
    private final MeterRegistry meterRegistry;

    public WsTicketService(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            UserActiveChecker userActiveChecker,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.redisTemplateProvider = redisTemplateProvider;
        this.userActiveChecker = userActiveChecker;
        this.properties = properties;
        this.meterRegistry = meterRegistry;
    }

    public WsTicketResult issueTicket(UUID userId) {
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            throw new KestrelException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "WS_TICKET_STORE_UNAVAILABLE",
                    "WebSocket ticket store is unavailable");
        }
        long ttlSeconds = Math.max(5L, properties.getWebsocket().getTicketTtlSeconds());
        String rawTicket = TokenHashUtil.generateOpaqueToken();
        String key = KEY_PREFIX + TokenHashUtil.sha256Hex(rawTicket);

        redis.opsForValue().set(key, userId.toString(), Duration.ofSeconds(ttlSeconds));
        log.debug("Issued single-use WebSocket ticket for user {} (ttl={}s)", userId, ttlSeconds);
        return new WsTicketResult(rawTicket, ttlSeconds);
    }

    /**
     * Atomically consumes a one-time ticket via Redis GETDEL.
     * Returns the owning userId only if the ticket existed, had not expired, was unused,
     * and belongs to an enabled user account.
     */
    public Optional<UUID> consumeTicket(String rawTicket) {
        if (rawTicket == null || rawTicket.isBlank()) {
            recordRejected("missing");
            return Optional.empty();
        }
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            recordRejected("store_unavailable");
            return Optional.empty();
        }

        String key = KEY_PREFIX + TokenHashUtil.sha256Hex(rawTicket.trim());
        String storedUserId = redis.opsForValue().getAndDelete(key);
        if (storedUserId == null || storedUserId.isBlank()) {
            recordRejected("invalid_or_expired");
            return Optional.empty();
        }

        UUID userId;
        try {
            userId = UUID.fromString(storedUserId);
        } catch (IllegalArgumentException ex) {
            recordRejected("corrupt");
            return Optional.empty();
        }

        if (!userActiveChecker.isUserEnabled(userId)) {
            recordRejected("user_disabled");
            return Optional.empty();
        }
        return Optional.of(userId);
    }

    public void recordRejected(String reason) {
        meterRegistry.counter("kestrel.ws.tickets.rejected", "reason", reason).increment();
    }
}
