package com.kestrel.marketdata.kafka;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.marketdata.aggregation.OhlcAggregator;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.kafka.core.KafkaTemplate;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CandleAggregationConsumerRedisDownTest {

    @Test
    @SuppressWarnings("unchecked")
    void aggregationConsumerWritesCandlesToTimescaleDbEvenWhenRedisIsDown() {
        KestrelProperties props = new KestrelProperties();
        props.getRedis().setCircuitBreakerFailureThreshold(2);
        props.getRedis().setCircuitBreakerOpenSeconds(30L);

        RedisResilienceGuard guard = new RedisResilienceGuard(
                props, Clock.fixed(Instant.parse("2026-12-03T12:00:00Z"), ZoneOffset.UTC));

        // Simulate a completely down Redis throwing RedisConnectionFailureException on every write/pubsub call
        StringRedisTemplate brokenRedis = mock(StringRedisTemplate.class);
        HashOperations<String, Object, Object> hashOps = mock(HashOperations.class);
        when(brokenRedis.opsForHash()).thenReturn(hashOps);
        doThrow(new RedisConnectionFailureException("Connection refused"))
                .when(hashOps).putAll(anyString(), anyMap());
        doThrow(new RedisConnectionFailureException("Connection refused"))
                .when(brokenRedis).convertAndSend(anyString(), any());

        ObjectProvider<StringRedisTemplate> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(brokenRedis);

        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        RedisQuoteStore quoteStore = new RedisQuoteStore(redisProvider, mapper, guard);

        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        OhlcAggregator aggregator = new OhlcAggregator(meterRegistry);
        CandleBatchWriter candleBatchWriter = mock(CandleBatchWriter.class);
        KafkaTemplate<String, String> kafkaTemplate = mock(KafkaTemplate.class);

        CandleAggregationConsumer consumer = new CandleAggregationConsumer(
                aggregator,
                candleBatchWriter,
                quoteStore,
                kafkaTemplate,
                mapper,
                props,
                meterRegistry
        );

        NormalizedTickEvent tick1 = new NormalizedTickEvent(
                1L, "BTC/USD", new BigDecimal("95000.00"),
                new BigDecimal("94995.00"), new BigDecimal("95005.00"),
                new BigDecimal("1.5"), Instant.parse("2026-12-03T12:00:05Z"), 2);
        NormalizedTickEvent tick2 = new NormalizedTickEvent(
                1L, "BTC/USD", new BigDecimal("95050.00"),
                new BigDecimal("95045.00"), new BigDecimal("95055.00"),
                new BigDecimal("2.0"), Instant.parse("2026-12-03T12:01:05Z"), 2);

        // Must NOT throw into Kafka listener (no retry loop!)
        assertThatCode(() -> {
            consumer.processNormalizedTick(tick1);
            consumer.processNormalizedTick(tick2);
        }).doesNotThrowAnyException();

        // Both ticks persisted candles to TimescaleDB and published to Kafka
        verify(candleBatchWriter, times(2)).upsertBatch(anyList());
        verify(kafkaTemplate, atLeast(2)).send(anyString(), anyString(), anyString());

        // Redis circuit breaker tripped OPEN and short-circuited subsequent calls
        assertThat(guard.getState()).isEqualTo(RedisResilienceGuard.CircuitState.OPEN);
    }
}
