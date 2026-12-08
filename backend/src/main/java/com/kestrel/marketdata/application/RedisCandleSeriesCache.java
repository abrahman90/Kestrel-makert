package com.kestrel.marketdata.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.common.util.Timeframe;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

/**
 * Redis cache for the latest candle series per {@code (symbol, timeframe)}.
 * Updated when a candle interval closes or after authoritative historical backfill,
 * with timeframe-appropriate TTLs. Provenance/timestamps are preserved faithfully
 * so cached candles are never mislabeled as live streaming data.
 */
@Slf4j
@Component
public class RedisCandleSeriesCache {

    public static final int MAX_CACHED_CANDLES = 500;
    private static final String KEY_PREFIX = "candles:latest:";

    public record CachedSeriesPayload(
            String dataSource,
            long cachedAtEpochSec,
            int coveredLimit,
            List<CandleView> candles
    ) {
    }

    private final ObjectProvider<StringRedisTemplate> redisTemplateProvider;
    private final ObjectMapper objectMapper;
    private final RedisResilienceGuard resilienceGuard;
    private final Clock clock;

    @Autowired
    public RedisCandleSeriesCache(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            ObjectMapper objectMapper,
            ObjectProvider<RedisResilienceGuard> resilienceGuardProvider) {
        this(
                redisTemplateProvider,
                objectMapper,
                resilienceGuardProvider != null ? resilienceGuardProvider.getIfAvailable() : null,
                Clock.systemUTC()
        );
    }

    RedisCandleSeriesCache(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            ObjectMapper objectMapper,
            RedisResilienceGuard resilienceGuard,
            Clock clock) {
        this.redisTemplateProvider = redisTemplateProvider;
        this.objectMapper = objectMapper;
        this.resilienceGuard = resilienceGuard != null ? resilienceGuard : new RedisResilienceGuard(new KestrelProperties());
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    public Optional<CachedSeriesPayload> getLatest(String rawSymbol, Timeframe timeframe, int requestedLimit) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null
                || requestedLimit < 1 || requestedLimit > MAX_CACHED_CANDLES) {
            return Optional.empty();
        }
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return Optional.empty();
        }
        String key = buildKey(rawSymbol, timeframe);
        Optional<String> raw = resilienceGuard.queryBestEffort("candleCache.get", () -> redis.opsForValue().get(key));
        if (raw.isEmpty() || raw.get() == null || raw.get().isBlank()) {
            return Optional.empty();
        }
        try {
            CachedSeriesPayload payload = objectMapper.readValue(raw.get(), CachedSeriesPayload.class);
            if (payload == null || payload.candles() == null || payload.candles().isEmpty()) {
                return Optional.empty();
            }
            boolean enoughHistory = payload.candles().size() >= requestedLimit
                    || payload.coveredLimit() >= requestedLimit;
            if (!enoughHistory) {
                return Optional.empty();
            }
            List<CandleView> candles = payload.candles();
            if (candles.size() > requestedLimit) {
                candles = candles.subList(candles.size() - requestedLimit, candles.size());
            }
            return Optional.of(new CachedSeriesPayload(
                    payload.dataSource(),
                    payload.cachedAtEpochSec(),
                    payload.coveredLimit(),
                    List.copyOf(candles)
            ));
        } catch (Exception ex) {
            log.debug("Ignored malformed cached candle series for {} {}: {}",
                    rawSymbol, timeframe.getCode(), ex.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    public void putLatest(
            String rawSymbol,
            Timeframe timeframe,
            List<CandleView> ascendingCandles,
            String dataSource,
            int coveredLimit) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null
                || ascendingCandles == null || ascendingCandles.isEmpty()) {
            return;
        }
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return;
        }
        List<CandleView> tail = ascendingCandles.size() > MAX_CACHED_CANDLES
                ? ascendingCandles.subList(ascendingCandles.size() - MAX_CACHED_CANDLES, ascendingCandles.size())
                : ascendingCandles;
        CachedSeriesPayload payload = new CachedSeriesPayload(
                dataSource != null && !dataSource.isBlank() ? dataSource : "cached",
                clock.instant().getEpochSecond(),
                Math.min(MAX_CACHED_CANDLES, Math.max(coveredLimit, tail.size())),
                List.copyOf(tail)
        );
        try {
            String json = objectMapper.writeValueAsString(payload);
            String key = buildKey(rawSymbol, timeframe);
            Duration ttl = ttlFor(timeframe);
            resilienceGuard.executeBestEffort("candleCache.set", () -> redis.opsForValue().set(key, json, ttl));
        } catch (Exception ex) {
            log.debug("Skipped Redis candle cache write for {} {}: {}",
                    rawSymbol, timeframe.getCode(), ex.getClass().getSimpleName());
        }
    }

    /**
     * Updates the cached latest series whenever a candle closes. If no series is currently cached,
     * does nothing (lazy population occurs on the next read).
     */
    public void onCandleClosed(CandleUpdateEvent closedEvent) {
        if (closedEvent == null || !closedEvent.closed() || closedEvent.timeframe() == null) {
            return;
        }
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return;
        }
        String key = buildKey(closedEvent.symbol(), closedEvent.timeframe());
        Optional<String> raw = resilienceGuard.queryBestEffort("candleCache.getForClose", () -> redis.opsForValue().get(key));
        if (raw.isEmpty() || raw.get() == null || raw.get().isBlank()) {
            return;
        }
        try {
            CachedSeriesPayload existing = objectMapper.readValue(raw.get(), CachedSeriesPayload.class);
            if (existing == null || existing.candles() == null) {
                return;
            }
            CandleView closedBar = new CandleView(
                    closedEvent.time(),
                    closedEvent.open().doubleValue(),
                    closedEvent.high().doubleValue(),
                    closedEvent.low().doubleValue(),
                    closedEvent.close().doubleValue(),
                    closedEvent.volume().doubleValue()
            );
            List<CandleView> updated = new ArrayList<>(existing.candles().size() + 1);
            boolean replaced = false;
            for (CandleView c : existing.candles()) {
                if (c.time() == closedBar.time()) {
                    updated.add(closedBar);
                    replaced = true;
                } else {
                    updated.add(c);
                }
            }
            if (!replaced) {
                if (updated.isEmpty() || closedBar.time() > updated.get(updated.size() - 1).time()) {
                    updated.add(closedBar);
                } else {
                    // Out-of-order closed bar; evict so next read pulls authoritative DB order
                    evict(closedEvent.symbol(), closedEvent.timeframe());
                    return;
                }
            }
            putLatest(
                    closedEvent.symbol(),
                    closedEvent.timeframe(),
                    updated,
                    existing.dataSource(),
                    existing.coveredLimit()
            );
        } catch (Exception ex) {
            evict(closedEvent.symbol(), closedEvent.timeframe());
        }
    }

    public void evict(String rawSymbol, Timeframe timeframe) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return;
        }
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return;
        }
        String key = buildKey(rawSymbol, timeframe);
        resilienceGuard.executeBestEffort("candleCache.evict", () -> redis.delete(key));
    }

    public static Duration ttlFor(Timeframe timeframe) {
        return switch (timeframe) {
            case M1 -> Duration.ofMinutes(5);
            case M5 -> Duration.ofMinutes(5);
            case M15, M30 -> Duration.ofMinutes(10);
            case H1, H4 -> Duration.ofMinutes(15);
            case D1, W1, MO1 -> Duration.ofHours(1);
        };
    }

    private static String buildKey(String symbol, Timeframe timeframe) {
        return KEY_PREFIX + symbol.trim().toUpperCase(Locale.ROOT) + ":" + timeframe.getCode();
    }
}
