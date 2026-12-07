package com.kestrel.notification.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.channel.WebhookDispatcher;
import com.kestrel.notification.domain.NotificationChannel;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationEntity;
import com.kestrel.notification.domain.NotificationOutboxEvent;
import com.kestrel.streaming.application.MarketStreamService;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserNotificationTarget;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Processes {@link AlertTriggeredEvent} messages idempotently across chosen channels
 * ({@code IN_APP}, {@code EMAIL}, {@code WEBHOOK}), respecting user settings and ensuring
 * channel failures are strictly isolated from each other and never block {@code alerts.triggered}.
 *
 * <p>Outbound emails are persisted as {@code PENDING} and published to {@code notifications.out}
 * so SMTP retries/backoff execute in the dedicated outbox consumer, never inside
 * {@code AlertTriggeredKafkaConsumer}.
 */
@Slf4j
@Service
public class AlertNotificationProcessor {

    private final NotificationPersistenceHelper persistenceHelper;
    private final UserAccountService userAccountService;
    private final MarketStreamService marketStreamService;
    private final EmailDispatcher emailDispatcher;
    private final WebhookDispatcher webhookDispatcher;
    private final MeterRegistry meterRegistry;
    private final ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;

    /**
     * Bounded async fallback used ONLY when KafkaTemplate is unavailable (e.g. Kafka disabled),
     * ensuring AlertTriggeredKafkaConsumer never blocks on SMTP I/O.
     */
    private final ExecutorService fallbackEmailExecutor = new ThreadPoolExecutor(
            1,
            2,
            30L,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(128),
            r -> {
                Thread t = new Thread(r, "kestrel-email-fallback");
                t.setDaemon(true);
                return t;
            },
            new ThreadPoolExecutor.AbortPolicy()
    );

    @Autowired
    public AlertNotificationProcessor(
            NotificationPersistenceHelper persistenceHelper,
            UserAccountService userAccountService,
            MarketStreamService marketStreamService,
            EmailDispatcher emailDispatcher,
            WebhookDispatcher webhookDispatcher,
            MeterRegistry meterRegistry,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties) {
        this.persistenceHelper = persistenceHelper;
        this.userAccountService = userAccountService;
        this.marketStreamService = marketStreamService;
        this.emailDispatcher = emailDispatcher;
        this.webhookDispatcher = webhookDispatcher;
        this.meterRegistry = meterRegistry;
        this.kafkaTemplateProvider = kafkaTemplateProvider;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    @PreDestroy
    void shutdownFallbackExecutor() {
        fallbackEmailExecutor.shutdownNow();
    }

    public void process(AlertTriggeredEvent event) {
        if (event == null || event.alertId() == null || event.userId() == null) {
            return;
        }

        Optional<UserNotificationTarget> maybeTarget = userAccountService.findNotificationTarget(event.userId());
        if (maybeTarget.isEmpty() || !maybeTarget.get().enabled()) {
            log.debug("Skipping alert notification {} because user {} is missing or disabled",
                    event.triggerEventId(), event.userId());
            return;
        }
        UserNotificationTarget target = maybeTarget.get();

        String idempotencyKey = NotificationMessageFormatter.resolveIdempotencyKey(event);
        String plainMessage = NotificationMessageFormatter.formatPlainMessage(event);
        // Escape any HTML-sensitive characters before storing/pushing to UI clients
        String safeUiMessage = NotificationMessageFormatter.escapeHtml(plainMessage);

        Set<NotificationChannel> channels = parseRequestedChannels(event);
        for (NotificationChannel channel : channels) {
            try {
                switch (channel) {
                    case IN_APP -> handleInApp(event, target, idempotencyKey, safeUiMessage);
                    case EMAIL -> handleEmail(event, target, idempotencyKey, plainMessage);
                    case WEBHOOK -> handleWebhook(event, target, idempotencyKey, plainMessage);
                    case PUSH -> recordOutcome("push", NotificationDeliveryStatus.SKIPPED);
                }
            } catch (Exception ex) {
                // Isolate channel errors so email/webhook failures never block in-app/sound or vice versa
                log.error("Isolated {} notification error for trigger {}: {}",
                        channel, idempotencyKey, ex.getClass().getSimpleName());
                recordOutcome(channel.name().toLowerCase(Locale.ROOT), NotificationDeliveryStatus.FAILED);
            }
        }
    }

    private void handleInApp(
            AlertTriggeredEvent event,
            UserNotificationTarget target,
            String idempotencyKey,
            String safeUiMessage) {
        if (!target.notifyInApp()) {
            recordOutcome("in_app", NotificationDeliveryStatus.SKIPPED);
            return;
        }

        Optional<NotificationEntity> inserted = persistenceHelper.insertIdempotent(
                NotificationEntity.builder()
                        .userId(target.userId())
                        .alertId(event.alertId())
                        .triggerEventId(idempotencyKey)
                        .channel(NotificationChannel.IN_APP)
                        .message(safeUiMessage)
                        .deliveryStatus(NotificationDeliveryStatus.SENT)
                        .build());

        if (inserted.isEmpty()) {
            return; // Duplicate delivery skipped idempotently
        }

        marketStreamService.publishAlertToUser(
                target.userId(),
                idempotencyKey,
                event.alertId().toString(),
                event.symbol(),
                event.condition(),
                event.targetPrice() != null ? event.targetPrice().stripTrailingZeros().toPlainString() : null,
                event.triggeredPrice() != null ? event.triggeredPrice().stripTrailingZeros().toPlainString() : null,
                event.triggeredAt(),
                safeUiMessage);
        recordOutcome("in_app", NotificationDeliveryStatus.SENT);
    }

    private void handleEmail(
            AlertTriggeredEvent event,
            UserNotificationTarget target,
            String idempotencyKey,
            String plainMessage) {
        if (!target.notifyEmail()) {
            recordOutcome("email", NotificationDeliveryStatus.SKIPPED);
            return;
        }

        Optional<NotificationEntity> inserted = persistenceHelper.insertIdempotent(
                NotificationEntity.builder()
                        .userId(target.userId())
                        .alertId(event.alertId())
                        .triggerEventId(idempotencyKey)
                        .channel(NotificationChannel.EMAIL)
                        .message(plainMessage)
                        .deliveryStatus(NotificationDeliveryStatus.PENDING)
                        .build());

        if (inserted.isEmpty()) {
            return; // Duplicate delivery skipped idempotently (at most one email row per trigger)
        }

        NotificationEntity entity = inserted.get();
        NotificationOutboxEvent outboxEvent = new NotificationOutboxEvent(
                entity.getId(),
                idempotencyKey,
                target.userId(),
                event.alertId(),
                target.email(),
                event.symbol(),
                event.condition(),
                event.targetPrice(),
                event.triggeredPrice(),
                event.triggeredAt(),
                target.timezone(),
                event.note(),
                plainMessage
        );

        KafkaTemplate<String, String> kafkaTemplate = kafkaTemplateProvider != null
                ? kafkaTemplateProvider.getIfAvailable()
                : null;
        if (kafkaTemplate != null) {
            String outboxTopic = properties.getMarketdata().getKafka().getTopics().getNotificationsOut();
            try {
                String json = objectMapper.writeValueAsString(outboxEvent);
                kafkaTemplate.send(outboxTopic, target.userId().toString(), json)
                        .whenComplete((res, ex) -> {
                            if (ex != null) {
                                log.error("Failed to publish email outbox event {} to {}: {}",
                                        entity.getId(), outboxTopic, ex.getClass().getSimpleName());
                                persistenceHelper.updateDeliveryResult(
                                        entity.getId(),
                                        NotificationDeliveryStatus.FAILED,
                                        "Failed to enqueue email onto notifications.out");
                                recordOutcome("email", NotificationDeliveryStatus.FAILED);
                            }
                        });
                recordOutcome("email", NotificationDeliveryStatus.PENDING);
                return;
            } catch (Exception ex) {
                log.error("Failed to serialize email outbox event {}: {}", entity.getId(), ex.getClass().getSimpleName());
                persistenceHelper.updateDeliveryResult(
                        entity.getId(),
                        NotificationDeliveryStatus.FAILED,
                        "Failed to serialize email outbox event");
                recordOutcome("email", NotificationDeliveryStatus.FAILED);
                return;
            }
        }

        // Fallback when Kafka is disabled: dispatch asynchronously off the consumer thread
        try {
            recordOutcome("email", NotificationDeliveryStatus.PENDING);
            fallbackEmailExecutor.execute(() -> {
                EmailDispatcher.DispatchResult result = emailDispatcher.sendAlertEmailWithRetries(outboxEvent);
                persistenceHelper.updateDeliveryResult(entity.getId(), result.status(), result.failureReason());
                recordOutcome("email", result.status());
            });
        } catch (Exception ex) {
            persistenceHelper.updateDeliveryResult(
                    entity.getId(),
                    NotificationDeliveryStatus.FAILED,
                    "Email fallback queue saturated");
            recordOutcome("email", NotificationDeliveryStatus.FAILED);
        }
    }

    private void handleWebhook(
            AlertTriggeredEvent event,
            UserNotificationTarget target,
            String idempotencyKey,
            String plainMessage) {
        Optional<NotificationEntity> inserted = persistenceHelper.insertIdempotent(
                NotificationEntity.builder()
                        .userId(target.userId())
                        .alertId(event.alertId())
                        .triggerEventId(idempotencyKey)
                        .channel(NotificationChannel.WEBHOOK)
                        .message(plainMessage)
                        .deliveryStatus(NotificationDeliveryStatus.PENDING)
                        .build());

        if (inserted.isEmpty()) {
            return; // Duplicate delivery skipped idempotently
        }

        NotificationEntity entity = inserted.get();
        if (target.webhookUrl() == null || target.webhookUrl().isBlank()) {
            persistenceHelper.updateDeliveryResult(
                    entity.getId(),
                    NotificationDeliveryStatus.SKIPPED,
                    "No webhook URL configured in user settings");
            recordOutcome("webhook", NotificationDeliveryStatus.SKIPPED);
            return;
        }

        // Dispatch on bounded executor so slow external webhooks never delay Kafka consumption
        webhookDispatcher.dispatchAsync(
                target.webhookUrl(),
                target.webhookSecret(),
                event,
                plainMessage,
                result -> {
                    persistenceHelper.updateDeliveryResult(
                            entity.getId(), result.status(), result.failureReason());
                    recordOutcome("webhook", result.status());
                });
    }

    private Set<NotificationChannel> parseRequestedChannels(AlertTriggeredEvent event) {
        Set<NotificationChannel> result = new LinkedHashSet<>();
        if (event.notificationMethods() == null) {
            return result;
        }
        for (String raw : event.notificationMethods()) {
            try {
                result.add(NotificationChannel.fromString(raw));
            } catch (IllegalArgumentException ignored) {
                log.debug("Ignoring unknown notification method on alert {}", event.alertId());
            }
        }
        return result;
    }

    private void recordOutcome(String channelTag, NotificationDeliveryStatus status) {
        String metricName = switch (status) {
            case SENT -> "kestrel.notifications.sent";
            case FAILED -> "kestrel.notifications.failed";
            case SKIPPED -> "kestrel.notifications.skipped";
            case PENDING -> "kestrel.notifications.pending";
        };
        meterRegistry.counter(metricName, "channel", channelTag.toLowerCase(Locale.ROOT)).increment();
    }
}
