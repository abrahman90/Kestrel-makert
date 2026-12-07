package com.kestrel.marketdata.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.kestrel.alert.engine.AlertEvaluationService;
import com.kestrel.alert.engine.AlertTickKafkaConsumer;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleId;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.normalization.TickNormalizer;
import com.kestrel.marketdata.validation.TickValidationResult;
import com.kestrel.marketdata.validation.TickValidator;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.ConsumerRecords;
import org.apache.kafka.common.TopicPartition;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.kafka.config.ConcurrentKafkaListenerContainerFactory;
import org.springframework.kafka.core.ConsumerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.kafka.support.Acknowledgment;
import org.springframework.kafka.support.SendResult;
import org.springframework.messaging.converter.MessageConversionException;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KafkaBatchConsumerPipelineTest {

    private ObjectMapper objectMapper;
    private KestrelProperties properties;
    private SimpleMeterRegistry meterRegistry;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper().registerModule(new JavaTimeModule());
        properties = new KestrelProperties();
        meterRegistry = new SimpleMeterRegistry();
    }

    @Test
    void aggregationConsumer_coalescesBatchTicksIntoSingleDbWriteAndAcksAfterFlush() throws Exception {
        OhlcAggregator aggregator = new OhlcAggregator(meterRegistry);
        CandleBatchWriter batchWriter = mock(CandleBatchWriter.class);
        RedisQuoteStore redisQuoteStore = mock(RedisQuoteStore.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), anyString(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));

        CandleAggregationConsumer consumer = new CandleAggregationConsumer(
                aggregator, batchWriter, redisQuoteStore, kafkaTemplate, objectMapper, properties, meterRegistry);

        List<ConsumerRecord<String, String>> records = new ArrayList<>();
        Instant base = Instant.parse("2026-12-06T10:00:05Z");
        for (int i = 0; i < 50; i++) {
            NormalizedTickEvent tick = new NormalizedTickEvent(
                    1L,
                    "GBP/JPY",
                    BigDecimal.valueOf(208.100 + i * 0.002),
                    BigDecimal.valueOf(208.095 + i * 0.002),
                    BigDecimal.valueOf(208.105 + i * 0.002),
                    BigDecimal.ONE,
                    base.plusSeconds(i),
                    3,
                    "twelvedata");
            records.add(new ConsumerRecord<>("market.ticks.normalized", 0, i, "GBP/JPY",
                    objectMapper.writeValueAsString(tick)));
        }
        for (int i = 0; i < 10; i++) {
            NormalizedTickEvent tick = new NormalizedTickEvent(
                    2L,
                    "BTC/USDT",
                    BigDecimal.valueOf(97000.0 + i),
                    BigDecimal.valueOf(96999.0 + i),
                    BigDecimal.valueOf(97001.0 + i),
                    BigDecimal.ONE,
                    base.plusSeconds(i),
                    2,
                    "binance");
            records.add(new ConsumerRecord<>("market.ticks.normalized", 1, i, "BTC/USDT",
                    objectMapper.writeValueAsString(tick)));
        }

        Acknowledgment ack = mock(Acknowledgment.class);
        consumer.onNormalizedTickBatch(records, ack);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<CandleBatchWriter.CandleRow>> batchCaptor = ArgumentCaptor.forClass(List.class);
        verify(batchWriter, times(1)).upsertBatch(batchCaptor.capture());
        List<CandleBatchWriter.CandleRow> saved = batchCaptor.getValue();
        // 2 symbols * 9 timeframes = 18 coalesced candle rows instead of 60 * 9 = 540 rows
        assertThat(saved).hasSize(2 * Timeframe.values().length);
        verify(ack, times(1)).acknowledge();
    }

    @Test
    void aggregationConsumer_doesNotAcknowledgeWhenDbFlushFails() throws Exception {
        OhlcAggregator aggregator = new OhlcAggregator(meterRegistry);
        CandleBatchWriter batchWriter = mock(CandleBatchWriter.class);
        doThrow(new RuntimeException("DB pool exhausted")).when(batchWriter).upsertBatch(anyList());
        RedisQuoteStore redisQuoteStore = mock(RedisQuoteStore.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);

        CandleAggregationConsumer consumer = new CandleAggregationConsumer(
                aggregator, batchWriter, redisQuoteStore, kafkaTemplate, objectMapper, properties, meterRegistry);

        NormalizedTickEvent tick = new NormalizedTickEvent(
                1L, "GBP/JPY", new BigDecimal("208.500"), new BigDecimal("208.490"),
                new BigDecimal("208.510"), BigDecimal.ONE, Instant.parse("2026-12-06T10:00:10Z"), 3);
        List<ConsumerRecord<String, String>> records = List.of(
                new ConsumerRecord<>("market.ticks.normalized", 0, 0L, "GBP/JPY", objectMapper.writeValueAsString(tick))
        );

        Acknowledgment ack = mock(Acknowledgment.class);
        assertThatThrownBy(() -> consumer.onNormalizedTickBatch(records, ack))
                .isInstanceOf(RuntimeException.class);
        verify(ack, never()).acknowledge();
    }

    @Test
    void aggregationConsumer_routesMalformedJsonToDltWithoutBlockingValidTicks() throws Exception {
        OhlcAggregator aggregator = new OhlcAggregator(meterRegistry);
        CandleBatchWriter batchWriter = mock(CandleBatchWriter.class);
        RedisQuoteStore redisQuoteStore = mock(RedisQuoteStore.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), any(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));

        CandleAggregationConsumer consumer = new CandleAggregationConsumer(
                aggregator, batchWriter, redisQuoteStore, kafkaTemplate, objectMapper, properties, meterRegistry);

        NormalizedTickEvent validTick = new NormalizedTickEvent(
                1L, "GBP/JPY", new BigDecimal("208.700"), new BigDecimal("208.690"),
                new BigDecimal("208.710"), BigDecimal.ONE, Instant.parse("2026-12-06T10:01:10Z"), 3);
        List<ConsumerRecord<String, String>> records = List.of(
                new ConsumerRecord<>("market.ticks.normalized", 0, 0L, "GBP/JPY", "{not-valid-json"),
                new ConsumerRecord<>("market.ticks.normalized", 0, 1L, "GBP/JPY", objectMapper.writeValueAsString(validTick))
        );

        Acknowledgment ack = mock(Acknowledgment.class);
        consumer.onNormalizedTickBatch(records, ack);

        verify(kafkaTemplate).send(eq("market.ticks.normalized.dlt"), eq("GBP/JPY"), eq("{not-valid-json"));
        verify(batchWriter, times(1)).upsertBatch(anyList());
        verify(ack, times(1)).acknowledge();
    }

    @Test
    void normalizationConsumer_cachesActiveSymbolsKeysBySymbolAndRoutesPoisonToDlt() throws Exception {
        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        SymbolEntity gbpJpy = SymbolEntity.builder()
                .id(7L)
                .symbol("GBP/JPY")
                .name("British Pound / Japanese Yen")
                .exchange("FX")
                .assetClass(AssetClass.FOREX)
                .sector("Forex")
                .priceScale(3)
                .active(true)
                .build();
        when(symbolRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(gbpJpy));

        TickValidator validator = mock(TickValidator.class);
        when(validator.validate(any())).thenReturn(TickValidationResult.ok());
        TickNormalizer normalizer = new TickNormalizer();

        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), any(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));

        TickNormalizationConsumer consumer = new TickNormalizationConsumer(
                symbolRepo, validator, normalizer, kafkaTemplate, objectMapper, properties, meterRegistry);

        List<ConsumerRecord<String, String>> records = new ArrayList<>();
        records.add(new ConsumerRecord<>("market.ticks.raw", 0, 0L, "GBP/JPY", "corrupt-payload"));
        Instant base = Instant.parse("2026-12-06T10:02:00Z");
        for (int i = 0; i < 20; i++) {
            RawTickEvent raw = new RawTickEvent(
                    "GBP/JPY",
                    BigDecimal.valueOf(208.300 + i * 0.001),
                    BigDecimal.valueOf(208.295 + i * 0.001),
                    BigDecimal.valueOf(208.305 + i * 0.001),
                    BigDecimal.ONE,
                    base.plusSeconds(i),
                    "twelvedata");
            records.add(new ConsumerRecord<>("market.ticks.raw", 0, i + 1L, "GBP/JPY",
                    objectMapper.writeValueAsString(raw)));
        }

        Acknowledgment ack = mock(Acknowledgment.class);
        consumer.onRawTickBatch(records, ack);

        verify(symbolRepo, times(1)).findByActiveTrueOrderByIdAsc();
        verify(kafkaTemplate).send(eq("market.ticks.raw.dlt"), eq("GBP/JPY"), eq("corrupt-payload"));
        verify(kafkaTemplate, times(20)).send(eq("market.ticks.normalized"), eq("GBP/JPY"), anyString());
        verify(ack, times(1)).acknowledge();
    }

    @Test
    void normalizationConsumer_doesNotAcknowledgeIfDownstreamSendFails() throws Exception {
        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        SymbolEntity sym = SymbolEntity.builder()
                .id(7L)
                .symbol("GBP/JPY")
                .name("GBP/JPY")
                .exchange("FX")
                .assetClass(AssetClass.FOREX)
                .sector("Forex")
                .priceScale(3)
                .active(true)
                .build();
        when(symbolRepo.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(sym));

        TickValidator validator = mock(TickValidator.class);
        when(validator.validate(any())).thenReturn(TickValidationResult.ok());

        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        CompletableFuture<SendResult<String, String>> failed = new CompletableFuture<>();
        failed.completeExceptionally(new RuntimeException("Broker disconnected"));
        when(kafkaTemplate.send(anyString(), any(), anyString())).thenReturn(failed);

        TickNormalizationConsumer consumer = new TickNormalizationConsumer(
                symbolRepo, validator, new TickNormalizer(), kafkaTemplate, objectMapper, properties, meterRegistry);

        RawTickEvent raw = new RawTickEvent(
                "GBP/JPY", new BigDecimal("208.400"), new BigDecimal("208.395"),
                new BigDecimal("208.405"), BigDecimal.ONE, Instant.parse("2026-12-06T10:03:00Z"), "twelvedata");
        List<ConsumerRecord<String, String>> records = List.of(
                new ConsumerRecord<>("market.ticks.raw", 0, 0L, "GBP/JPY", objectMapper.writeValueAsString(raw))
        );

        Acknowledgment ack = mock(Acknowledgment.class);
        assertThatThrownBy(() -> consumer.onRawTickBatch(records, ack))
                .isInstanceOf(IllegalStateException.class);
        verify(ack, never()).acknowledge();
    }

    @Test
    void alertTickConsumer_routesMalformedRecordToDltAndEvaluatesValidRecord() throws Exception {
        AlertEvaluationService alertEval = mock(AlertEvaluationService.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), any(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));

        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> templateProvider = mock(ObjectProvider.class);
        when(templateProvider.getIfAvailable()).thenReturn(kafkaTemplate);

        AlertTickKafkaConsumer consumer = new AlertTickKafkaConsumer(
                alertEval, objectMapper, meterRegistry, properties, templateProvider);

        NormalizedTickEvent validTick = new NormalizedTickEvent(
                1L, "GBP/JPY", new BigDecimal("208.900"), new BigDecimal("208.890"),
                new BigDecimal("208.910"), BigDecimal.ONE, Instant.parse("2026-12-06T10:04:00Z"), 3);

        Acknowledgment ack = mock(Acknowledgment.class);
        consumer.onNormalizedTickBatch(List.of(
                new ConsumerRecord<>("market.ticks.normalized", 2, 0L, "GBP/JPY", "bad-json"),
                new ConsumerRecord<>("market.ticks.normalized", 2, 1L, "GBP/JPY", objectMapper.writeValueAsString(validTick))
        ), ack);

        verify(kafkaTemplate).send(eq("market.ticks.normalized.dlt"), eq("GBP/JPY"), eq("bad-json"));
        verify(alertEval, times(1)).evaluateTick(any(NormalizedTickEvent.class));
        verify(ack, times(1)).acknowledge();
    }

    @Test
    void lagMetrics_sumsPerPartitionLagAndDetectsHotPartitionSkew() {
        TopicPartition p0 = new TopicPartition("market.ticks.raw", 0);
        TopicPartition p1 = new TopicPartition("market.ticks.raw", 1);
        TopicPartition p2 = new TopicPartition("market.ticks.raw", 2);

        KafkaConsumerLagMetrics.GroupLag summary = KafkaConsumerLagMetrics.computeGroupLagFromOffsets(
                "kestrel-md-normalization",
                "STABLE",
                Map.of(p0, 100L, p1, 50L, p2, 1000L),
                Map.of(p0, 200L, p1, 100L, p2, 1250L)
        );

        assertThat(summary.totalLag()).isEqualTo(400L);
        assertThat(summary.maxPartitionLag()).isEqualTo(250L);
        assertThat(summary.hotPartition()).isEqualTo(2);
        assertThat(summary.hotPartitionSharePct()).isEqualTo(62.5);
        assertThat(summary.partitions()).hasSize(3);
    }

    @Test
    void aggregationConsumer_transientDbFailureRollsBackOpenCandleAndRetriesWithoutDoubleCountingVolume() throws Exception {
        OhlcAggregator aggregator = new OhlcAggregator(meterRegistry);
        CandleBatchWriter batchWriter = mock(CandleBatchWriter.class);
        doThrow(new DataAccessResourceFailureException("TimescaleDB down"))
                .doNothing()
                .when(batchWriter).upsertBatch(anyList());
        RedisQuoteStore redisQuoteStore = mock(RedisQuoteStore.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), anyString(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));

        CandleAggregationConsumer consumer = new CandleAggregationConsumer(
                aggregator, batchWriter, redisQuoteStore, kafkaTemplate, objectMapper, properties, meterRegistry);

        Instant t0 = Instant.parse("2026-12-06T10:05:10Z");
        NormalizedTickEvent tick1 = new NormalizedTickEvent(
                10L, "EUR/USD", new BigDecimal("1.0800"), new BigDecimal("1.0799"),
                new BigDecimal("1.0801"), new BigDecimal("25"), t0, 4, "twelvedata");
        NormalizedTickEvent tick2 = new NormalizedTickEvent(
                10L, "EUR/USD", new BigDecimal("1.0820"), new BigDecimal("1.0819"),
                new BigDecimal("1.0821"), new BigDecimal("15"), t0.plusSeconds(5), 4, "twelvedata");

        List<ConsumerRecord<String, String>> records = List.of(
                new ConsumerRecord<>("market.ticks.normalized", 0, 0L, "EUR/USD", objectMapper.writeValueAsString(tick1)),
                new ConsumerRecord<>("market.ticks.normalized", 0, 1L, "EUR/USD", objectMapper.writeValueAsString(tick2))
        );

        Acknowledgment ack1 = mock(Acknowledgment.class);
        assertThatThrownBy(() -> consumer.onNormalizedTickBatch(records, ack1))
                .isInstanceOf(DataAccessResourceFailureException.class);
        verify(ack1, never()).acknowledge();

        // Retry with exact same batch after DB recovers: must NOT skip or double-count volume (expected 25 + 15 = 40)
        Acknowledgment ack2 = mock(Acknowledgment.class);
        consumer.onNormalizedTickBatch(records, ack2);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<CandleBatchWriter.CandleRow>> batchCaptor = ArgumentCaptor.forClass(List.class);
        verify(batchWriter, times(2)).upsertBatch(batchCaptor.capture());
        List<CandleBatchWriter.CandleRow> retriedRows = batchCaptor.getValue();
        CandleBatchWriter.CandleRow m1 = retriedRows.stream()
                .filter(r -> r.timeframe() == Timeframe.M1)
                .findFirst()
                .orElseThrow();
        assertThat(m1.open()).isEqualByComparingTo("1.0800");
        assertThat(m1.close()).isEqualByComparingTo("1.0820");
        assertThat(m1.volume()).isEqualByComparingTo("40");
        verify(ack2, times(1)).acknowledge();
    }

    @Test
    void aggregationConsumer_rebalanceEvictsRevokedPartitionStateAndReseedsFromDb() throws Exception {
        OhlcAggregator aggregator = new OhlcAggregator(meterRegistry);
        CandleBatchWriter batchWriter = mock(CandleBatchWriter.class);
        RedisQuoteStore redisQuoteStore = mock(RedisQuoteStore.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(anyString(), anyString(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));

        CandleReadRepository readRepo = mock(CandleReadRepository.class);
        Instant bucket = Instant.parse("2026-12-06T10:10:00Z");
        when(readRepo.findById(any(CandleId.class))).thenAnswer(inv -> {
            CandleId id = inv.getArgument(0);
            if (id.getSymbolId().equals(1L) && id.getTimeframe() == Timeframe.M1 && id.getOpenTime().equals(bucket)) {
                return Optional.of(CandleEntity.builder()
                        .id(id)
                        .open(new BigDecimal("208.100"))
                        .high(new BigDecimal("208.500"))
                        .low(new BigDecimal("208.050"))
                        .close(new BigDecimal("208.400"))
                        .volume(new BigDecimal("100"))
                        .build());
            }
            return Optional.empty();
        });

        @SuppressWarnings("unchecked")
        ObjectProvider<CandleReadRepository> readRepoProvider = mock(ObjectProvider.class);
        when(readRepoProvider.getIfAvailable()).thenReturn(readRepo);

        CandleAggregationConsumer consumer = new CandleAggregationConsumer(
                aggregator, batchWriter, redisQuoteStore, kafkaTemplate, objectMapper, properties, meterRegistry,
                null, readRepoProvider);

        NormalizedTickEvent tick1 = new NormalizedTickEvent(
                1L, "GBP/JPY", new BigDecimal("208.450"), new BigDecimal("208.445"),
                new BigDecimal("208.455"), new BigDecimal("10"), bucket.plusSeconds(15), 3);
        consumer.onNormalizedTickBatch(List.of(
                new ConsumerRecord<>("market.ticks.normalized", 0, 10L, "GBP/JPY", objectMapper.writeValueAsString(tick1))
        ), mock(Acknowledgment.class));
        assertThat(aggregator.hasOpenCandle(1L, Timeframe.M1)).isTrue();

        // Partition 0 revoked during rebalance -> open candle state evicted cleanly
        consumer.onPartitionsRevoked(List.of(new TopicPartition("market.ticks.normalized", 0)));
        assertThat(aggregator.hasOpenCandle(1L, Timeframe.M1)).isFalse();

        // Next tick after partition reassigned back -> re-seeds from TimescaleDB row (open=208.100, vol=100 + 20 = 120)
        NormalizedTickEvent tick2 = new NormalizedTickEvent(
                1L, "GBP/JPY", new BigDecimal("208.600"), new BigDecimal("208.595"),
                new BigDecimal("208.605"), new BigDecimal("20"), bucket.plusSeconds(30), 3);
        consumer.onNormalizedTickBatch(List.of(
                new ConsumerRecord<>("market.ticks.normalized", 0, 11L, "GBP/JPY", objectMapper.writeValueAsString(tick2))
        ), mock(Acknowledgment.class));

        var seeded = aggregator.getFormingCandle("GBP/JPY", Timeframe.M1).orElseThrow();
        assertThat(seeded.open()).isEqualByComparingTo("208.100");
        assertThat(seeded.high()).isEqualByComparingTo("208.600");
        assertThat(seeded.volume()).isEqualByComparingTo("120");
    }

    @Test
    void batchListenerFactory_retriesTransientFailuresWithoutDltAndRoutesMalformedToDlt() {
        MarketDataKafkaConfig config = new MarketDataKafkaConfig(properties);
        @SuppressWarnings("unchecked")
        ConsumerFactory<String, String> cf = mock(ConsumerFactory.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<KafkaTemplate<String, String>> tp = mock(ObjectProvider.class);
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, String> template = mock(KafkaTemplate.class);
        when(template.send(any(org.apache.kafka.clients.producer.ProducerRecord.class)))
                .thenReturn(CompletableFuture.completedFuture(mock(SendResult.class)));
        when(tp.getIfAvailable()).thenReturn(template);

        ConcurrentKafkaListenerContainerFactory<String, String> factory =
                config.kestrelBatchKafkaListenerContainerFactory(cf, tp);

        CommonErrorHandler handler = factory.createContainer("market.ticks.raw").getCommonErrorHandler();
        assertThat(handler).isInstanceOf(DefaultErrorHandler.class);

        TopicPartition part = new TopicPartition("market.ticks.raw", 0);
        ConsumerRecord<String, String> rec = new ConsumerRecord<>("market.ticks.raw", 0, 5L, "GBP/JPY", "{\"bad\":1}");
        ConsumerRecords<?, ?> records = new ConsumerRecords<>(Map.of(part, List.of(rec)));
        Consumer<?, ?> consumer = mock(Consumer.class);
        MessageListenerContainer container = mock(MessageListenerContainer.class);

        // Transient DB failure must NEVER be sent to DLT even after > 2 attempts (retries & re-seeks instead)
        for (int attempt = 0; attempt < 3; attempt++) {
            assertThatThrownBy(() -> handler.handleBatch(
                    new DataAccessResourceFailureException("DB down"),
                    records,
                    consumer,
                    container,
                    () -> {}))
                    .isInstanceOf(RuntimeException.class);
        }
        verify(template, never()).send(any(org.apache.kafka.clients.producer.ProducerRecord.class));

        // Non-retryable malformed conversion exception routes to DLT without retrying
        handler.handleBatch(new MessageConversionException("malformed"), records, consumer, container, () -> {});
        verify(template, times(1)).send(any(org.apache.kafka.clients.producer.ProducerRecord.class));
    }
}
