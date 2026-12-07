package com.kestrel.notification.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.notification.application.AlertNotificationProcessor;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

/**
 * Consumes {@code alerts.triggered} and delegates idempotent channel delivery to
 * {@link AlertNotificationProcessor}. Poison or unparseable payloads are routed to the
 * dead-letter topic {@code alerts.triggered.dlt} so consumer progress is never blocked.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class AlertTriggeredKafkaConsumer {

    private final AlertNotificationProcessor processor;
    private final ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;
    private final Counter dltCounter;

    public AlertTriggeredKafkaConsumer(
            AlertNotificationProcessor processor,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.processor = processor;
        this.kafkaTemplateProvider = kafkaTemplateProvider;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.dltCounter = Counter.builder("kestrel.notifications.dlt")
                .description("Poison alert trigger messages routed to alerts.triggered.dlt")
                .register(meterRegistry);
    }

    @KafkaListener(
            id = "kestrel-notification-dispatcher",
            topics = "${kestrel.marketdata.kafka.topics.alerts-triggered:alerts.triggered}",
            groupId = "${kestrel.marketdata.kafka.consumer-groups.notifications:kestrel-notification-dispatcher}",
            containerFactory = "kestrelRecordKafkaListenerContainerFactory"
    )
    public void onAlertTriggered(String payload) {
        AlertTriggeredEvent event;
        try {
            event = objectMapper.readValue(payload, AlertTriggeredEvent.class);
        } catch (Exception ex) {
            log.warn("Unparseable alerts.triggered message; routing to DLT: {}", ex.getClass().getSimpleName());
            sendToDeadLetter("parse-error", payload);
            return;
        }

        try {
            processor.process(event);
        } catch (Exception ex) {
            log.error("Fatal error processing alert trigger {}; routing to DLT: {}",
                    event != null ? event.triggerEventId() : "null", ex.getClass().getSimpleName());
            String key = (event != null && event.userId() != null) ? event.userId().toString() : "unknown";
            sendToDeadLetter(key, payload);
        }
    }

    private void sendToDeadLetter(String key, String rawPayload) {
        dltCounter.increment();
        KafkaTemplate<String, String> kafkaTemplate = kafkaTemplateProvider.getIfAvailable();
        if (kafkaTemplate == null) {
            return;
        }
        String dltTopic = properties.getMarketdata().getKafka().getTopics().getAlertsTriggeredDlt();
        try {
            kafkaTemplate.send(dltTopic, key, rawPayload == null ? "" : rawPayload);
        } catch (Exception ex) {
            log.error("Failed to publish poison message to DLT {}: {}", dltTopic, ex.getClass().getSimpleName());
        }
    }
}
