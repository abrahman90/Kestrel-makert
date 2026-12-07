package com.kestrel.notification.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.notification.application.NotificationPersistenceHelper;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.kestrel.notification.domain.NotificationEntity;
import com.kestrel.notification.domain.NotificationOutboxEvent;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.util.Locale;
import java.util.Optional;

/**
 * Dedicated consumer for {@code notifications.out} that performs bounded SMTP email delivery
 * and exponential-backoff retries asynchronously from {@code alerts.triggered}.
 *
 * <p>Guarantees:
 * <ul>
 *   <li>Notification record remains {@code PENDING} across bounded retries and transitions to
 *       its final status ({@code SENT}, {@code FAILED}, or {@code SKIPPED}) only once delivery
 *       completes or exhausts retries.</li>
 *   <li>On consumer replay, records already marked {@code SENT} or {@code SKIPPED} are skipped
 *       idempotently.</li>
 *   <li><strong>Documented crash window</strong>: SMTP is external and non-transactional with
 *       PostgreSQL. If the process crashes after SMTP accepts the message ({@code 250 OK}) and
 *       before {@code updateDeliveryResult(..., SENT)} + Kafka offset commit complete, a replay
 *       may deliver one duplicate email.</li>
 * </ul>
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class NotificationOutboxKafkaConsumer {

    private final NotificationPersistenceHelper persistenceHelper;
    private final EmailDispatcher emailDispatcher;
    private final ObjectMapper objectMapper;
    private final MeterRegistry meterRegistry;

    public NotificationOutboxKafkaConsumer(
            NotificationPersistenceHelper persistenceHelper,
            EmailDispatcher emailDispatcher,
            ObjectMapper objectMapper,
            MeterRegistry meterRegistry) {
        this.persistenceHelper = persistenceHelper;
        this.emailDispatcher = emailDispatcher;
        this.objectMapper = objectMapper;
        this.meterRegistry = meterRegistry;
    }

    @KafkaListener(
            id = "kestrel-notification-email-dispatcher",
            topics = "${kestrel.marketdata.kafka.topics.notifications-out:notifications.out}",
            groupId = "${kestrel.marketdata.kafka.consumer-groups.notifications-email:kestrel-notification-email-dispatcher}",
            containerFactory = "kestrelRecordKafkaListenerContainerFactory"
    )
    public void onNotificationOutbox(String payload) {
        NotificationOutboxEvent event;
        try {
            event = objectMapper.readValue(payload, NotificationOutboxEvent.class);
        } catch (Exception ex) {
            log.warn("Unparseable notifications.out payload; skipping: {}", ex.getClass().getSimpleName());
            return;
        }
        processOutboxEvent(event);
    }

    public void processOutboxEvent(NotificationOutboxEvent event) {
        if (event == null || event.notificationId() == null) {
            return;
        }

        // Idempotent replay guard: if this notification already reached a terminal state, do not re-send
        Optional<NotificationEntity> existing = persistenceHelper.findById(event.notificationId());
        if (existing.isPresent()) {
            NotificationDeliveryStatus currentStatus = existing.get().getDeliveryStatus();
            if (currentStatus == NotificationDeliveryStatus.SENT
                    || currentStatus == NotificationDeliveryStatus.SKIPPED) {
                log.debug("Skipping replay of already-finalized email notification {} (status={})",
                        event.notificationId(), currentStatus);
                return;
            }
        }

        // Status remains PENDING in PostgreSQL throughout bounded SMTP retries/backoff
        EmailDispatcher.DispatchResult result = emailDispatcher.sendAlertEmailWithRetries(event);
        persistenceHelper.updateDeliveryResult(event.notificationId(), result.status(), result.failureReason());
        recordOutcome("email", result.status());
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
