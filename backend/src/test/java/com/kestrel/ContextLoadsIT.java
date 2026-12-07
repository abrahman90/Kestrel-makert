package com.kestrel;

import com.kestrel.common.security.JwtAuthenticationFilter;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.streaming.application.WsTicketService;
import com.kestrel.streaming.websocket.MarketWebSocketHandler;
import com.kestrel.user.application.UserAccountService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.ApplicationContext;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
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
 * Verifies the full Spring ApplicationContext starts cleanly with circular references disabled.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Testcontainers
@TestPropertySource(properties = {
        "spring.main.allow-circular-references=false",
        "spring.autoconfigure.exclude=org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=context-loads-it-jwt-secret-key-at-least-32-bytes!",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=true"
})
class ContextLoadsIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_context_it")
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

    @Test
    void applicationContextStartsWithoutCircularDependencies() {
        assertThat(context.getBean(PasswordEncoder.class)).isNotNull();
        assertThat(context.getBean(SecurityFilterChain.class)).isNotNull();
        assertThat(context.getBean(JwtAuthenticationFilter.class)).isNotNull();
        assertThat(context.getBean(UserAccountService.class)).isNotNull();
        assertThat(context.getBean(WsTicketService.class)).isNotNull();
        assertThat(context.getBean(MarketWebSocketHandler.class)).isNotNull();
        assertThat(context.getBean(MarketDataQueryService.class)).isNotNull();
    }
}
