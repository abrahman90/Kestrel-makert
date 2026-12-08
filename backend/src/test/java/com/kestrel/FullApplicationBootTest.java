package com.kestrel;

import com.kestrel.admin.application.AdminService;
import com.kestrel.alert.engine.AlertEvaluationService;
import com.kestrel.chart.api.ChartController;
import com.kestrel.chart.application.ChartQueryService;
import com.kestrel.marketdata.collector.DeepHistoryBackfillService;
import com.kestrel.marketdata.domain.CandleBackfillStateRepository;
import com.kestrel.notification.application.AlertNotificationProcessor;
import com.kestrel.notification.channel.EmailDispatcher;
import com.kestrel.notification.kafka.AlertTriggeredKafkaConsumer;
import com.kestrel.notification.kafka.NotificationOutboxKafkaConsumer;
import com.kestrel.streaming.application.MarketStreamService;
import com.kestrel.user.application.UserAccountService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.ApplicationContext;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.kafka.test.context.EmbeddedKafka;
import org.springframework.kafka.test.utils.ContainerTestUtils;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Full-application boot test executed during {@code mvn test} (whenever Docker is available).
 *
 * <p>Boots the complete {@link KestrelBackendApplication} context against real Testcontainers
 * TimescaleDB/Postgres (Flyway {@code V1..V16} + Hibernate {@code ddl-auto=validate}),
 * Testcontainers Redis, and {@link EmbeddedKafka}, with all 5 {@code @KafkaListener} consumers
 * active — so bean wiring errors, missing {@code @Autowired} constructors, missing container
 * factories, circular dependencies, or JPA/Flyway schema mismatches fail immediately in
 * {@code mvn test} rather than at Docker runtime.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Testcontainers(disabledWithoutDocker = true)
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
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "spring.kafka.bootstrap-servers=${spring.embedded.kafka.brokers}",
        "spring.kafka.consumer.auto-offset-reset=earliest",
        "spring.kafka.consumer.enable-auto-commit=false",
        "kestrel.security.jwt.secret=full-boot-test-jwt-secret-key-at-least-32-bytes!",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=true",
        "kestrel.marketdata.kafka.concurrency.normalization=1",
        "kestrel.marketdata.kafka.concurrency.aggregation=1",
        "kestrel.marketdata.kafka.concurrency.alerts=1",
        "kestrel.marketdata.kafka.partitions.ticks-raw=1",
        "kestrel.marketdata.kafka.partitions.ticks-normalized=1",
        "kestrel.marketdata.kafka.partitions.candles=1",
        "kestrel.marketdata.kafka.partitions.alerts-triggered=1",
        "kestrel.marketdata.kafka.partitions.notifications-out=1",
        "kestrel.websocket.redis-pubsub-enabled=true",
        "kestrel.notifications.mail-enabled=false"
})
class FullApplicationBootTest {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_boot_test")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7.4.12-alpine"))
            .withExposedPorts(6379);

    @DynamicPropertySource
    static void registerRedisProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @Autowired
    private ApplicationContext context;

    @Autowired
    private KafkaListenerEndpointRegistry listenerRegistry;

    @Test
    void fullApplicationBootsWithValidatedSchemaAndAllKafkaConsumersAssigned() {
        assertThat(context.getBean(EmailDispatcher.class)).isNotNull();
        assertThat(context.getBean(AlertNotificationProcessor.class)).isNotNull();
        assertThat(context.getBean(AlertTriggeredKafkaConsumer.class)).isNotNull();
        assertThat(context.getBean(NotificationOutboxKafkaConsumer.class)).isNotNull();
        assertThat(context.getBean(AlertEvaluationService.class)).isNotNull();
        assertThat(context.getBean(UserAccountService.class)).isNotNull();
        assertThat(context.getBean(MarketStreamService.class)).isNotNull();
        assertThat(context.getBean(AdminService.class)).isNotNull();
        assertThat(context.getBean(ChartController.class)).isNotNull();
        assertThat(context.getBean(ChartQueryService.class)).isNotNull();
        assertThat(context.getBean(DeepHistoryBackfillService.class)).isNotNull();
        assertThat(context.getBean(CandleBackfillStateRepository.class)).isNotNull();

        for (String listenerId : new String[]{
                "kestrel-tick-normalization",
                "kestrel-candle-aggregation",
                "kestrel-alert-evaluator",
                "kestrel-notification-dispatcher",
                "kestrel-notification-email-dispatcher"
        }) {
            MessageListenerContainer container = listenerRegistry.getListenerContainer(listenerId);
            assertThat(container).as("listener container '%s'", listenerId).isNotNull();
            assertThat(container.isRunning()).as("listener container '%s' running", listenerId).isTrue();
            ContainerTestUtils.waitForAssignment(container, 1);
        }
    }
}
