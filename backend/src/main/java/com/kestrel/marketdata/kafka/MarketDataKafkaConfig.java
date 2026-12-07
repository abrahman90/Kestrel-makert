package com.kestrel.marketdata.kafka;

import com.kestrel.common.config.KestrelProperties;
import lombok.RequiredArgsConstructor;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.config.TopicConfig;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.ConcurrentKafkaListenerContainerFactory;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.ConsumerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.ContainerProperties;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.serializer.DeserializationException;
import org.springframework.messaging.converter.MessageConversionException;
import org.springframework.util.backoff.ExponentialBackOff;
import com.fasterxml.jackson.core.JsonProcessingException;

@Configuration
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
@RequiredArgsConstructor
public class MarketDataKafkaConfig {

    private final KestrelProperties properties;

    @Bean
    public NewTopic ticksRawTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getTicksRaw())
                .partitions(kafka.getPartitions().getTicksRaw())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getTicksRaw()))
                .build();
    }

    @Bean
    public NewTopic ticksRawDltTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getTicksRawDlt())
                .partitions(kafka.getPartitions().getTicksRaw())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getDlt()))
                .build();
    }

    @Bean
    public NewTopic ticksNormalizedTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getTicksNormalized())
                .partitions(kafka.getPartitions().getTicksNormalized())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getTicksNormalized()))
                .build();
    }

    @Bean
    public NewTopic ticksNormalizedDltTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getTicksNormalizedDlt())
                .partitions(kafka.getPartitions().getTicksNormalized())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getDlt()))
                .build();
    }

    @Bean
    public NewTopic candlesTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getCandles())
                .partitions(kafka.getPartitions().getCandles())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getCandles()))
                .build();
    }

    @Bean
    public NewTopic alertsTriggeredTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getAlertsTriggered())
                .partitions(kafka.getPartitions().getAlertsTriggered())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getAlertsTriggered()))
                .build();
    }

    @Bean
    public NewTopic alertsTriggeredDltTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getAlertsTriggeredDlt())
                .partitions(kafka.getPartitions().getAlertsTriggered())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getAlertsTriggered()))
                .build();
    }

    @Bean
    public NewTopic notificationsOutTopic() {
        var kafka = properties.getMarketdata().getKafka();
        return TopicBuilder.name(kafka.getTopics().getNotificationsOut())
                .partitions(kafka.getPartitions().getNotificationsOut())
                .replicas(1)
                .config(TopicConfig.RETENTION_MS_CONFIG, String.valueOf(kafka.getRetentionMs().getNotificationsOut()))
                .build();
    }

    /**
     * Batch listener factory with MANUAL_IMMEDIATE acks (offsets committed strictly after batch flush).
     *
     * <p>Transient infrastructure failures (TimescaleDB down, Hikari exhausted, Kafka broker timeout)
     * retry indefinitely with capped exponential backoff (1s -> 2s -> ... -> 15s, keeping poll() well
     * inside max.poll.interval.ms) without ever committing offsets or routing valid batches to DLT.
     * Only non-retryable malformed/deserialization exceptions route to topic-specific DLTs.
     */
    @Bean("kestrelBatchKafkaListenerContainerFactory")
    public ConcurrentKafkaListenerContainerFactory<String, String> kestrelBatchKafkaListenerContainerFactory(
            ConsumerFactory<String, String> consumerFactory,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider) {
        ConcurrentKafkaListenerContainerFactory<String, String> factory =
                new ConcurrentKafkaListenerContainerFactory<>();
        factory.setConsumerFactory(consumerFactory);
        factory.setBatchListener(true);
        factory.getContainerProperties().setAckMode(ContainerProperties.AckMode.MANUAL_IMMEDIATE);

        KafkaTemplate<String, String> template = kafkaTemplateProvider.getIfAvailable();
        ExponentialBackOff transientBackOff = new ExponentialBackOff(1000L, 2.0);
        transientBackOff.setMaxInterval(15_000L);
        transientBackOff.setMaxElapsedTime(Long.MAX_VALUE);

        DefaultErrorHandler errorHandler;
        if (template != null) {
            var topics = properties.getMarketdata().getKafka().getTopics();
            DeadLetterPublishingRecoverer recoverer = new DeadLetterPublishingRecoverer(template, (rec, ex) -> {
                String topic = rec.topic();
                String dlt = topic.equals(topics.getTicksRaw())
                        ? topics.getTicksRawDlt()
                        : topic.equals(topics.getTicksNormalized())
                        ? topics.getTicksNormalizedDlt()
                        : topic.equals(topics.getAlertsTriggered())
                        ? topics.getAlertsTriggeredDlt()
                        : topic + ".dlt";
                return new TopicPartition(dlt, rec.partition());
            });
            errorHandler = new DefaultErrorHandler(recoverer, transientBackOff);
        } else {
            errorHandler = new DefaultErrorHandler(transientBackOff);
        }
        errorHandler.addNotRetryableExceptions(
                JsonProcessingException.class,
                MessageConversionException.class,
                DeserializationException.class
        );
        factory.setCommonErrorHandler(errorHandler);
        return factory;
    }

    /**
     * Record listener factory kept for {@code alerts.triggered} (single-record notification dispatcher
     * with its own DLT routing).
     */
    @Bean("kestrelRecordKafkaListenerContainerFactory")
    public ConcurrentKafkaListenerContainerFactory<String, String> kestrelRecordKafkaListenerContainerFactory(
            ConsumerFactory<String, String> consumerFactory) {
        ConcurrentKafkaListenerContainerFactory<String, String> factory =
                new ConcurrentKafkaListenerContainerFactory<>();
        factory.setConsumerFactory(consumerFactory);
        factory.setBatchListener(false);
        factory.getContainerProperties().setAckMode(ContainerProperties.AckMode.RECORD);
        return factory;
    }
}
