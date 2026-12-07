package com.kestrel.alert.engine;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.NormalizedTickEvent;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.Acknowledgment;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Batch-consumes {@code market.ticks.normalized} and evaluates active alerts in memory per symbol
 * without blocking on notification channels. Routes poison payloads to
 * {@code market.ticks.normalized.dlt} and commits offsets after batch evaluation completes.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class AlertTickKafkaConsumer {

    private final AlertEvaluationService alertEvaluationService;
    private final ObjectMapper objectMapper;
    private final MeterRegistry meterRegistry;
    private final KestrelProperties properties;
    private final ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider;
    private final Counter malformedCounter;

    @Autowired
    public AlertTickKafkaConsumer(
            AlertEvaluationService alertEvaluationService,
            ObjectMapper objectMapper,
            MeterRegistry meterRegistry,
            KestrelProperties properties,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider) {
        this.alertEvaluationService = alertEvaluationService;
        this.objectMapper = objectMapper;
        this.meterRegistry = meterRegistry;
        this.properties = properties;
        this.kafkaTemplateProvider = kafkaTemplateProvider;
        this.malformedCounter = meterRegistry.counter("kestrel.alerts.ticks.malformed");
    }

    public AlertTickKafkaConsumer(
            AlertEvaluationService alertEvaluationService,
            ObjectMapper objectMapper,
            MeterRegistry meterRegistry) {
        this(alertEvaluationService, objectMapper, meterRegistry, new KestrelProperties(), null);
    }

    @KafkaListener(
            id = "kestrel-alert-evaluator",
            topics = "${kestrel.marketdata.kafka.topics.ticks-normalized:market.ticks.normalized}",
            groupId = "${kestrel.marketdata.kafka.consumer-groups.alerts:kestrel-alert-evaluator}",
            containerFactory = "kestrelBatchKafkaListenerContainerFactory",
            concurrency = "${kestrel.marketdata.kafka.concurrency.alerts:6}"
    )
    public void onNormalizedTickBatch(List<ConsumerRecord<String, String>> records, Acknowledgment acknowledgment) {
        if (records == null || records.isEmpty()) {
            if (acknowledgment != null) {
                acknowledgment.acknowledge();
            }
            return;
        }

        for (ConsumerRecord<String, String> rec : records) {
            onNormalizedTickWithKey(rec.key(), rec.value());
        }

        if (acknowledgment != null) {
            acknowledgment.acknowledge();
        }
    }

    public void onNormalizedTick(String payload) {
        onNormalizedTickWithKey(null, payload);
    }

    private void onNormalizedTickWithKey(String key, String payload) {
        NormalizedTickEvent tick;
        try {
            tick = objectMapper.readValue(payload, NormalizedTickEvent.class);
        } catch (Exception ex) {
            malformedCounter.increment();
            sendToDlt(key, payload);
            return;
        }
        if (tick == null) {
            malformedCounter.increment();
            sendToDlt(key, payload);
            return;
        }
        alertEvaluationService.evaluateTick(tick);
    }

    private void sendToDlt(String key, String payload) {
        KafkaTemplate<String, String> template = kafkaTemplateProvider != null
                ? kafkaTemplateProvider.getIfAvailable()
                : null;
        if (template == null) {
            return;
        }
        String dltTopic = properties.getMarketdata().getKafka().getTopics().getTicksNormalizedDlt();
        try {
            template.send(dltTopic, key != null ? key : "malformed", payload == null ? "" : payload);
        } catch (Exception ex) {
            log.warn("Failed to route malformed alert tick to {}: {}", dltTopic, ex.getClass().getSimpleName());
        }
    }
}
