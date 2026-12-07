package com.kestrel.notification.channel;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.SsrfUrlValidator;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

/**
 * Dispatches signed alert webhooks on a bounded executor pool with:
 * <ul>
 *   <li>SSRF validation immediately before each attempt (no private/loopback/link-local/metadata IPs).</li>
 *   <li>{@link HttpClient.Redirect#NEVER} so redirects cannot pivot to internal hosts.</li>
 *   <li>Strict connect &amp; read timeouts and capped response body reads.</li>
 *   <li>HMAC-SHA256 signing ({@code X-Kestrel-Signature} + {@code X-Kestrel-Timestamp}).</li>
 *   <li>Bounded retries with exponential backoff; NEVER logs webhook URLs or signing secrets.</li>
 * </ul>
 */
@Slf4j
@Component
public class WebhookDispatcher {

    private final SsrfUrlValidator ssrfUrlValidator;
    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final Timer webhookLatencyTimer;
    private final ThreadPoolExecutor executor;
    private final HttpClient httpClient;

    public record DispatchResult(NotificationDeliveryStatus status, String failureReason) {
    }

    public WebhookDispatcher(
            SsrfUrlValidator ssrfUrlValidator,
            KestrelProperties properties,
            ObjectMapper objectMapper,
            MeterRegistry meterRegistry) {
        this.ssrfUrlValidator = ssrfUrlValidator;
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.webhookLatencyTimer = Timer.builder("kestrel.notifications.webhook.latency")
                .description("Latency of outbound alert webhook HTTP delivery attempts")
                .register(meterRegistry);

        var wh = properties.getNotifications().getWebhook();
        int poolSize = Math.max(1, wh.getExecutorPoolSize());
        int queueCap = Math.max(16, wh.getExecutorQueueCapacity());
        AtomicInteger threadNum = new AtomicInteger(1);

        this.executor = new ThreadPoolExecutor(
                poolSize,
                poolSize,
                60L,
                TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(queueCap),
                runnable -> {
                    Thread t = new Thread(runnable, "kestrel-webhook-" + threadNum.getAndIncrement());
                    t.setDaemon(true);
                    return t;
                },
                new ThreadPoolExecutor.AbortPolicy()
        );
        this.executor.allowCoreThreadTimeOut(true);

        this.httpClient = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofMillis(Math.max(500, wh.getConnectTimeoutMs())))
                .build();
    }

    /**
     * Submits webhook delivery to the bounded executor so Kafka consumers and tick evaluators
     * are never blocked by slow or unresponsive external endpoints.
     */
    public void dispatchAsync(
            String webhookUrl,
            String webhookSecret,
            AlertTriggeredEvent event,
            String formattedMessage,
            Consumer<DispatchResult> onComplete) {
        try {
            executor.execute(() -> {
                DispatchResult result = deliverNow(webhookUrl, webhookSecret, event, formattedMessage);
                try {
                    onComplete.accept(result);
                } catch (Exception ex) {
                    log.warn("Webhook completion callback failed for alert {}: {}",
                            event.alertId(), ex.getClass().getSimpleName());
                }
            });
        } catch (RejectedExecutionException ex) {
            log.warn("Webhook executor queue saturated; rejecting webhook for alert {}", event.alertId());
            onComplete.accept(new DispatchResult(
                    NotificationDeliveryStatus.FAILED, "Webhook dispatcher queue saturated"));
        }
    }

    /**
     * Executes SSRF validation, HMAC signing, and bounded retries synchronously.
     * Never logs the webhook URL or secret.
     */
    public DispatchResult deliverNow(
            String webhookUrl,
            String webhookSecret,
            AlertTriggeredEvent event,
            String formattedMessage) {
        if (webhookUrl == null || webhookUrl.isBlank()) {
            return new DispatchResult(NotificationDeliveryStatus.SKIPPED, "No webhook URL configured");
        }
        if (webhookSecret == null || webhookSecret.isBlank()) {
            return new DispatchResult(NotificationDeliveryStatus.FAILED, "Webhook signing secret missing");
        }

        String rawPayload;
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("event", "alert.triggered");
            body.put("triggerEventId", event.triggerEventId());
            body.put("alertId", event.alertId().toString());
            body.put("symbol", event.symbol());
            body.put("condition", event.condition());
            body.put("targetPrice", event.targetPrice());
            body.put("triggeredPrice", event.triggeredPrice());
            body.put("triggeredAt", event.triggeredAt().toString());
            body.put("message", formattedMessage);
            if (event.note() != null) {
                body.put("note", event.note());
            }
            rawPayload = objectMapper.writeValueAsString(body);
        } catch (Exception ex) {
            return new DispatchResult(NotificationDeliveryStatus.FAILED, "Failed to serialize webhook payload");
        }

        var wh = properties.getNotifications().getWebhook();
        int maxRetries = Math.max(1, wh.getMaxRetries());
        long backoffMs = Math.max(50L, wh.getRetryBackoffMs());
        int readTimeoutMs = Math.max(500, wh.getReadTimeoutMs());
        int maxRespBytes = Math.max(256, wh.getMaxResponseBytes());

        String lastFailure = "Webhook delivery failed";

        for (int attempt = 1; attempt <= maxRetries; attempt++) {
            // Re-validate on every attempt to mitigate DNS rebinding
            URI validatedUri;
            try {
                validatedUri = ssrfUrlValidator.validateWebhookUrl(webhookUrl);
            } catch (KestrelException ex) {
                log.warn("Blocked webhook delivery for alert {} due to URL policy: {}",
                        event.alertId(), ex.getCode());
                return new DispatchResult(NotificationDeliveryStatus.FAILED, ex.getCode() + ": " + ex.getMessage());
            }

            long ts = Instant.now().getEpochSecond();
            String signature = WebhookSigner.sign(webhookSecret, ts, rawPayload);

            HttpRequest request = HttpRequest.newBuilder(validatedUri)
                    .timeout(Duration.ofMillis(readTimeoutMs))
                    .header("Content-Type", "application/json")
                    .header("User-Agent", "Kestrel-Alerts/1.0")
                    .header(WebhookSigner.TIMESTAMP_HEADER, String.valueOf(ts))
                    .header(WebhookSigner.SIGNATURE_HEADER, signature)
                    .POST(HttpRequest.BodyPublishers.ofString(rawPayload, StandardCharsets.UTF_8))
                    .build();

            Timer.Sample sample = Timer.start();
            try {
                HttpResponse<InputStream> response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
                drainBounded(response.body(), maxRespBytes);
                int status = response.statusCode();

                if (status >= 200 && status < 300) {
                    return new DispatchResult(NotificationDeliveryStatus.SENT, null);
                }
                if (status >= 300 && status < 400) {
                    // Never follow redirects (SSRF defense)
                    return new DispatchResult(
                            NotificationDeliveryStatus.FAILED,
                            "Webhook endpoint attempted redirect (HTTP " + status + "), which is disallowed");
                }
                lastFailure = "Webhook endpoint returned HTTP " + status;
                if (status >= 400 && status < 500 && status != 429) {
                    return new DispatchResult(NotificationDeliveryStatus.FAILED, lastFailure);
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return new DispatchResult(NotificationDeliveryStatus.FAILED, "Webhook delivery interrupted");
            } catch (Exception ex) {
                lastFailure = "Webhook transport error: " + ex.getClass().getSimpleName();
                log.debug("Webhook attempt {}/{} failed for alert {}: {}",
                        attempt, maxRetries, event.alertId(), ex.getClass().getSimpleName());
            } finally {
                sample.stop(webhookLatencyTimer);
            }

            if (attempt < maxRetries) {
                long sleepMs = backoffMs * (1L << Math.min(attempt - 1, 5));
                try {
                    Thread.sleep(sleepMs);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    return new DispatchResult(NotificationDeliveryStatus.FAILED, "Webhook retry interrupted");
                }
            }
        }

        return new DispatchResult(NotificationDeliveryStatus.FAILED, lastFailure);
    }

    private static void drainBounded(InputStream body, int maxBytes) {
        if (body == null) {
            return;
        }
        try (InputStream in = body) {
            byte[] buf = new byte[1024];
            int remaining = maxBytes;
            while (remaining > 0) {
                int read = in.read(buf, 0, Math.min(buf.length, remaining));
                if (read < 0) {
                    break;
                }
                remaining -= read;
            }
        } catch (Exception ignored) {
            // Best-effort bounded drain
        }
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdown();
        try {
            if (!executor.awaitTermination(5, TimeUnit.SECONDS)) {
                executor.shutdownNow();
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            executor.shutdownNow();
        }
    }
}
