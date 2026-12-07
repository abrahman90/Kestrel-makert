package com.kestrel.common.redis;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.streaming.redis.RedisPubSubConfig;
import com.kestrel.streaming.redis.RedisStreamSubscriber;
import com.kestrel.streaming.websocket.MarketWebSocketHandler;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;

import java.net.ServerSocket;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class RedisResilienceAndStartupTest {

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant start) {
            this.current = start;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @Configuration
    @EnableConfigurationProperties(KestrelProperties.class)
    static class UnreachableRedisConfig {

        @Bean
        int closedRedisPort() throws Exception {
            try (ServerSocket socket = new ServerSocket(0)) {
                return socket.getLocalPort();
            }
        }

        @Bean
        RedisConnectionFactory redisConnectionFactory(int closedRedisPort) {
            RedisStandaloneConfiguration standalone = new RedisStandaloneConfiguration("127.0.0.1", closedRedisPort);
            LettuceClientConfiguration clientConfig = LettuceClientConfiguration.builder()
                    .commandTimeout(Duration.ofMillis(300))
                    .shutdownTimeout(Duration.ofMillis(100))
                    .build();
            LettuceConnectionFactory factory = new LettuceConnectionFactory(standalone, clientConfig);
            factory.afterPropertiesSet();
            return factory;
        }

        @Bean
        StringRedisTemplate stringRedisTemplate(RedisConnectionFactory factory) {
            return new StringRedisTemplate(factory);
        }

        @Bean
        ObjectMapper objectMapper() {
            return new ObjectMapper().findAndRegisterModules();
        }

        @Bean
        MarketWebSocketHandler marketWebSocketHandler() {
            return mock(MarketWebSocketHandler.class);
        }
    }

    @Test
    void applicationContextStartsCleanlyWhenRedisIsUnreachable() {
        ApplicationContextRunner runner = new ApplicationContextRunner()
                .withUserConfiguration(
                        UnreachableRedisConfig.class,
                        RedisResilienceGuard.class,
                        RedisStreamSubscriber.class,
                        RedisPubSubConfig.class,
                        RedisQuoteStore.class
                )
                .withPropertyValues(
                        "kestrel.websocket.redis-pubsub-enabled=true",
                        "kestrel.redis.pubsub-recovery-interval-ms=2000"
                );

        runner.run(ctx -> {
            assertThat(ctx).hasNotFailed();
            assertThat(ctx).hasSingleBean(RedisMessageListenerContainer.class);
            RedisMessageListenerContainer container = ctx.getBean(RedisMessageListenerContainer.class);
            assertThat(container.isAutoStartup()).isFalse();

            SmartLifecycle starter = ctx.getBean("kestrelRedisPubSubStarter", SmartLifecycle.class);
            assertThat(starter.isRunning()).isTrue();

            // Best-effort quote lookup returns empty without throwing even though Redis is unreachable
            RedisQuoteStore quoteStore = ctx.getBean(RedisQuoteStore.class);
            assertThat(quoteStore.getQuote("EUR/USD")).isEmpty();
        });
    }

    @Test
    void circuitBreakerOpensAndRateLimitsWarningsWithSuppressedCount() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-03T12:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getRedis().setCircuitBreakerFailureThreshold(2);
        props.getRedis().setCircuitBreakerOpenSeconds(15L);
        props.getRedis().setWarnLogIntervalSeconds(30L);

        RedisResilienceGuard guard = new RedisResilienceGuard(props, clock);

        // Failure 1 -> emits initial WARN (0 suppressed), stays CLOSED
        guard.recordFailure("quote.get", new RuntimeException("refused"));
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.CLOSED);
        assertThat(guard.getSuppressedWarningCount()).isEqualTo(0L);

        // Failure 2 (within 30s) -> suppressed warning count becomes 1, circuit trips OPEN
        clock.advanceSeconds(5);
        guard.recordFailure("quote.get", new RuntimeException("refused"));
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.OPEN);
        assertThat(guard.allowCall()).isFalse();
        assertThat(guard.getSuppressedWarningCount()).isEqualTo(1L);

        // Failure 3 (still within 30s) -> suppressed becomes 2
        clock.advanceSeconds(5);
        guard.recordFailure("pubsub.start", new RuntimeException("refused"));
        assertThat(guard.getSuppressedWarningCount()).isEqualTo(2L);

        // Advance past 30s -> next failure logs again and resets suppressed count to 0
        clock.advanceSeconds(25);
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.HALF_OPEN);
        guard.recordFailure("pubsub.start", new RuntimeException("refused"));
        assertThat(guard.getSuppressedWarningCount()).isEqualTo(0L);
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.OPEN);

        // Advance past open window -> HALF_OPEN -> success restores CLOSED
        clock.advanceSeconds(20);
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.HALF_OPEN);
        guard.recordSuccess();
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.CLOSED);
        assertThat(guard.isAvailable()).isTrue();
    }
}
