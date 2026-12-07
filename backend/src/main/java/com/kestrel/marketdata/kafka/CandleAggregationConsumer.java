package com.kestrel.marketdata.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.RealtimeMarketBroadcaster;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.CandleTimeBuckets;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.RedisCandleSeriesCache;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleId;
import com.kestrel.marketdata.domain.CandleReadRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.TopicPartition;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.ConsumerSeekAware;
import org.springframework.kafka.support.Acknowledgment;
import org.springframework.kafka.support.SendResult;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * Batch-consumes {@code market.ticks.normalized}, aggregates OHLC across all 9 UTC timeframes
 * in memory, coalesces updated candle buckets per batch into a single JDBC batch upsert to
 * TimescaleDB, updates Redis/Kafka, routes malformed records to {@code market.ticks.normalized.dlt},
 * and commits Kafka offsets strictly after the DB batch flush &amp; outbound sends succeed.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class CandleAggregationConsumer implements ConsumerSeekAware {

    private static final int MAX_DEDUP_KEYS = 20_000;

    private record BucketKey(long symbolId, Timeframe timeframe, long time) {
    }

    private record SeriesKey(String symbol, Timeframe timeframe) {
    }

    private final OhlcAggregator ohlcAggregator;
    private final CandleBatchWriter candleBatchWriter;
    private final RedisQuoteStore redisQuoteStore;
    private final KafkaTemplate<String, String> kafkaTemplate;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;
    private final Timer candleUpsertTimer;
    private final Counter dltCounter;
    private final RealtimeMarketBroadcaster realtimeBroadcaster;
    private final CandleReadRepository candleReadRepository;
    private final RedisCandleSeriesCache candleSeriesCache;
    private final Set<String> seededSeriesKeys = ConcurrentHashMap.newKeySet();
    private final Map<Integer, Set<Long>> symbolsByPartition = new ConcurrentHashMap<>();

    private final Set<String> recentDedupeKeys = Collections.newSetFromMap(
            Collections.synchronizedMap(new LinkedHashMap<>(MAX_DEDUP_KEYS + 1, 0.75f, false) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > MAX_DEDUP_KEYS;
                }
            }));

    @Autowired
    public CandleAggregationConsumer(
            OhlcAggregator ohlcAggregator,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            KafkaTemplate<String, String> kafkaTemplate,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            ObjectProvider<RealtimeMarketBroadcaster> realtimeBroadcasterProvider,
            ObjectProvider<CandleReadRepository> candleReadRepositoryProvider,
            ObjectProvider<RedisCandleSeriesCache> candleSeriesCacheProvider) {
        this(
                ohlcAggregator,
                candleBatchWriter,
                redisQuoteStore,
                kafkaTemplate,
                objectMapper,
                properties,
                meterRegistry,
                realtimeBroadcasterProvider != null ? realtimeBroadcasterProvider.getIfAvailable() : null,
                candleReadRepositoryProvider != null ? candleReadRepositoryProvider.getIfAvailable() : null,
                candleSeriesCacheProvider != null ? candleSeriesCacheProvider.getIfAvailable() : null
        );
    }

    public CandleAggregationConsumer(
            OhlcAggregator ohlcAggregator,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            KafkaTemplate<String, String> kafkaTemplate,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            ObjectProvider<RealtimeMarketBroadcaster> realtimeBroadcasterProvider,
            ObjectProvider<CandleReadRepository> candleReadRepositoryProvider) {
        this(
                ohlcAggregator,
                candleBatchWriter,
                redisQuoteStore,
                kafkaTemplate,
                objectMapper,
                properties,
                meterRegistry,
                realtimeBroadcasterProvider,
                candleReadRepositoryProvider,
                null
        );
    }

    public CandleAggregationConsumer(
            OhlcAggregator ohlcAggregator,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            KafkaTemplate<String, String> kafkaTemplate,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this(
                ohlcAggregator,
                candleBatchWriter,
                redisQuoteStore,
                kafkaTemplate,
                objectMapper,
                properties,
                meterRegistry,
                (RealtimeMarketBroadcaster) null,
                (CandleReadRepository) null,
                (RedisCandleSeriesCache) null
        );
    }

    CandleAggregationConsumer(
            OhlcAggregator ohlcAggregator,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            KafkaTemplate<String, String> kafkaTemplate,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            RealtimeMarketBroadcaster realtimeBroadcaster,
            CandleReadRepository candleReadRepository) {
        this(ohlcAggregator, candleBatchWriter, redisQuoteStore, kafkaTemplate, objectMapper,
                properties, meterRegistry, realtimeBroadcaster, candleReadRepository, null);
    }

    CandleAggregationConsumer(
            OhlcAggregator ohlcAggregator,
            CandleBatchWriter candleBatchWriter,
            RedisQuoteStore redisQuoteStore,
            KafkaTemplate<String, String> kafkaTemplate,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            RealtimeMarketBroadcaster realtimeBroadcaster,
            CandleReadRepository candleReadRepository,
            RedisCandleSeriesCache candleSeriesCache) {
        this.ohlcAggregator = ohlcAggregator;
        this.candleBatchWriter = candleBatchWriter;
        this.redisQuoteStore = redisQuoteStore;
        this.kafkaTemplate = kafkaTemplate;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.candleUpsertTimer = meterRegistry.timer("kestrel.marketdata.candle.upsert.duration");
        this.dltCounter = Counter.builder("kestrel.marketdata.candles.dlt")
                .description("Malformed normalized ticks routed to market.ticks.normalized.dlt")
                .register(meterRegistry);
        this.realtimeBroadcaster = realtimeBroadcaster;
        this.candleReadRepository = candleReadRepository;
        this.candleSeriesCache = candleSeriesCache;
    }

    @KafkaListener(
            id = "kestrel-candle-aggregation",
            topics = "${kestrel.marketdata.kafka.topics.ticks-normalized:market.ticks.normalized}",
            groupId = "${kestrel.marketdata.kafka.consumer-groups.aggregation:kestrel-md-aggregation}",
            containerFactory = "kestrelBatchKafkaListenerContainerFactory",
            concurrency = "${kestrel.marketdata.kafka.concurrency.aggregation:6}"
    )
    public void onNormalizedTickBatch(List<ConsumerRecord<String, String>> records, Acknowledgment acknowledgment) {
        if (records == null || records.isEmpty()) {
            if (acknowledgment != null) {
                acknowledgment.acknowledge();
            }
            return;
        }

        String dltTopic = properties.getMarketdata().getKafka().getTopics().getTicksNormalizedDlt();
        List<NormalizedTickEvent> parsedTicks = new ArrayList<>(records.size());
        List<CompletableFuture<SendResult<String, String>>> pendingDltSends = new ArrayList<>();

        for (ConsumerRecord<String, String> rec : records) {
            try {
                NormalizedTickEvent tick = objectMapper.readValue(rec.value(), NormalizedTickEvent.class);
                if (tick == null || tick.symbol() == null || tick.timestamp() == null || tick.price() == null) {
                    sendToDlt(dltTopic, rec.key(), rec.value(), pendingDltSends);
                } else {
                    symbolsByPartition.computeIfAbsent(rec.partition(), ignored -> ConcurrentHashMap.newKeySet())
                            .add(tick.symbolId());
                    parsedTicks.add(tick);
                }
            } catch (Exception ex) {
                log.debug("Routing malformed normalized tick to DLT: {}", ex.getClass().getSimpleName());
                sendToDlt(dltTopic, rec.key(), rec.value(), pendingDltSends);
            }
        }

        List<CompletableFuture<SendResult<String, String>>> pendingCandleSends = processNormalizedTickBatch(parsedTicks);
        awaitSends(pendingDltSends);
        awaitSends(pendingCandleSends);

        // Commit offsets ONLY after DB batch flush & Kafka/DLT publishes succeed cleanly
        if (acknowledgment != null) {
            acknowledgment.acknowledge();
        }
    }

    /** Convenience entry point for single-record callers/tests. */
    public void onNormalizedTick(String payload) {
        NormalizedTickEvent tick;
        try {
            tick = objectMapper.readValue(payload, NormalizedTickEvent.class);
        } catch (Exception ex) {
            log.debug("Dropped malformed normalized tick payload: {}", ex.getClass().getSimpleName());
            return;
        }
        processNormalizedTick(tick);
    }

    /** Single-tick convenience entry point preserving existing test compatibility. */
    public void processNormalizedTick(NormalizedTickEvent tick) {
        if (tick == null) {
            return;
        }
        processNormalizedTickBatch(List.of(tick));
    }

    @Override
    public void onPartitionsRevoked(Collection<TopicPartition> partitions) {
        if (partitions == null || partitions.isEmpty()) {
            return;
        }
        for (TopicPartition tp : partitions) {
            Set<Long> revokedSymbols = symbolsByPartition.remove(tp.partition());
            if (revokedSymbols == null || revokedSymbols.isEmpty()) {
                continue;
            }
            for (Long symbolId : revokedSymbols) {
                if (symbolId != null) {
                    ohlcAggregator.evictSymbol(symbolId);
                    String prefix = symbolId + "|";
                    seededSeriesKeys.removeIf(k -> k.startsWith(prefix));
                }
            }
        }
    }

    /**
     * Aggregates a batch of normalized ticks sequentially (preserving per-symbol ordering),
     * coalesces all modified candle buckets into a single TimescaleDB batch upsert, and
     * dispatches closed bars + latest forming bars &amp; quotes to Kafka/Redis/WS.
     */
    public List<CompletableFuture<SendResult<String, String>>> processNormalizedTickBatch(List<NormalizedTickEvent> ticks) {
        if (ticks == null || ticks.isEmpty()) {
            return List.of();
        }

        Set<Long> batchSymbolIds = new LinkedHashSet<>();
        for (NormalizedTickEvent tick : ticks) {
            if (tick != null) {
                batchSymbolIds.add(tick.symbolId());
            }
        }
        Map<OhlcAggregator.SeriesKey, OhlcAggregator.FormingCandleSnapshot> preBatchSnapshot =
                ohlcAggregator.snapshotOpenCandles(batchSymbolIds);

        Map<BucketKey, CandleUpdateEvent> coalescedBuckets = new LinkedHashMap<>();
        List<CandleUpdateEvent> closedEventsInOrder = new ArrayList<>();
        Map<SeriesKey, CandleUpdateEvent> latestFormingBySeries = new LinkedHashMap<>();
        Map<String, NormalizedTickEvent> latestTickBySymbol = new LinkedHashMap<>();
        Set<String> batchDedupeKeys = new LinkedHashSet<>();

        try {
            for (NormalizedTickEvent tick : ticks) {
                if (tick == null || tick.symbol() == null || tick.timestamp() == null || tick.price() == null) {
                    continue;
                }
                String dedupKey = tick.symbolId() + "|" + tick.tickType() + "|"
                        + tick.timestamp().toEpochMilli() + "|" + tick.price().toPlainString();
                if (recentDedupeKeys.contains(dedupKey) || !batchDedupeKeys.add(dedupKey)) {
                    continue; // Idempotent skip on Kafka redelivery
                }

                latestTickBySymbol.put(tick.symbol(), tick);

                if (tick.affectsCandles()) {
                    seedOpenBucketsFromDbIfNeeded(tick);
                    List<CandleUpdateEvent> updates = ohlcAggregator.aggregate(tick);
                    for (CandleUpdateEvent event : updates) {
                        BucketKey bucketKey = new BucketKey(event.symbolId(), event.timeframe(), event.time());
                        // Prefer keeping closed=true if a bucket rolled within this batch, alongside latest OHLCV
                        coalescedBuckets.put(bucketKey, event);
                        if (event.closed()) {
                            closedEventsInOrder.add(event);
                        } else {
                            latestFormingBySeries.put(new SeriesKey(event.symbol(), event.timeframe()), event);
                        }
                    }
                }
            }

            // 1. Flush ALL coalesced OHLCV buckets in ONE synchronous JDBC batch to TimescaleDB
            if (!coalescedBuckets.isEmpty()) {
                persistCandleEvents(new ArrayList<>(coalescedBuckets.values()));
            }
            // Mark ticks as processed ONLY after DB batch flush succeeds so transient DB failures retry cleanly
            recentDedupeKeys.addAll(batchDedupeKeys);
        } catch (RuntimeException ex) {
            ohlcAggregator.restoreOpenCandles(batchSymbolIds, preBatchSnapshot);
            throw ex;
        }

        boolean redisPubSubActive = realtimeBroadcaster == null || realtimeBroadcaster.isRedisPubSubActive();
        String candlesTopic = properties.getMarketdata().getKafka().getTopics().getCandles();
        List<CompletableFuture<SendResult<String, String>>> pendingCandleSends = new ArrayList<>();

        // 2. Publish closed candles in strict chronological order (plus cache update on candle close)
        for (CandleUpdateEvent closedEvent : closedEventsInOrder) {
            if (candleSeriesCache != null) {
                candleSeriesCache.onCandleClosed(closedEvent);
            }
            publishCandleOut(closedEvent, candlesTopic, redisPubSubActive, pendingCandleSends);
        }

        // 3. Publish only the latest forming candle per (symbol, timeframe) from the batch
        for (CandleUpdateEvent formingEvent : latestFormingBySeries.values()) {
            publishCandleOut(formingEvent, candlesTopic, redisPubSubActive, pendingCandleSends);
        }

        // 4. Coalesced best-effort Redis quote update & live WS tick fan-out (latest tick per symbol)
        for (NormalizedTickEvent tick : latestTickBySymbol.values()) {
            boolean tickPublishedViaRedis = false;
            try {
                tickPublishedViaRedis = redisQuoteStore.saveQuoteAndPublishTick(tick);
            } catch (Exception ex) {
                log.debug("Best-effort Redis quote update failed for {}: {}",
                        tick.symbol(), ex.getClass().getSimpleName());
            }
            if ((!tickPublishedViaRedis || !redisPubSubActive) && realtimeBroadcaster != null) {
                String tickJson = redisQuoteStore.serializeTick(tick);
                if (tickJson != null) {
                    realtimeBroadcaster.broadcastTick(tick.symbol(), tickJson);
                }
            }
        }

        return pendingCandleSends;
    }

    private void publishCandleOut(
            CandleUpdateEvent event,
            String candlesTopic,
            boolean redisPubSubActive,
            List<CompletableFuture<SendResult<String, String>>> pendingCandleSends) {
        try {
            var future = kafkaTemplate.send(candlesTopic, event.symbol(), objectMapper.writeValueAsString(event));
            if (future != null) {
                pendingCandleSends.add(future);
            }
        } catch (Exception ex) {
            log.warn("Failed to publish candle update to Kafka for {} {}: {}",
                    event.symbol(), event.timeframe().getCode(), ex.getClass().getSimpleName());
        }

        boolean publishedViaRedis = false;
        try {
            publishedViaRedis = redisQuoteStore.publishCandle(event);
        } catch (Exception ex) {
            log.debug("Best-effort Redis candle publish failed for {}: {}",
                    event.symbol(), ex.getClass().getSimpleName());
        }
        if ((!publishedViaRedis || !redisPubSubActive) && realtimeBroadcaster != null) {
            String candleJson = redisQuoteStore.serializeCandle(event);
            if (candleJson != null) {
                realtimeBroadcaster.broadcastCandle(
                        event.symbol(), event.timeframe(), candleJson, event.closed());
            }
        }
    }

    private void seedOpenBucketsFromDbIfNeeded(NormalizedTickEvent tick) {
        if (candleReadRepository == null) {
            return;
        }
        for (Timeframe timeframe : Timeframe.values()) {
            if (ohlcAggregator.hasOpenCandle(tick.symbolId(), timeframe)) {
                continue;
            }
            Instant bucket = CandleTimeBuckets.bucketStart(timeframe, tick.timestamp());
            String seedKey = tick.symbolId() + "|" + timeframe.getCode() + "|" + bucket.getEpochSecond();
            if (seededSeriesKeys.contains(seedKey)) {
                continue;
            }
            try {
                Optional<CandleEntity> existing = candleReadRepository.findById(
                        new CandleId(tick.symbolId(), timeframe, bucket));
                seededSeriesKeys.add(seedKey);
                existing.ifPresent(c -> ohlcAggregator.seedFormingCandle(
                        tick.symbolId(),
                        tick.symbol(),
                        timeframe,
                        c.getId().getOpenTime(),
                        c.getOpen(),
                        c.getHigh(),
                        c.getLow(),
                        c.getClose(),
                        c.getVolume()
                ));
            } catch (Exception ex) {
                log.debug("Skipped DB seed lookup for {} {}: {}",
                        tick.symbol(), timeframe.getCode(), ex.getClass().getSimpleName());
            }
        }
    }

    @PreDestroy
    public void flushFormingCandlesOnShutdown() {
        List<CandleUpdateEvent> forming = ohlcAggregator.flushAll();
        if (!forming.isEmpty()) {
            log.info("Graceful shutdown: flushing {} open forming candles to TimescaleDB", forming.size());
            persistCandleEvents(forming);
        }
    }

    private void persistCandleEvents(List<CandleUpdateEvent> events) {
        List<CandleBatchWriter.CandleRow> rows = events.stream()
                .map(e -> new CandleBatchWriter.CandleRow(
                        e.symbolId(),
                        e.timeframe(),
                        Instant.ofEpochSecond(e.time()),
                        e.open(),
                        e.high(),
                        e.low(),
                        e.close(),
                        e.volume()))
                .toList();
        candleUpsertTimer.record(() -> candleBatchWriter.upsertBatch(rows));
    }

    private void sendToDlt(
            String dltTopic,
            String key,
            String rawPayload,
            List<CompletableFuture<SendResult<String, String>>> pendingSends) {
        dltCounter.increment();
        try {
            var future = kafkaTemplate.send(dltTopic, key != null ? key : "malformed", rawPayload == null ? "" : rawPayload);
            if (future != null) {
                pendingSends.add(future);
            }
        } catch (Exception ex) {
            log.warn("Failed to publish malformed tick to DLT {}: {}", dltTopic, ex.getClass().getSimpleName());
        }
    }

    private void awaitSends(List<CompletableFuture<SendResult<String, String>>> futures) {
        if (futures == null || futures.isEmpty()) {
            return;
        }
        try {
            CompletableFuture.allOf(futures.toArray(new CompletableFuture[0])).get(10, TimeUnit.SECONDS);
        } catch (Exception ex) {
            throw new IllegalStateException("Kafka publish incomplete; deferring offset commit", ex);
        }
    }
}
