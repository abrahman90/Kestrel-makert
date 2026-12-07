package com.kestrel.marketdata.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.TickType;
import com.kestrel.common.redis.RedisResilienceGuard;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Manages best-effort live quote hashes ({@code quote:{symbol}}) and Redis pub/sub channels
 * ({@code ticks:{symbol}} and {@code candles:{symbol}}) for the WebSocket gateway.
 * Every Redis call is guarded by {@link RedisResilienceGuard} so Redis outages NEVER throw
 * into Kafka consumers or REST handlers.
 */
@Slf4j
@Component
public class RedisQuoteStore {

    public static final String QUOTE_KEY_PREFIX = "quote:";
    public static final String TICK_CHANNEL_PREFIX = "ticks:";
    public static final String CANDLE_CHANNEL_PREFIX = "candles:";

    public record QuoteRecord(
            String symbol,
            BigDecimal price,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal volume,
            Instant timestamp,
            BigDecimal prevClose,
            String source,
            Instant receivedAt
    ) {
        public QuoteRecord(
                String symbol,
                BigDecimal price,
                BigDecimal bid,
                BigDecimal ask,
                BigDecimal volume,
                Instant timestamp) {
            this(symbol, price, bid, ask, volume, timestamp, null, null, timestamp);
        }

        public QuoteRecord(
                String symbol,
                BigDecimal price,
                BigDecimal bid,
                BigDecimal ask,
                BigDecimal volume,
                Instant timestamp,
                BigDecimal prevClose) {
            this(symbol, price, bid, ask, volume, timestamp, prevClose, null, timestamp);
        }

        public QuoteRecord(
                String symbol,
                BigDecimal price,
                BigDecimal bid,
                BigDecimal ask,
                BigDecimal volume,
                Instant timestamp,
                BigDecimal prevClose,
                String source) {
            this(symbol, price, bid, ask, volume, timestamp, prevClose, source, timestamp);
        }
    }

    private final ObjectProvider<StringRedisTemplate> redisTemplateProvider;
    private final ObjectMapper objectMapper;
    private final RedisResilienceGuard resilienceGuard;
    private final ConcurrentMap<String, BigDecimal> lastExecutedPriceBySymbol = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, QuoteRecord> localQuoteCache = new ConcurrentHashMap<>();

    @Autowired
    public RedisQuoteStore(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            ObjectMapper objectMapper,
            ObjectProvider<RedisResilienceGuard> resilienceGuardProvider) {
        this.redisTemplateProvider = redisTemplateProvider;
        this.objectMapper = objectMapper;
        RedisResilienceGuard provided = resilienceGuardProvider != null ? resilienceGuardProvider.getIfAvailable() : null;
        this.resilienceGuard = provided != null ? provided : new RedisResilienceGuard(new KestrelProperties());
    }

    public RedisQuoteStore(ObjectProvider<StringRedisTemplate> redisTemplateProvider, ObjectMapper objectMapper) {
        this.redisTemplateProvider = redisTemplateProvider;
        this.objectMapper = objectMapper;
        this.resilienceGuard = new RedisResilienceGuard(new KestrelProperties());
    }

    public RedisQuoteStore(
            ObjectProvider<StringRedisTemplate> redisTemplateProvider,
            ObjectMapper objectMapper,
            RedisResilienceGuard resilienceGuard) {
        this.redisTemplateProvider = redisTemplateProvider;
        this.objectMapper = objectMapper;
        this.resilienceGuard = resilienceGuard != null ? resilienceGuard : new RedisResilienceGuard(new KestrelProperties());
    }

    public void saveQuote(String symbol, BigDecimal price, BigDecimal bid, BigDecimal ask, BigDecimal volume, Instant ts) {
        saveQuote(symbol, price, bid, ask, volume, ts, null);
    }

    public void saveQuote(
            String symbol,
            BigDecimal price,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal volume,
            Instant ts,
            String source) {
        saveQuote(symbol, price, bid, ask, volume, ts, source, ts);
    }

    public void saveQuote(
            String symbol,
            BigDecimal price,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal volume,
            Instant ts,
            String source,
            Instant receivedAt) {
        if (symbol == null || price == null || bid == null || ask == null || volume == null || ts == null) {
            return;
        }
        String normalizedSymbol = symbol.trim().toUpperCase(Locale.ROOT);
        Instant effectiveReceived = receivedAt != null ? receivedAt : ts;
        String normalizedSource = (source != null && !source.isBlank())
                ? source.trim().toLowerCase(Locale.ROOT)
                : null;
        QuoteRecord previous = localQuoteCache.get(normalizedSymbol);
        BigDecimal prevClose = previous != null ? previous.prevClose() : null;
        localQuoteCache.put(
                normalizedSymbol,
                new QuoteRecord(normalizedSymbol, price, bid, ask, volume, ts, prevClose, normalizedSource, effectiveReceived)
        );

        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return;
        }
        String key = QUOTE_KEY_PREFIX + normalizedSymbol;
        Map<String, String> fields = new HashMap<>();
        fields.put("symbol", normalizedSymbol);
        fields.put("price", price.toPlainString());
        fields.put("bid", bid.toPlainString());
        fields.put("ask", ask.toPlainString());
        fields.put("volume", volume.toPlainString());
        fields.put("timestamp", ts.toString());
        fields.put("receivedAt", effectiveReceived.toString());
        if (normalizedSource != null) {
            fields.put("source", normalizedSource);
        }
        resilienceGuard.executeBestEffort("quote.save", () -> redis.opsForHash().putAll(key, fields));
    }

    public void savePrevClose(String symbol, BigDecimal prevClose) {
        if (symbol == null || prevClose == null || prevClose.compareTo(BigDecimal.ZERO) <= 0) {
            return;
        }
        String normalizedSymbol = symbol.trim().toUpperCase(Locale.ROOT);
        localQuoteCache.computeIfPresent(normalizedSymbol, (k, existing) -> new QuoteRecord(
                existing.symbol(), existing.price(), existing.bid(), existing.ask(), existing.volume(),
                existing.timestamp(), prevClose, existing.source(), existing.receivedAt()));

        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return;
        }
        resilienceGuard.executeBestEffort("quote.savePrevClose",
                () -> redis.opsForHash().put(QUOTE_KEY_PREFIX + normalizedSymbol, "prevClose", prevClose.toPlainString()));
    }

    public BigDecimal resolveEffectiveTickPrice(NormalizedTickEvent tick) {
        if (tick == null) {
            return null;
        }
        String normalizedSymbol = tick.symbol().trim().toUpperCase(Locale.ROOT);
        if (tick.tickType() == TickType.QUOTE) {
            BigDecimal lastTrade = lastExecutedPriceBySymbol.get(normalizedSymbol);
            return lastTrade != null ? lastTrade : tick.price();
        }
        if (tick.price() != null) {
            lastExecutedPriceBySymbol.put(normalizedSymbol, tick.price());
        }
        return tick.price();
    }

    public String serializeTick(NormalizedTickEvent tick) {
        if (tick == null) {
            return null;
        }
        BigDecimal effectivePrice = resolveEffectiveTickPrice(tick);
        try {
            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("type", "tick");
            msg.put("symbol", tick.symbol());
            msg.put("price", effectivePrice);
            msg.put("bid", tick.bid());
            msg.put("ask", tick.ask());
            msg.put("time", tick.timestamp().getEpochSecond());
            Instant received = tick.receivedAt() != null ? tick.receivedAt() : tick.timestamp();
            msg.put("receivedTime", received.getEpochSecond());
            msg.put("tickType", tick.tickType() != null ? tick.tickType().name() : TickType.TRADE.name());
            if (tick.provider() != null && !tick.provider().isBlank()) {
                msg.put("provider", tick.provider());
            }
            return objectMapper.writeValueAsString(msg);
        } catch (Exception ex) {
            log.debug("Failed to serialize tick for {}: {}", tick.symbol(), ex.getClass().getSimpleName());
            return null;
        }
    }

    public boolean saveQuoteAndPublishTick(NormalizedTickEvent tick) {
        if (tick == null) {
            return false;
        }
        BigDecimal effectivePrice = resolveEffectiveTickPrice(tick);
        saveQuote(
                tick.symbol(),
                effectivePrice,
                tick.bid(),
                tick.ask(),
                tick.volume(),
                tick.timestamp(),
                tick.provider(),
                tick.receivedAt()
        );

        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return false;
        }
        String json = serializeTick(tick);
        if (json == null) {
            return false;
        }

        return resilienceGuard.executeBestEffort("pubsub.publishTick",
                () -> redis.convertAndSend(TICK_CHANNEL_PREFIX + tick.symbol(), json));
    }

    public void seedQuoteIfAbsent(String symbol, BigDecimal price, BigDecimal bid, BigDecimal ask, BigDecimal volume, Instant ts) {
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null || symbol == null) {
            return;
        }
        String key = QUOTE_KEY_PREFIX + symbol;
        Optional<Boolean> exists = resilienceGuard.queryBestEffort("quote.hasKey", () -> redis.hasKey(key));
        if (exists.isEmpty() || Boolean.TRUE.equals(exists.get())) {
            return;
        }
        saveQuote(symbol, price, bid, ask, volume, ts, "simulated");
    }

    public String serializeCandle(CandleUpdateEvent candle) {
        if (candle == null) {
            return null;
        }
        try {
            Map<String, Object> candleBody = new LinkedHashMap<>();
            candleBody.put("time", candle.time());
            candleBody.put("open", candle.open());
            candleBody.put("high", candle.high());
            candleBody.put("low", candle.low());
            candleBody.put("close", candle.close());
            candleBody.put("volume", candle.volume());

            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("type", "candle");
            msg.put("symbol", candle.symbol());
            msg.put("timeframe", candle.timeframe().getCode());
            msg.put("closed", candle.closed());
            msg.put("candle", candleBody);

            return objectMapper.writeValueAsString(msg);
        } catch (Exception ex) {
            log.debug("Failed to serialize candle for {}: {}", candle.symbol(), ex.getClass().getSimpleName());
            return null;
        }
    }

    public boolean publishCandle(CandleUpdateEvent candle) {
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null || candle == null) {
            return false;
        }
        String json = serializeCandle(candle);
        if (json == null) {
            return false;
        }

        return resilienceGuard.executeBestEffort("pubsub.publishCandle",
                () -> redis.convertAndSend(CANDLE_CHANNEL_PREFIX + candle.symbol(), json));
    }

    public String serializeCandlesRefreshed(String symbol, com.kestrel.common.util.Timeframe timeframe, int count, String dataSource) {
        if (symbol == null || timeframe == null) {
            return null;
        }
        try {
            Map<String, Object> msg = new LinkedHashMap<>();
            msg.put("type", "candles_refreshed");
            msg.put("symbol", symbol.trim().toUpperCase(Locale.ROOT));
            msg.put("timeframe", timeframe.getCode());
            msg.put("count", count);
            msg.put("dataSource", dataSource != null ? dataSource : "db");
            return objectMapper.writeValueAsString(msg);
        } catch (Exception ex) {
            return null;
        }
    }

    public boolean publishCandlesRefreshed(String symbol, com.kestrel.common.util.Timeframe timeframe, int count, String dataSource) {
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null || symbol == null || timeframe == null) {
            return false;
        }
        String json = serializeCandlesRefreshed(symbol, timeframe, count, dataSource);
        if (json == null) {
            return false;
        }
        String normalized = symbol.trim().toUpperCase(Locale.ROOT);
        return resilienceGuard.executeBestEffort("pubsub.publishCandlesRefreshed",
                () -> redis.convertAndSend(CANDLE_CHANNEL_PREFIX + normalized, json));
    }

    public Optional<QuoteRecord> getQuote(String symbol) {
        if (symbol == null || symbol.isBlank()) {
            return Optional.empty();
        }
        String normalizedSymbol = symbol.trim().toUpperCase(Locale.ROOT);
        StringRedisTemplate redis = redisTemplateProvider.getIfAvailable();
        if (redis == null) {
            return Optional.ofNullable(localQuoteCache.get(normalizedSymbol));
        }
        Optional<Map<Object, Object>> maybeEntries = resilienceGuard.queryBestEffort(
                "quote.get",
                () -> redis.opsForHash().entries(QUOTE_KEY_PREFIX + normalizedSymbol)
        );
        if (maybeEntries.isEmpty()) {
            return Optional.ofNullable(localQuoteCache.get(normalizedSymbol));
        }
        Map<Object, Object> entries = maybeEntries.get();
        if (entries.isEmpty() || !entries.containsKey("price")) {
            return Optional.ofNullable(localQuoteCache.get(normalizedSymbol));
        }
        try {
            BigDecimal prevClose = entries.containsKey("prevClose")
                    ? new BigDecimal(String.valueOf(entries.get("prevClose")))
                    : null;
            String source = entries.containsKey("source")
                    ? String.valueOf(entries.get("source"))
                    : null;
            Instant ts = Instant.parse(String.valueOf(entries.getOrDefault("timestamp", Instant.now().toString())));
            Instant receivedAt = entries.containsKey("receivedAt")
                    ? Instant.parse(String.valueOf(entries.get("receivedAt")))
                    : ts;
            return Optional.of(new QuoteRecord(
                    normalizedSymbol,
                    new BigDecimal(String.valueOf(entries.get("price"))),
                    new BigDecimal(String.valueOf(entries.getOrDefault("bid", entries.get("price")))),
                    new BigDecimal(String.valueOf(entries.getOrDefault("ask", entries.get("price")))),
                    new BigDecimal(String.valueOf(entries.getOrDefault("volume", "0"))),
                    ts,
                    prevClose,
                    source,
                    receivedAt
            ));
        } catch (Exception ex) {
            log.debug("Ignored malformed Redis quote entry for {}: {}", normalizedSymbol, ex.getClass().getSimpleName());
            return Optional.ofNullable(localQuoteCache.get(normalizedSymbol));
        }
    }

    public Map<String, QuoteRecord> getQuotes(Collection<String> symbols) {
        Map<String, QuoteRecord> result = new LinkedHashMap<>();
        if (symbols == null || symbols.isEmpty()) {
            return result;
        }
        if (!resilienceGuard.isAvailable()) {
            for (String symbol : symbols) {
                if (symbol == null || symbol.isBlank()) {
                    continue;
                }
                QuoteRecord local = localQuoteCache.get(symbol.trim().toUpperCase(Locale.ROOT));
                if (local != null) {
                    result.put(symbol, local);
                }
            }
            return result;
        }
        for (String symbol : symbols) {
            if (!resilienceGuard.isAvailable()) {
                QuoteRecord local = localQuoteCache.get(symbol.trim().toUpperCase(Locale.ROOT));
                if (local != null) {
                    result.put(symbol, local);
                }
                continue;
            }
            getQuote(symbol).ifPresent(q -> result.put(symbol, q));
        }
        return result;
    }
}
