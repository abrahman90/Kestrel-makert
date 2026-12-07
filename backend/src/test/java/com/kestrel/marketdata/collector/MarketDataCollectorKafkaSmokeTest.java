package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.JacksonConfig;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.ActiveSymbolSubscriptionProvider;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.kafka.MarketDataKafkaConfig;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.ConsumerRecords;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.kafka.core.DefaultKafkaConsumerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import org.springframework.kafka.test.EmbeddedKafkaBroker;
import org.springframework.kafka.test.context.EmbeddedKafka;
import org.springframework.kafka.test.utils.KafkaTestUtils;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Boots the real Spring Kafka producer/topic configuration alongside {@link JacksonConfig},
 * {@link MarketDataCollector}, and {@link BinanceMarketDataProvider} / {@link BiquoteMarketDataProvider}
 * to verify live raw ticks serialize and arrive on {@code market.ticks.raw} with zero static-initializer
 * or dependency errors.
 */
@SpringBootTest(
        classes = {
                JacksonConfig.class,
                MarketDataKafkaConfig.class,
                MarketDataCollector.class,
                MarketDataProviderHealthRegistry.class,
                MarketDataCollectorKafkaSmokeTest.SmokeSupportConfig.class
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
        "spring.kafka.producer.key-serializer=org.apache.kafka.common.serialization.StringSerializer",
        "spring.kafka.producer.value-serializer=org.apache.kafka.common.serialization.StringSerializer",
        "spring.kafka.producer.acks=all",
        "spring.kafka.producer.properties.enable.idempotence=true",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=true",
        "kestrel.marketdata.kafka.partitions.ticks-raw=1",
        "kestrel.marketdata.kafka.partitions.ticks-normalized=1",
        "kestrel.marketdata.kafka.partitions.candles=1",
        "kestrel.marketdata.kafka.partitions.alerts-triggered=1",
        "kestrel.marketdata.kafka.partitions.notifications-out=1"
})
class MarketDataCollectorKafkaSmokeTest {

    @TestConfiguration
    @EnableConfigurationProperties(KestrelProperties.class)
    static class SmokeSupportConfig {
        @Bean
        MeterRegistry meterRegistry() {
            return new SimpleMeterRegistry();
        }
    }

    @MockitoBean
    MarketDataProvider marketDataProvider;
    @MockitoBean
    HistoricalCandleBackfillService backfillService;
    @MockitoBean
    LiveHistoricalCandleService liveHistoricalCandleService;
    @MockitoBean
    SymbolRepository symbolRepository;
    @MockitoBean
    RedisQuoteStore redisQuoteStore;
    @MockitoBean
    ActiveSymbolSubscriptionProvider activeSubscriptionProvider;

    @Autowired
    MarketDataCollector collector;

    @Autowired
    KestrelProperties properties;

    @Autowired
    ObjectMapper objectMapper;

    @Autowired
    MarketDataProviderHealthRegistry healthRegistry;

    @Autowired
    EmbeddedKafkaBroker embeddedKafka;

    @Autowired
    ObjectProvider<RedisQuoteStore> redisQuoteStoreProvider;

    @Test
    void collectorPublishesBinanceAndBiquoteTicksToEmbeddedKafkaRawTopic() throws Exception {
        Map<String, Object> consumerProps = new LinkedHashMap<>(
                KafkaTestUtils.consumerProps(embeddedKafka, "smoke-raw-reader", true));
        consumerProps.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
        consumerProps.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);
        consumerProps.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);

        try (Consumer<String, String> consumer = new DefaultKafkaConsumerFactory<String, String>(consumerProps).createConsumer()) {
            embeddedKafka.consumeFromAnEmbeddedTopic(consumer, "market.ticks.raw");

            BinanceMarketDataProvider binance = new BinanceMarketDataProvider(properties, objectMapper, healthRegistry);
            binance.createListener(collector::publishRawTick);
            String binancePayload = """
                    {"stream":"btcusdt@aggTrade","data":{"e":"aggTrade","s":"BTCUSDT","p":"97250.50","q":"0.125","T":1765020000000}}
                    """;
            binance.handleMessage(binancePayload);

            BiquoteClient bqClient = new BiquoteClient(
                    properties, objectMapper, healthRegistry, new DefaultProviderSymbolMapper(properties),
                    java.time.Clock.systemUTC(), null);
            BiquoteMarketDataProvider biquote = new BiquoteMarketDataProvider(
                    properties, objectMapper, symbolRepository, bqClient,
                    redisQuoteStoreProvider, activeSubscriptionProvider);
            biquote.enableForTesting(collector::publishRawTick);
            SymbolEntity gbpJpy = SymbolEntity.builder()
                    .id(1L)
                    .symbol("GBP/JPY")
                    .name("British Pound / Japanese Yen")
                    .exchange("FX")
                    .assetClass(AssetClass.FOREX)
                    .sector("Forex")
                    .priceScale(3)
                    .active(true)
                    .build();
            biquote.processIncomingTick(
                    new BiquoteClient.BiquoteTick(
                            "GBP/JPY", "GBPJPY",
                            new BigDecimal("208.700"), new BigDecimal("208.720"), new BigDecimal("208.710"),
                            Instant.parse("2026-12-06T12:00:00Z"),
                            "open", false, 0L),
                    gbpJpy,
                    com.kestrel.common.events.TickType.TRADE
            );

            Map<String, RawTickEvent> received = new LinkedHashMap<>();
            long deadline = System.currentTimeMillis() + 10_000L;
            while (received.size() < 2 && System.currentTimeMillis() < deadline) {
                ConsumerRecords<String, String> batch = KafkaTestUtils.getRecords(consumer, java.time.Duration.ofMillis(1000));
                for (ConsumerRecord<String, String> rec : batch) {
                    received.put(rec.key(), objectMapper.readValue(rec.value(), RawTickEvent.class));
                }
            }

            assertThat(received).containsKeys("BTC/USD", "GBP/JPY");
            assertThat(received.get("BTC/USD").price()).isEqualByComparingTo("97250.50");
            assertThat(received.get("BTC/USD").provider()).isEqualTo("binance");
            assertThat(received.get("GBP/JPY").price()).isEqualByComparingTo("208.710");
            assertThat(received.get("GBP/JPY").provider()).isEqualTo("biquote");
        }
    }

    @Test
    void providerErrorRecordsCauseChainWithoutThrowing() {
        BinanceMarketDataProvider binance = new BinanceMarketDataProvider(properties, objectMapper, healthRegistry);
        var listener = binance.createListener(collector::publishRawTick);
        Throwable simulatedInitError = new ExceptionInInitializerError(new IllegalStateException("simulated clinit cause"));

        listener.onError(null, simulatedInitError);

        ProviderHealthSnapshot snap = healthRegistry.getSnapshot(MarketDataProviderHealthRegistry.PROVIDER_BINANCE);
        assertThat(snap.errorCategory()).isEqualTo("ExceptionInInitializerError");
        assertThat(snap.lastErrorSummary()).contains("IllegalStateException: simulated clinit cause");
    }

    @Test
    void collectorWarmsUpOnMainThreadAndPublishesFromSystemAndBootstrapClassLoaderThreads() throws Exception {
        assertThat(collector.warmUpKafkaProducer()).isTrue();

        Map<String, Object> consumerProps = new LinkedHashMap<>(
                KafkaTestUtils.consumerProps(embeddedKafka, "smoke-tccl-reader", true));
        consumerProps.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
        consumerProps.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);
        consumerProps.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);

        try (Consumer<String, String> consumer = new DefaultKafkaConsumerFactory<String, String>(consumerProps).createConsumer()) {
            embeddedKafka.consumeFromAnEmbeddedTopic(consumer, "market.ticks.raw");

            ClassLoader systemCl = ClassLoader.getSystemClassLoader();
            ClassLoader isolatedBootstrapCl = new ClassLoader(null) {};

            runOnWorkerThreadWithClassLoader(systemCl, "http-client-system-cl", () ->
                    collector.publishRawTick(new RawTickEvent(
                            "ETH/USD",
                            new BigDecimal("3510.25"),
                            new BigDecimal("3510.00"),
                            new BigDecimal("3510.50"),
                            new BigDecimal("2.5"),
                            Instant.parse("2026-12-06T12:15:00Z"),
                            "binance"
                    )));

            runOnWorkerThreadWithClassLoader(isolatedBootstrapCl, "http-client-bootstrap-cl", () ->
                    collector.publishRawTick(new RawTickEvent(
                            "SOL/USD",
                            new BigDecimal("242.80"),
                            new BigDecimal("242.75"),
                            new BigDecimal("242.85"),
                            new BigDecimal("5.0"),
                            Instant.parse("2026-12-06T12:15:01Z"),
                            "binance"
                    )));

            Map<String, RawTickEvent> received = new LinkedHashMap<>();
            long deadline = System.currentTimeMillis() + 10_000L;
            while ((!received.containsKey("ETH/USD") || !received.containsKey("SOL/USD"))
                    && System.currentTimeMillis() < deadline) {
                ConsumerRecords<String, String> batch = KafkaTestUtils.getRecords(consumer, java.time.Duration.ofMillis(1000));
                for (ConsumerRecord<String, String> rec : batch) {
                    received.put(rec.key(), objectMapper.readValue(rec.value(), RawTickEvent.class));
                }
            }

            assertThat(received).containsKeys("ETH/USD", "SOL/USD");
            assertThat(received.get("ETH/USD").price()).isEqualByComparingTo("3510.25");
            assertThat(received.get("SOL/USD").price()).isEqualByComparingTo("242.80");
        }
    }

    @Test
    void publishFailureMarksProviderHealthErrorInsteadOfHealthy() {
        MarketDataProvider mockProvider = mock(MarketDataProvider.class);
        when(mockProvider.name()).thenReturn("binance");
        MarketDataProviderHealthRegistry isolatedRegistry = new MarketDataProviderHealthRegistry();
        isolatedRegistry.recordSuccess("binance", 200);
        assertThat(isolatedRegistry.getSnapshot("binance").status()).isEqualTo(ProviderHealthState.HEALTHY);

        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> failingSyncTemplate = mock(KafkaTemplate.class);
        when(failingSyncTemplate.send(anyString(), anyString(), anyString()))
                .thenThrow(new ExceptionInInitializerError(new IllegalStateException("DefaultJwtRetriever missing")));

        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> syncProvider = mock(ObjectProvider.class);
        when(syncProvider.getIfAvailable()).thenReturn(failingSyncTemplate);
        @SuppressWarnings("unchecked")
        ObjectProvider<MarketDataProviderHealthRegistry> regProvider = mock(ObjectProvider.class);
        when(regProvider.getIfAvailable()).thenReturn(isolatedRegistry);

        MarketDataCollector syncCollector = new MarketDataCollector(
                mockProvider, backfillService, null, syncProvider, regProvider,
                objectMapper, properties, new SimpleMeterRegistry());

        syncCollector.publishRawTick(new RawTickEvent(
                "ETH/USD", new BigDecimal("3500.00"), new BigDecimal("3499.50"),
                new BigDecimal("3500.50"), BigDecimal.ONE, Instant.parse("2026-12-06T12:20:00Z"), "binance"));

        assertThat(isolatedRegistry.getSnapshot("binance").status()).isEqualTo(ProviderHealthState.ERROR);
        assertThat(syncCollector.getLastTickTimeByProvider()).doesNotContainKey("binance");

        // Also verify async Kafka send failure transitions HEALTHY -> ERROR
        isolatedRegistry.recordSuccess("biquote", 200);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> failingAsyncTemplate = mock(KafkaTemplate.class);
        CompletableFuture<SendResult<String, String>> failedFuture = new CompletableFuture<>();
        failedFuture.completeExceptionally(new RuntimeException("Broker unavailable"));
        when(failingAsyncTemplate.send(anyString(), anyString(), anyString())).thenReturn(failedFuture);
        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> asyncProvider = mock(ObjectProvider.class);
        when(asyncProvider.getIfAvailable()).thenReturn(failingAsyncTemplate);

        MarketDataCollector asyncCollector = new MarketDataCollector(
                mockProvider, backfillService, null, asyncProvider, regProvider,
                objectMapper, properties, new SimpleMeterRegistry());

        asyncCollector.publishRawTick(new RawTickEvent(
                "GBP/JPY", new BigDecimal("208.700"), new BigDecimal("208.690"),
                new BigDecimal("208.710"), BigDecimal.ONE, Instant.parse("2026-12-06T12:20:05Z"), "biquote"));

        assertThat(isolatedRegistry.getSnapshot("biquote").status()).isEqualTo(ProviderHealthState.ERROR);
        assertThat(asyncCollector.getLastTickTimeByProvider()).doesNotContainKey("biquote");
    }

    @Test
    void warmupFailurePreventsProvidersFromStartingAndMarksError() {
        KestrelProperties localProps = new KestrelProperties();
        localProps.getMarketdata().setBackfillOnStartup(false);
        localProps.getMarketdata().setCollectorEnabled(true);

        MarketDataProvider mockProvider = mock(MarketDataProvider.class);
        when(mockProvider.name()).thenReturn("live");
        MarketDataProviderHealthRegistry isolatedRegistry = new MarketDataProviderHealthRegistry();

        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> brokenTemplate = mock(KafkaTemplate.class);
        when(brokenTemplate.execute(any())).thenThrow(new RuntimeException("Kafka unreachable during warmup"));
        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> templateProvider = mock(ObjectProvider.class);
        when(templateProvider.getIfAvailable()).thenReturn(brokenTemplate);
        @SuppressWarnings("unchecked")
        ObjectProvider<MarketDataProviderHealthRegistry> regProvider = mock(ObjectProvider.class);
        when(regProvider.getIfAvailable()).thenReturn(isolatedRegistry);

        MarketDataCollector localCollector = new MarketDataCollector(
                mockProvider, backfillService, null, templateProvider, regProvider,
                objectMapper, localProps, new SimpleMeterRegistry());

        assertThatThrownBy(localCollector::start)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("warmup failed");

        verify(mockProvider, never()).start(any());
        assertThat(localCollector.isRunning()).isFalse();
        assertThat(isolatedRegistry.getSnapshot("live").status()).isEqualTo(ProviderHealthState.ERROR);
    }

    private static void runOnWorkerThreadWithClassLoader(ClassLoader tccl, String name, Runnable action) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<Throwable> uncaught = new AtomicReference<>();
        AtomicReference<ClassLoader> afterTccl = new AtomicReference<>();
        Thread worker = new Thread(() -> {
            try {
                action.run();
                afterTccl.set(Thread.currentThread().getContextClassLoader());
            } catch (Throwable t) {
                uncaught.set(t);
            } finally {
                done.countDown();
            }
        }, name);
        worker.setContextClassLoader(tccl);
        worker.start();
        assertThat(done.await(10, TimeUnit.SECONDS)).isTrue();
        assertThat(uncaught.get()).isNull();
        assertThat(afterTccl.get()).isSameAs(tccl);
    }
}
