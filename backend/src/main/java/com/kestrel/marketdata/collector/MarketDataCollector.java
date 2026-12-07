package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RawTickEvent;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Coordinates startup historical candle backfill, warms up the Kafka producer on the Spring
 * startup thread before starting market-data providers, publishes raw ticks to
 * {@code market.ticks.raw} keyed by normalized symbol (pinning the Spring Boot classloader on
 * provider callback threads), and updates provider health when publishing fails.
 */
@Slf4j
@Component
public class MarketDataCollector implements SmartLifecycle {

    private final MarketDataProvider provider;
    private final HistoricalCandleBackfillService backfillService;
    private final LiveHistoricalCandleService liveHistoricalCandleService;
    private final ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider;
    private final MarketDataProviderHealthRegistry healthRegistry;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;
    private final Counter collectedTicksCounter;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final ConcurrentHashMap<String, Instant> lastTickTimeByProvider = new ConcurrentHashMap<>();

    @Autowired
    public MarketDataCollector(
            MarketDataProvider provider,
            HistoricalCandleBackfillService backfillService,
            ObjectProvider<LiveHistoricalCandleService> liveHistoricalCandleServiceProvider,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectProvider<MarketDataProviderHealthRegistry> healthRegistryProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.provider = provider;
        this.backfillService = backfillService;
        this.liveHistoricalCandleService = liveHistoricalCandleServiceProvider != null
                ? liveHistoricalCandleServiceProvider.getIfAvailable()
                : null;
        this.kafkaTemplateProvider = kafkaTemplateProvider;
        this.healthRegistry = healthRegistryProvider != null ? healthRegistryProvider.getIfAvailable() : null;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.collectedTicksCounter = meterRegistry.counter("kestrel.marketdata.ticks.collected");
        Gauge.builder("kestrel.marketdata.last_tick.age_seconds", this, MarketDataCollector::secondsSinceLastTick)
                .description("Seconds elapsed since the most recent market tick from any provider")
                .register(meterRegistry);
    }

    public MarketDataCollector(
            MarketDataProvider provider,
            HistoricalCandleBackfillService backfillService,
            ObjectProvider<LiveHistoricalCandleService> liveHistoricalCandleServiceProvider,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this(
                provider,
                backfillService,
                liveHistoricalCandleServiceProvider,
                kafkaTemplateProvider,
                null,
                objectMapper,
                properties,
                meterRegistry
        );
    }

    public MarketDataCollector(
            MarketDataProvider provider,
            HistoricalCandleBackfillService backfillService,
            ObjectProvider<KafkaTemplate<String, String>> kafkaTemplateProvider,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this(
                provider,
                backfillService,
                null,
                kafkaTemplateProvider,
                null,
                objectMapper,
                properties,
                meterRegistry
        );
    }

    @Override
    public void start() {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        if (properties.getMarketdata().isBackfillOnStartup()) {
            try {
                backfillService.backfillIfMissing();
            } catch (Exception ex) {
                log.error("Historical candle backfill failed: {}", ex.getMessage(), ex);
            }
            if (liveHistoricalCandleService != null && liveHistoricalCandleService.isRealHistoricalEnabled()) {
                liveHistoricalCandleService.backfillStartupRealDataAsync();
            }
        }
        if (properties.getMarketdata().isCollectorEnabled()) {
            if (!warmUpKafkaProducer()) {
                running.set(false);
                throw new IllegalStateException("Kafka producer warmup failed; refusing to start market-data providers");
            }
            log.info("Starting MarketDataCollector with provider={}", provider.name());
            provider.start(this::publishRawTick);
        }
    }

    /**
     * Eagerly initializes Kafka {@link ProducerConfig} and the underlying {@code KafkaProducer}
     * on the main Spring thread (with Spring Boot's classloader active) before any provider
     * WebSocket/HttpClient worker thread can trigger lazy static initialization.
     */
    boolean warmUpKafkaProducer() {
        KafkaTemplate<String, String> kafkaTemplate = kafkaTemplateProvider != null
                ? kafkaTemplateProvider.getIfAvailable()
                : null;
        if (kafkaTemplate == null) {
            return true;
        }
        String rawTopic = properties.getMarketdata().getKafka().getTopics().getTicksRaw();
        ClassLoader appClassLoader = MarketDataCollector.class.getClassLoader();
        ClassLoader previousCl = Thread.currentThread().getContextClassLoader();
        Thread.currentThread().setContextClassLoader(appClassLoader);
        try {
            Class.forName(ProducerConfig.class.getName(), true, appClassLoader);
            var partitions = kafkaTemplate.execute(p -> p.partitionsFor(rawTopic));
            int partitionCount = partitions != null ? partitions.size() : 0;
            log.info("Kafka producer warmed up on startup thread (topic={}, partitions={})", rawTopic, partitionCount);
            return true;
        } catch (Throwable ex) {
            String summary = describeThrowable(ex);
            log.error("Kafka producer warmup failed for topic {}: {}", rawTopic, summary, ex);
            recordPublishError(provider != null ? provider.name() : "collector", ex, "Kafka producer warmup failed: " + summary);
            return false;
        } finally {
            Thread.currentThread().setContextClassLoader(previousCl);
        }
    }

    @Override
    public void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        provider.stop();
        log.info("Stopped MarketDataCollector");
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    @Override
    public int getPhase() {
        return Integer.MAX_VALUE - 10;
    }

    public void publishRawTick(RawTickEvent tick) {
        if (tick == null) {
            return;
        }
        String providerName = (tick.provider() == null || tick.provider().isBlank()) ? provider.name() : tick.provider();
        KafkaTemplate<String, String> kafkaTemplate = kafkaTemplateProvider != null
                ? kafkaTemplateProvider.getIfAvailable()
                : null;
        if (kafkaTemplate == null) {
            lastTickTimeByProvider.put(providerName, tick.timestamp() != null ? tick.timestamp() : Instant.now());
            return;
        }

        ClassLoader appClassLoader = MarketDataCollector.class.getClassLoader();
        ClassLoader previousCl = Thread.currentThread().getContextClassLoader();
        Thread.currentThread().setContextClassLoader(appClassLoader);
        try {
            String key = tick.symbol().trim().toUpperCase(Locale.ROOT);
            String payload = objectMapper.writeValueAsString(tick);
            String rawTopic = properties.getMarketdata().getKafka().getTopics().getTicksRaw();
            Instant tickTimestamp = tick.timestamp() != null ? tick.timestamp() : Instant.now();

            var future = kafkaTemplate.send(rawTopic, key, payload);
            if (future != null) {
                future.whenComplete((result, ex) -> {
                    if (ex != null) {
                        String summary = describeThrowable(ex);
                        log.error("Async Kafka raw-tick publish failed for {} (provider={}): {}",
                                key, providerName, summary, ex);
                        recordPublishError(providerName, ex, "Async Kafka raw-tick publish failed: " + summary);
                    } else {
                        lastTickTimeByProvider.put(providerName, tickTimestamp);
                        if (healthRegistry != null
                                && healthRegistry.getSnapshot(providerName).status() == ProviderHealthState.ERROR) {
                            healthRegistry.recordSuccess(providerName, 200);
                        }
                    }
                });
            } else {
                lastTickTimeByProvider.put(providerName, tickTimestamp);
            }
            collectedTicksCounter.increment();
        } catch (Throwable ex) {
            String summary = describeThrowable(ex);
            log.error("Failed to publish raw tick for {} (provider={}): {}",
                    tick.symbol(), providerName, summary, ex);
            recordPublishError(providerName, ex, "Failed to publish raw tick: " + summary);
        } finally {
            Thread.currentThread().setContextClassLoader(previousCl);
        }
    }

    private void recordPublishError(String providerName, Throwable ex, String summary) {
        if (healthRegistry == null) {
            return;
        }
        Throwable root = ex != null && ex.getCause() != null ? ex.getCause() : ex;
        String category = root != null ? root.getClass().getSimpleName() : "PUBLISH_ERROR";
        healthRegistry.recordPublishError(providerName, category, summary);
    }

    private static String describeThrowable(Throwable t) {
        if (t == null) {
            return "unknown";
        }
        StringBuilder sb = new StringBuilder();
        Throwable cur = t;
        int depth = 0;
        while (cur != null && depth < 5) {
            if (depth > 0) {
                sb.append(" <- ");
            }
            sb.append(cur.getClass().getName());
            if (cur.getMessage() != null && !cur.getMessage().isBlank()) {
                sb.append(": ").append(cur.getMessage());
            }
            cur = cur.getCause() != cur ? cur.getCause() : null;
            depth++;
        }
        return sb.toString();
    }

    public Map<String, Instant> getLastTickTimeByProvider() {
        return Collections.unmodifiableMap(new LinkedHashMap<>(lastTickTimeByProvider));
    }

    public double secondsSinceLastTick() {
        Instant latest = null;
        for (Instant ts : lastTickTimeByProvider.values()) {
            if (latest == null || ts.isAfter(latest)) {
                latest = ts;
            }
        }
        if (latest == null) {
            return -1.0;
        }
        return Math.max(0.0, Duration.between(latest, Instant.now()).toMillis() / 1000.0);
    }
}
