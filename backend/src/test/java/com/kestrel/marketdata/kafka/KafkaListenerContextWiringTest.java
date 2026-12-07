package com.kestrel.marketdata.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.kestrel.alert.engine.AlertEvaluationService;
import com.kestrel.alert.engine.AlertTickKafkaConsumer;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.RedisCandleSeriesCache;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.normalization.TickNormalizer;
import com.kestrel.marketdata.validation.TickValidator;
import com.kestrel.notification.application.AlertNotificationProcessor;
import com.kestrel.notification.application.NotificationPersistenceHelper;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.channel.WebhookDispatcher;
import com.kestrel.notification.kafka.AlertTriggeredKafkaConsumer;
import com.kestrel.notification.kafka.NotificationOutboxKafkaConsumer;
import com.kestrel.streaming.application.MarketStreamService;
import com.kestrel.user.application.UserAccountService;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.config.ConcurrentKafkaListenerContainerFactory;
import org.springframework.kafka.config.KafkaListenerContainerFactory;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.listener.ContainerProperties;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.kafka.test.EmbeddedKafkaBroker;
import org.springframework.kafka.test.context.EmbeddedKafka;
import org.springframework.kafka.test.utils.ContainerTestUtils;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Boots a real Spring Boot + {@link KafkaAutoConfiguration} + {@link EmbeddedKafkaBroker} context
 * containing {@link MarketDataKafkaConfig} and all four {@code @KafkaListener} consumers so any
 * bean-definition ordering bug (such as missing container factories or unresolved containerFactory
 * names) fails fast during {@code mvn test}.
 */
@SpringBootTest(
        classes = {
                MarketDataKafkaConfig.class,
                TickNormalizationConsumer.class,
                CandleAggregationConsumer.class,
                AlertTickKafkaConsumer.class,
                AlertTriggeredKafkaConsumer.class,
                NotificationOutboxKafkaConsumer.class,
                AlertNotificationProcessor.class,
                EmailDispatcher.class,
                KafkaListenerContextWiringTest.TestWiringSupportConfig.class
        },
        webEnvironment = SpringBootTest.WebEnvironment.NONE
)
@ImportAutoConfiguration(KafkaAutoConfiguration.class)
@EmbeddedKafka(
        partitions = 1,
        topics = {
                "market.ticks.raw",
                "market.ticks.raw.dlt",
                "market.ticks.normalized",
                "market.ticks.normalized.dlt",
                "market.candles",
                "alerts.triggered",
                "alerts.triggered.dlt",
                "notifications.out"
        }
)
@TestPropertySource(properties = {
        "spring.main.allow-circular-references=false",
        "spring.kafka.bootstrap-servers=${spring.embedded.kafka.brokers}",
        "spring.kafka.consumer.auto-offset-reset=earliest",
        "spring.kafka.consumer.enable-auto-commit=false",
        "spring.kafka.listener.type=batch",
        "spring.kafka.listener.ack-mode=manual_immediate",
        "kestrel.marketdata.kafka.enabled=true",
        "kestrel.marketdata.kafka.concurrency.normalization=1",
        "kestrel.marketdata.kafka.concurrency.aggregation=1",
        "kestrel.marketdata.kafka.concurrency.alerts=1",
        "kestrel.marketdata.kafka.partitions.ticks-raw=1",
        "kestrel.marketdata.kafka.partitions.ticks-normalized=1",
        "kestrel.marketdata.kafka.partitions.candles=1",
        "kestrel.marketdata.kafka.partitions.alerts-triggered=1",
        "kestrel.marketdata.kafka.partitions.notifications-out=1"
})
class KafkaListenerContextWiringTest {

    @TestConfiguration
    @EnableConfigurationProperties(KestrelProperties.class)
    static class TestWiringSupportConfig {
        @Bean
        ObjectMapper objectMapper() {
            return new ObjectMapper().registerModule(new JavaTimeModule());
        }

        @Bean
        MeterRegistry meterRegistry() {
            return new SimpleMeterRegistry();
        }

        @Bean
        TickNormalizer tickNormalizer() {
            return new TickNormalizer();
        }

        @Bean
        OhlcAggregator ohlcAggregator(MeterRegistry registry) {
            return new OhlcAggregator(registry);
        }
    }

    @MockitoBean
    SymbolRepository symbolRepository;
    @MockitoBean
    TickValidator tickValidator;
    @MockitoBean
    CandleBatchWriter candleBatchWriter;
    @MockitoBean
    RedisQuoteStore redisQuoteStore;
    @MockitoBean
    CandleReadRepository candleReadRepository;
    @MockitoBean
    RedisCandleSeriesCache candleSeriesCache;
    @MockitoBean
    AlertEvaluationService alertEvaluationService;
    @MockitoBean
    NotificationPersistenceHelper notificationPersistenceHelper;
    @MockitoBean
    UserAccountService userAccountService;
    @MockitoBean
    MarketStreamService marketStreamService;
    @MockitoBean
    WebhookDispatcher webhookDispatcher;

    @Autowired
    ApplicationContext context;

    @Autowired
    KafkaListenerEndpointRegistry listenerRegistry;

    @Autowired
    EmbeddedKafkaBroker embeddedKafka;

    @Test
    void allContainerFactoriesAndKafkaListenersWireAndReceivePartitionAssignments() {
        ConcurrentKafkaListenerContainerFactory<?, ?> batchFactory = context.getBean(
                "kestrelBatchKafkaListenerContainerFactory", ConcurrentKafkaListenerContainerFactory.class);
        ConcurrentKafkaListenerContainerFactory<?, ?> recordFactory = context.getBean(
                "kestrelRecordKafkaListenerContainerFactory", ConcurrentKafkaListenerContainerFactory.class);

        assertThat(batchFactory.getContainerProperties().getAckMode())
                .isEqualTo(ContainerProperties.AckMode.MANUAL_IMMEDIATE);
        assertThat(recordFactory.getContainerProperties().getAckMode())
                .isEqualTo(ContainerProperties.AckMode.RECORD);

        // Verify all 5 @KafkaListener methods reference an existing KafkaListenerContainerFactory bean
        Map<String, Object> listeners = Map.of(
                "tickNormalizationConsumer", context.getBean(TickNormalizationConsumer.class),
                "candleAggregationConsumer", context.getBean(CandleAggregationConsumer.class),
                "alertTickKafkaConsumer", context.getBean(AlertTickKafkaConsumer.class),
                "alertTriggeredKafkaConsumer", context.getBean(AlertTriggeredKafkaConsumer.class),
                "notificationOutboxKafkaConsumer", context.getBean(NotificationOutboxKafkaConsumer.class)
        );
        assertThat(context.getBean(EmailDispatcher.class)).isNotNull();
        assertThat(context.getBean(AlertNotificationProcessor.class)).isNotNull();
        for (Object bean : listeners.values()) {
            Class<?> targetClass = AopUtils.getTargetClass(bean);
            for (Method method : targetClass.getDeclaredMethods()) {
                KafkaListener kl = method.getAnnotation(KafkaListener.class);
                if (kl != null && !kl.containerFactory().isBlank()) {
                    assertThat(context.containsBean(kl.containerFactory()))
                            .as("containerFactory '%s' on %s.%s", kl.containerFactory(), targetClass.getSimpleName(), method.getName())
                            .isTrue();
                    assertThat(context.getBean(kl.containerFactory())).isInstanceOf(KafkaListenerContainerFactory.class);
                }
            }
        }

        // Verify all 5 listener containers started and received partitions from the embedded broker
        for (String id : new String[]{
                "kestrel-tick-normalization",
                "kestrel-candle-aggregation",
                "kestrel-alert-evaluator",
                "kestrel-notification-dispatcher",
                "kestrel-notification-email-dispatcher"
        }) {
            MessageListenerContainer container = listenerRegistry.getListenerContainer(id);
            assertThat(container).as("listener container '%s'", id).isNotNull();
            assertThat(container.isRunning()).as("listener container '%s' running", id).isTrue();
            ContainerTestUtils.waitForAssignment(container, 1);
        }
    }
}
