package com.kestrel.marketdata.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.normalization.TickNormalizer;
import com.kestrel.marketdata.validation.TickValidationResult;
import com.kestrel.marketdata.validation.TickValidator;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.Acknowledgment;
import org.springframework.kafka.support.SendResult;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Batch-consumes {@code market.ticks.raw}, validates and normalizes ticks idempotently using an
 * in-memory symbol cache (eliminating per-tick DB queries), publishes normalized ticks to
 * {@code market.ticks.normalized} keyed by symbol, routes poison payloads to
 * {@code market.ticks.raw.dlt}, and commits offsets only after batch flush succeeds.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class TickNormalizationConsumer {

    private static final int MAX_DEDUP_KEYS = 20_000;
    private static final long SYMBOL_CACHE_TTL_MS = 30_000L;

    private final SymbolRepository symbolRepository;
    private final TickValidator tickValidator;
    private final TickNormalizer tickNormalizer;
    private final KafkaTemplate<String, String> kafkaTemplate;
    private final ObjectMapper objectMapper;
    private final KestrelProperties properties;
    private final Counter ingestedTicksCounter;
    private final Counter dltCounter;
    private final MeterRegistry meterRegistry;

    private volatile Map<String, SymbolEntity> cachedSymbols = Map.of();
    private volatile long symbolCacheExpiresAtMs = 0L;

    private final Set<String> recentDedupeKeys = Collections.newSetFromMap(
            Collections.synchronizedMap(new LinkedHashMap<>(MAX_DEDUP_KEYS + 1, 0.75f, false) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > MAX_DEDUP_KEYS;
                }
            }));

    public TickNormalizationConsumer(
            SymbolRepository symbolRepository,
            TickValidator tickValidator,
            TickNormalizer tickNormalizer,
            KafkaTemplate<String, String> kafkaTemplate,
            ObjectMapper objectMapper,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.symbolRepository = symbolRepository;
        this.tickValidator = tickValidator;
        this.tickNormalizer = tickNormalizer;
        this.kafkaTemplate = kafkaTemplate;
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.meterRegistry = meterRegistry;
        this.ingestedTicksCounter = meterRegistry.counter("kestrel.marketdata.ticks.ingested");
        this.dltCounter = Counter.builder("kestrel.marketdata.ticks.raw.dlt")
                .description("Malformed raw tick messages routed to market.ticks.raw.dlt")
                .register(meterRegistry);
    }

    @KafkaListener(
            id = "kestrel-tick-normalization",
            topics = "${kestrel.marketdata.kafka.topics.ticks-raw:market.ticks.raw}",
            groupId = "${kestrel.marketdata.kafka.consumer-groups.normalization:kestrel-md-normalization}",
            containerFactory = "kestrelBatchKafkaListenerContainerFactory",
            concurrency = "${kestrel.marketdata.kafka.concurrency.normalization:6}"
    )
    public void onRawTickBatch(List<ConsumerRecord<String, String>> records, Acknowledgment acknowledgment) {
        if (records == null || records.isEmpty()) {
            if (acknowledgment != null) {
                acknowledgment.acknowledge();
            }
            return;
        }

        String normalizedTopic = properties.getMarketdata().getKafka().getTopics().getTicksNormalized();
        String dltTopic = properties.getMarketdata().getKafka().getTopics().getTicksRawDlt();
        List<CompletableFuture<SendResult<String, String>>> pendingSends = new ArrayList<>(records.size());
        List<String> batchDedupeKeys = new ArrayList<>(records.size());

        for (ConsumerRecord<String, String> rec : records) {
            processSingleRecord(rec.key(), rec.value(), normalizedTopic, dltTopic, pendingSends, batchDedupeKeys);
        }

        awaitBatchPublish(pendingSends);
        recentDedupeKeys.addAll(batchDedupeKeys);
        if (acknowledgment != null) {
            acknowledgment.acknowledge();
        }
    }

    /** Convenience entry point for single-record unit tests. */
    public void onRawTick(String payload) {
        String normalizedTopic = properties.getMarketdata().getKafka().getTopics().getTicksNormalized();
        String dltTopic = properties.getMarketdata().getKafka().getTopics().getTicksRawDlt();
        List<CompletableFuture<SendResult<String, String>>> pendingSends = new ArrayList<>(1);
        List<String> batchDedupeKeys = new ArrayList<>(1);
        processSingleRecord(null, payload, normalizedTopic, dltTopic, pendingSends, batchDedupeKeys);
        awaitBatchPublish(pendingSends);
        recentDedupeKeys.addAll(batchDedupeKeys);
    }

    private void processSingleRecord(
            String key,
            String payload,
            String normalizedTopic,
            String dltTopic,
            List<CompletableFuture<SendResult<String, String>>> pendingSends,
            List<String> batchDedupeKeys) {
        RawTickEvent raw;
        try {
            raw = objectMapper.readValue(payload, RawTickEvent.class);
        } catch (Exception ex) {
            meterRegistry.counter("kestrel.marketdata.ticks.rejected", "reason", "malformed_json").increment();
            sendToDlt(dltTopic, key, payload, pendingSends);
            return;
        }

        if (raw == null || raw.symbol() == null || raw.timestamp() == null || raw.price() == null) {
            tickValidator.validate(raw);
            sendToDlt(dltTopic, key, payload, pendingSends);
            return;
        }

        String normalizedSymbol = raw.symbol().trim().toUpperCase(Locale.ROOT);
        String dedupKey = normalizedSymbol + "|" + raw.tickType() + "|"
                + raw.timestamp().toEpochMilli() + "|" + raw.price().toPlainString();
        if (recentDedupeKeys.contains(dedupKey) || batchDedupeKeys.contains(dedupKey)) {
            return; // Idempotent skip on Kafka redelivery
        }

        Optional<SymbolEntity> maybeSymbol = resolveActiveSymbol(normalizedSymbol);
        if (maybeSymbol.isEmpty() || !maybeSymbol.get().isActive()) {
            meterRegistry.counter("kestrel.marketdata.ticks.rejected", "reason", "unknown_symbol").increment();
            return;
        }

        TickValidationResult validation = tickValidator.validate(raw);
        if (!validation.valid()) {
            log.debug("Rejected tick for {} reason={}", normalizedSymbol, validation.rejectionReason());
            return;
        }

        NormalizedTickEvent normalized = tickNormalizer.normalize(raw, maybeSymbol.get());
        batchDedupeKeys.add(dedupKey);
        ingestedTicksCounter.increment();

        try {
            var future = kafkaTemplate.send(normalizedTopic, normalized.symbol(), objectMapper.writeValueAsString(normalized));
            if (future != null) {
                pendingSends.add(future);
            }
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to serialize/send normalized tick for " + normalized.symbol(), ex);
        }
    }

    private Optional<SymbolEntity> resolveActiveSymbol(String normalizedSymbol) {
        long now = System.currentTimeMillis();
        Map<String, SymbolEntity> cache = this.cachedSymbols;
        if (now >= this.symbolCacheExpiresAtMs || cache.isEmpty()) {
            refreshSymbolCache(now);
            cache = this.cachedSymbols;
        }
        SymbolEntity hit = cache.get(normalizedSymbol);
        if (hit != null) {
            return Optional.of(hit);
        }
        // Fallback single lookup only on cache miss (e.g. newly created symbol before TTL expiry)
        Optional<SymbolEntity> dbHit = symbolRepository.findBySymbol(normalizedSymbol);
        dbHit.filter(SymbolEntity::isActive).ifPresent(sym -> {
            Map<String, SymbolEntity> expanded = new LinkedHashMap<>(this.cachedSymbols);
            expanded.put(sym.getSymbol().trim().toUpperCase(Locale.ROOT), sym);
            this.cachedSymbols = Map.copyOf(expanded);
        });
        return dbHit;
    }

    private synchronized void refreshSymbolCache(long nowMs) {
        if (nowMs < this.symbolCacheExpiresAtMs && !this.cachedSymbols.isEmpty()) {
            return;
        }
        List<SymbolEntity> active = symbolRepository.findByActiveTrueOrderByIdAsc();
        if (active != null && !active.isEmpty()) {
            Map<String, SymbolEntity> next = new LinkedHashMap<>(active.size());
            for (SymbolEntity s : active) {
                if (s.getSymbol() != null) {
                    next.put(s.getSymbol().trim().toUpperCase(Locale.ROOT), s);
                }
            }
            this.cachedSymbols = Map.copyOf(next);
            this.symbolCacheExpiresAtMs = nowMs + SYMBOL_CACHE_TTL_MS;
        }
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
            log.warn("Failed to route poison message to {}: {}", dltTopic, ex.getClass().getSimpleName());
        }
    }

    private void awaitBatchPublish(List<CompletableFuture<SendResult<String, String>>> futures) {
        if (futures.isEmpty()) {
            return;
        }
        try {
            CompletableFuture.allOf(futures.toArray(new CompletableFuture[0])).get(10, TimeUnit.SECONDS);
        } catch (Exception ex) {
            throw new IllegalStateException("Kafka batch publish did not complete cleanly; deferring offset commit", ex);
        }
    }
}
