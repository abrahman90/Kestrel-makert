package com.kestrel.streaming.websocket;

import com.kestrel.streaming.application.ConflatingOutboundQueue;
import io.github.bucket4j.Bucket;
import io.micrometer.core.instrument.Counter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PingMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.SessionLimitExceededException;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

/**
 * Represents a connected WebSocket client with:
 * - bounded conflating outgoing queue (never blocks Redis/Kafka listener threads)
 * - per-connection send timeout via {@link ConcurrentWebSocketSessionDecorator}
 * - per-connection incoming message rate limiter (Bucket4j)
 * - activity timestamp tracking for heartbeat / idle timeout and session expiry
 */
@Slf4j
public class ClientSession {

    private final String sessionId;
    private final UUID userId;
    private final WebSocketSession delegate;
    private final Instant connectedAt;
    private final Instant expiresAt;
    private final ConflatingOutboundQueue outboundQueue;
    private final Bucket incomingRateLimiter;
    private final ExecutorService sendExecutor;
    private final Counter messagesSentCounter;
    private final Counter messagesDroppedCounter;
    private final Counter slowConsumerClosedCounter;
    private final Consumer<ClientSession> onClosedCallback;

    private final AtomicLong lastActivityMillis;
    private final AtomicBoolean draining = new AtomicBoolean(false);
    private final AtomicBoolean closed = new AtomicBoolean(false);

    public ClientSession(
            WebSocketSession rawSession,
            UUID userId,
            Instant connectedAt,
            Instant expiresAt,
            int outgoingQueueCapacity,
            int sendTimeoutMs,
            int maxMessagesPerSecond,
            ExecutorService sendExecutor,
            Counter messagesSentCounter,
            Counter messagesDroppedCounter,
            Counter slowConsumerClosedCounter,
            Consumer<ClientSession> onClosedCallback) {
        this.sessionId = rawSession.getId();
        this.userId = userId;
        int sendBufferLimit = Math.max(64 * 1024, outgoingQueueCapacity * 512);
        this.delegate = new ConcurrentWebSocketSessionDecorator(
                rawSession,
                Math.max(500, sendTimeoutMs),
                sendBufferLimit
        );
        this.connectedAt = connectedAt;
        this.expiresAt = expiresAt;
        this.outboundQueue = new ConflatingOutboundQueue(outgoingQueueCapacity);
        int safeRate = Math.max(1, maxMessagesPerSecond);
        this.incomingRateLimiter = Bucket.builder()
                .addLimit(limit -> limit.capacity(safeRate).refillGreedy(safeRate, Duration.ofSeconds(1)))
                .build();
        this.sendExecutor = sendExecutor;
        this.messagesSentCounter = messagesSentCounter;
        this.messagesDroppedCounter = messagesDroppedCounter;
        this.slowConsumerClosedCounter = slowConsumerClosedCounter;
        this.onClosedCallback = onClosedCallback;
        this.lastActivityMillis = new AtomicLong(connectedAt.toEpochMilli());
    }

    public String getSessionId() {
        return sessionId;
    }

    public UUID getUserId() {
        return userId;
    }

    public Instant getConnectedAt() {
        return connectedAt;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public long getLastActivityMillis() {
        return lastActivityMillis.get();
    }

    public void touchActivity(long nowMillis) {
        lastActivityMillis.set(nowMillis);
    }

    public boolean tryConsumeIncomingQuota() {
        return incomingRateLimiter.tryConsume(1);
    }

    public boolean isOpen() {
        return !closed.get() && delegate.isOpen();
    }

    /**
     * Non-blocking enqueue onto this session's bounded queue.
     * Conflates keyed frames (e.g. ticks for the same symbol); closes as slow consumer on overflow.
     */
    public void enqueue(String conflationKey, String jsonPayload) {
        if (!isOpen()) {
            return;
        }
        ConflatingOutboundQueue.OfferResult result = outboundQueue.offer(conflationKey, jsonPayload);
        if (result == ConflatingOutboundQueue.OfferResult.CONFLATED) {
            messagesDroppedCounter.increment();
        } else if (result == ConflatingOutboundQueue.OfferResult.OVERFLOW) {
            slowConsumerClosedCounter.increment();
            log.warn("Closing slow consumer session {} for user {} (queue capacity={})",
                    sessionId, userId, outboundQueue.capacity());
            closeAsync(WsCloseCodes.SLOW_CONSUMER);
            return;
        }
        scheduleDrain();
    }

    public void sendPingAsync() {
        if (!isOpen()) {
            return;
        }
        try {
            sendExecutor.execute(() -> {
                if (!isOpen()) {
                    return;
                }
                try {
                    delegate.sendMessage(new PingMessage());
                } catch (SessionLimitExceededException ex) {
                    slowConsumerClosedCounter.increment();
                    closeNow(WsCloseCodes.SLOW_CONSUMER);
                } catch (IOException | IllegalStateException ex) {
                    closeNow(CloseStatus.SESSION_NOT_RELIABLE);
                }
            });
        } catch (Exception ignored) {
            // Executor shutting down
        }
    }

    public void closeAsync(CloseStatus status) {
        if (!closed.compareAndSet(false, true)) {
            return;
        }
        outboundQueue.clear();
        onClosedCallback.accept(this);
        try {
            sendExecutor.execute(() -> closeDelegateQuietly(status));
        } catch (Exception ex) {
            closeDelegateQuietly(status);
        }
    }

    public void closeNow(CloseStatus status) {
        if (!closed.compareAndSet(false, true)) {
            return;
        }
        outboundQueue.clear();
        onClosedCallback.accept(this);
        closeDelegateQuietly(status);
    }

    public void markClosedByTransport() {
        if (closed.compareAndSet(false, true)) {
            outboundQueue.clear();
            onClosedCallback.accept(this);
        }
    }

    private void scheduleDrain() {
        if (draining.compareAndSet(false, true)) {
            try {
                sendExecutor.execute(this::drainLoop);
            } catch (Exception ex) {
                draining.set(false);
            }
        }
    }

    private void drainLoop() {
        try {
            while (isOpen()) {
                String payload = outboundQueue.poll();
                if (payload == null) {
                    break;
                }
                try {
                    delegate.sendMessage(new TextMessage(payload));
                    messagesSentCounter.increment();
                } catch (SessionLimitExceededException ex) {
                    slowConsumerClosedCounter.increment();
                    log.warn("Closing slow consumer session {} for user {} (send timeout/buffer exceeded)",
                            sessionId, userId);
                    closeNow(WsCloseCodes.SLOW_CONSUMER);
                    return;
                } catch (IOException | IllegalStateException ex) {
                    closeNow(CloseStatus.SESSION_NOT_RELIABLE);
                    return;
                }
            }
        } finally {
            draining.set(false);
            // Re-check for frames enqueued just before draining flag cleared
            if (isOpen() && outboundQueue.size() > 0) {
                scheduleDrain();
            }
        }
    }

    private void closeDelegateQuietly(CloseStatus status) {
        try {
            if (delegate.isOpen()) {
                delegate.close(status);
            }
        } catch (Exception ignored) {
            // Best-effort close
        }
    }
}
