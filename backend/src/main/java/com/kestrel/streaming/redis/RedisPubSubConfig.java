package com.kestrel.streaming.redis;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.redis.RedisResilienceGuard;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.PatternTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;

import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Configures Redis pub/sub streaming listeners so startup NEVER fails when Redis is unreachable.
 * {@link #kestrelRedisMessageListenerContainer} has {@code autoStartup = false}, and
 * {@link #kestrelRedisPubSubStarter} connects/retries it asynchronously in the background.
 */
@Slf4j
@Configuration
@ConditionalOnProperty(name = "kestrel.websocket.redis-pubsub-enabled", havingValue = "true", matchIfMissing = true)
public class RedisPubSubConfig {

    @Bean
    public RedisMessageListenerContainer kestrelRedisMessageListenerContainer(
            RedisConnectionFactory connectionFactory,
            RedisStreamSubscriber subscriber,
            KestrelProperties properties,
            RedisResilienceGuard redisResilienceGuard) {

        long recoveryIntervalMs = Math.max(1000L, properties.getRedis().getPubsubRecoveryIntervalMs());
        RedisMessageListenerContainer container = new RedisMessageListenerContainer();
        container.setConnectionFactory(connectionFactory);
        container.setAutoStartup(false);
        container.setRecoveryInterval(recoveryIntervalMs);
        container.setErrorHandler(ex -> redisResilienceGuard.recordFailure("pubsub.listener", ex));
        container.addMessageListener(subscriber, List.of(
                new PatternTopic(RedisStreamSubscriber.TICKS_PREFIX + "*"),
                new PatternTopic(RedisStreamSubscriber.CANDLES_PREFIX + "*"),
                new PatternTopic(RedisStreamSubscriber.ALERTS_PREFIX + "*"),
                new PatternTopic(RedisStreamSubscriber.DISCONNECT_PREFIX + "*")
        ));
        return container;
    }

    @Bean
    public SmartLifecycle kestrelRedisPubSubStarter(
            RedisMessageListenerContainer kestrelRedisMessageListenerContainer,
            KestrelProperties properties,
            RedisResilienceGuard redisResilienceGuard) {
        return new ResilientRedisPubSubLifecycle(
                kestrelRedisMessageListenerContainer,
                properties,
                redisResilienceGuard
        );
    }

    static final class ResilientRedisPubSubLifecycle implements SmartLifecycle {

        private final RedisMessageListenerContainer container;
        private final KestrelProperties properties;
        private final RedisResilienceGuard redisResilienceGuard;
        private final AtomicBoolean running = new AtomicBoolean(false);

        private ScheduledExecutorService starterExecutor;
        private ScheduledFuture<?> retryTask;

        ResilientRedisPubSubLifecycle(
                RedisMessageListenerContainer container,
                KestrelProperties properties,
                RedisResilienceGuard redisResilienceGuard) {
            this.container = container;
            this.properties = properties;
            this.redisResilienceGuard = redisResilienceGuard;
        }

        @Override
        public synchronized void start() {
            if (!running.compareAndSet(false, true)) {
                return;
            }
            long recoveryMs = Math.max(1000L, properties.getRedis().getPubsubRecoveryIntervalMs());
            this.starterExecutor = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "kestrel-redis-pubsub-starter");
                t.setDaemon(true);
                return t;
            });
            this.retryTask = this.starterExecutor.scheduleWithFixedDelay(
                    this::tryStartContainer,
                    0L,
                    recoveryMs,
                    TimeUnit.MILLISECONDS
            );
        }

        private void tryStartContainer() {
            if (!running.get()) {
                return;
            }
            if (container.isRunning()) {
                cancelRetryTask();
                return;
            }
            try {
                container.start();
                redisResilienceGuard.recordSuccess();
                log.info("Started Redis pub/sub listener container");
                cancelRetryTask();
            } catch (Throwable ex) {
                try {
                    container.stop();
                } catch (Throwable ignored) {
                    // Best-effort cleanup of partially started container
                }
                redisResilienceGuard.recordFailure("pubsub.start", ex);
            }
        }

        private synchronized void cancelRetryTask() {
            if (retryTask != null) {
                retryTask.cancel(false);
                retryTask = null;
            }
        }

        @Override
        public synchronized void stop() {
            if (!running.compareAndSet(true, false)) {
                return;
            }
            cancelRetryTask();
            if (starterExecutor != null) {
                starterExecutor.shutdownNow();
                starterExecutor = null;
            }
            try {
                if (container.isRunning()) {
                    container.stop();
                }
            } catch (Throwable ex) {
                log.debug("Ignoring Redis pub/sub stop error during shutdown: {}", ex.getClass().getSimpleName());
            }
        }

        @Override
        public boolean isRunning() {
            return running.get();
        }

        @Override
        public int getPhase() {
            return Integer.MAX_VALUE - 5;
        }
    }
}
