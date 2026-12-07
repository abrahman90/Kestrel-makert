package com.kestrel.marketdata.aggregation;

import com.kestrel.common.events.CandleUpdateEvent;
import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.util.Timeframe;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Stateful per-(symbol, timeframe) OHLCV aggregator across all nine UTC timeframes.
 *
 * <p><b>Empty-bucket (gap) rule:</b> Buckets that receive zero ticks do NOT emit synthetic flat
 * candles; when trading resumes in a later bucket, a fresh candle opens at that bucket's UTC
 * boundary. This matches exchange feeds across market closures and avoids distorting indicators.
 *
 * <p><b>Late-tick rule:</b> A tick falling into the currently open bucket updates that forming
 * candle (adjusting high/low/volume, updating open if earlier than first seen tick, and updating
 * close only if timestamp &gt;= last seen tick). A tick falling into an already-closed earlier
 * bucket is dropped and counted under {@code kestrel.marketdata.ticks.late.dropped}.
 */
@Component
public class OhlcAggregator {

    public record SeriesKey(long symbolId, Timeframe timeframe) {
    }

    public record FormingCandleSnapshot(
            long symbolId,
            String symbol,
            Timeframe timeframe,
            Instant openTime,
            Instant firstTickTime,
            Instant lastTickTime,
            BigDecimal open,
            BigDecimal high,
            BigDecimal low,
            BigDecimal close,
            BigDecimal volume
    ) {
    }

    private static final class FormingCandle {
        final long symbolId;
        final String symbol;
        final Timeframe timeframe;
        final Instant openTime;
        Instant firstTickTime;
        Instant lastTickTime;
        BigDecimal open;
        BigDecimal high;
        BigDecimal low;
        BigDecimal close;
        BigDecimal volume;

        FormingCandle(NormalizedTickEvent tick, Timeframe timeframe, Instant openTime) {
            this.symbolId = tick.symbolId();
            this.symbol = tick.symbol();
            this.timeframe = timeframe;
            this.openTime = openTime;
            this.firstTickTime = tick.timestamp();
            this.lastTickTime = tick.timestamp();
            this.open = tick.price();
            this.high = tick.price();
            this.low = tick.price();
            this.close = tick.price();
            this.volume = tick.volume() != null ? tick.volume() : BigDecimal.ZERO;
        }

        FormingCandle(
                long symbolId,
                String symbol,
                Timeframe timeframe,
                Instant openTime,
                BigDecimal open,
                BigDecimal high,
                BigDecimal low,
                BigDecimal close,
                BigDecimal volume) {
            this.symbolId = symbolId;
            this.symbol = symbol;
            this.timeframe = timeframe;
            this.openTime = openTime;
            // Anchor firstTickTime at bucket openTime so historical Open is strictly preserved
            this.firstTickTime = openTime;
            this.lastTickTime = openTime;
            this.open = open;
            this.high = high;
            this.low = low;
            this.close = close;
            this.volume = volume != null ? volume : BigDecimal.ZERO;
        }

        void mergeSeed(BigDecimal seedOpen, BigDecimal seedHigh, BigDecimal seedLow, BigDecimal seedClose, BigDecimal seedVolume) {
            // Historical open represents the start of the bucket
            this.firstTickTime = this.openTime;
            this.open = seedOpen;
            if (seedHigh.compareTo(this.high) > 0) {
                this.high = seedHigh;
            }
            if (seedLow.compareTo(this.low) < 0) {
                this.low = seedLow;
            }
            if (seedVolume != null && seedVolume.compareTo(this.volume) > 0) {
                this.volume = seedVolume;
            }
            if (this.lastTickTime.equals(this.openTime)) {
                this.close = seedClose;
            }
        }

        FormingCandle(FormingCandleSnapshot s) {
            this.symbolId = s.symbolId();
            this.symbol = s.symbol();
            this.timeframe = s.timeframe();
            this.openTime = s.openTime();
            this.firstTickTime = s.firstTickTime();
            this.lastTickTime = s.lastTickTime();
            this.open = s.open();
            this.high = s.high();
            this.low = s.low();
            this.close = s.close();
            this.volume = s.volume();
        }

        FormingCandleSnapshot toSnapshot() {
            return new FormingCandleSnapshot(
                    symbolId, symbol, timeframe, openTime,
                    firstTickTime, lastTickTime, open, high, low, close, volume
            );
        }

        void applyTick(NormalizedTickEvent tick) {
            BigDecimal price = tick.price();
            if (tick.timestamp().isBefore(firstTickTime)) {
                firstTickTime = tick.timestamp();
                open = price;
            }
            if (!tick.timestamp().isBefore(lastTickTime)) {
                lastTickTime = tick.timestamp();
                close = price;
            }
            if (price.compareTo(high) > 0) {
                high = price;
            }
            if (price.compareTo(low) < 0) {
                low = price;
            }
            if (tick.volume() != null && tick.volume().compareTo(BigDecimal.ZERO) > 0) {
                volume = volume.add(tick.volume());
            }
        }

        CandleUpdateEvent toEvent(boolean closed) {
            return new CandleUpdateEvent(
                    symbolId,
                    symbol,
                    timeframe,
                    openTime.getEpochSecond(),
                    open,
                    high,
                    low,
                    close,
                    volume,
                    closed
            );
        }
    }

    private final ConcurrentMap<SeriesKey, FormingCandle> openCandles = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, Long> symbolIdByCode = new ConcurrentHashMap<>();
    private final Counter lateTicksDropped;

    public OhlcAggregator(MeterRegistry meterRegistry) {
        this.lateTicksDropped = meterRegistry.counter("kestrel.marketdata.ticks.late.dropped");
    }

    public List<CandleUpdateEvent> aggregate(NormalizedTickEvent tick) {
        if (tick == null || !tick.affectsCandles()) {
            return List.of();
        }
        List<CandleUpdateEvent> updates = new ArrayList<>(Timeframe.values().length * 2);
        for (Timeframe timeframe : Timeframe.values()) {
            aggregateSingleTimeframe(tick, timeframe, updates);
        }
        return updates;
    }

    public List<CandleUpdateEvent> aggregateForTimeframe(NormalizedTickEvent tick, Timeframe timeframe) {
        if (tick == null || timeframe == null || !tick.affectsCandles()) {
            return List.of();
        }
        List<CandleUpdateEvent> updates = new ArrayList<>(2);
        aggregateSingleTimeframe(tick, timeframe, updates);
        return updates;
    }

    /**
     * Seeds or merges the currently open forming candle from persisted/provider historical data
     * so the first live tick after startup or backfill preserves the true historical Open/High/Low/Volume.
     */
    public void seedFormingCandle(
            long symbolId,
            String symbol,
            Timeframe timeframe,
            Instant openTime,
            BigDecimal open,
            BigDecimal high,
            BigDecimal low,
            BigDecimal close,
            BigDecimal volume) {
        if (symbol == null || symbol.isBlank() || timeframe == null || openTime == null
                || open == null || high == null || low == null || close == null) {
            return;
        }
        String normalized = symbol.trim().toUpperCase(Locale.ROOT);
        symbolIdByCode.put(normalized, symbolId);
        SeriesKey key = new SeriesKey(symbolId, timeframe);
        openCandles.compute(key, (k, existing) -> {
            if (existing == null || existing.openTime.isBefore(openTime)) {
                return new FormingCandle(symbolId, normalized, timeframe, openTime, open, high, low, close, volume);
            }
            if (existing.openTime.equals(openTime)) {
                existing.mergeSeed(open, high, low, close, volume);
            }
            return existing;
        });
    }

    public boolean hasOpenCandle(long symbolId, Timeframe timeframe) {
        return timeframe != null && openCandles.containsKey(new SeriesKey(symbolId, timeframe));
    }

    public Optional<CandleUpdateEvent> getFormingCandle(String rawSymbol, Timeframe timeframe) {
        if (rawSymbol == null || rawSymbol.isBlank() || timeframe == null) {
            return Optional.empty();
        }
        Long symbolId = symbolIdByCode.get(rawSymbol.trim().toUpperCase(Locale.ROOT));
        if (symbolId == null) {
            return Optional.empty();
        }
        FormingCandle candle = openCandles.get(new SeriesKey(symbolId, timeframe));
        if (candle == null) {
            return Optional.empty();
        }
        synchronized (candle) {
            return Optional.of(candle.toEvent(false));
        }
    }

    /**
     * Snapshots all currently open forming candles for graceful-shutdown persistence.
     */
    public List<CandleUpdateEvent> flushAll() {
        List<CandleUpdateEvent> snapshot = new ArrayList<>(openCandles.size());
        for (FormingCandle candle : openCandles.values()) {
            synchronized (candle) {
                snapshot.add(candle.toEvent(false));
            }
        }
        return snapshot;
    }

    /**
     * Captures exact forming-candle state for the given symbols prior to applying a Kafka batch,
     * allowing lossless rollback if the batch's DB write fails and needs to be retried.
     */
    public Map<SeriesKey, FormingCandleSnapshot> snapshotOpenCandles(Set<Long> symbolIds) {
        if (symbolIds == null || symbolIds.isEmpty()) {
            return Map.of();
        }
        Map<SeriesKey, FormingCandleSnapshot> snapshots = new HashMap<>();
        for (Long symbolId : symbolIds) {
            if (symbolId == null) {
                continue;
            }
            for (Timeframe tf : Timeframe.values()) {
                SeriesKey key = new SeriesKey(symbolId, tf);
                FormingCandle candle = openCandles.get(key);
                if (candle != null) {
                    synchronized (candle) {
                        snapshots.put(key, candle.toSnapshot());
                    }
                }
            }
        }
        return snapshots;
    }

    /**
     * Restores open-candle state for the specified symbols after a failed DB batch write so the
     * subsequent Kafka retry re-aggregates cleanly without double-counting volume or OHLC.
     */
    public void restoreOpenCandles(Set<Long> symbolIds, Map<SeriesKey, FormingCandleSnapshot> snapshots) {
        if (symbolIds == null || symbolIds.isEmpty()) {
            return;
        }
        for (Long symbolId : symbolIds) {
            if (symbolId == null) {
                continue;
            }
            for (Timeframe tf : Timeframe.values()) {
                SeriesKey key = new SeriesKey(symbolId, tf);
                FormingCandleSnapshot prev = snapshots != null ? snapshots.get(key) : null;
                if (prev == null) {
                    openCandles.remove(key);
                } else {
                    openCandles.put(key, new FormingCandle(prev));
                }
            }
        }
    }

    /**
     * Evicts in-memory forming candles for a symbol (used when its Kafka partition is revoked
     * during rebalance so the next owner or reassigned partition re-seeds cleanly from TimescaleDB).
     */
    public void evictSymbol(long symbolId) {
        for (Timeframe tf : Timeframe.values()) {
            openCandles.remove(new SeriesKey(symbolId, tf));
        }
    }

    public void clear() {
        openCandles.clear();
        symbolIdByCode.clear();
    }

    private void aggregateSingleTimeframe(
            NormalizedTickEvent tick,
            Timeframe timeframe,
            List<CandleUpdateEvent> updates) {

        Instant bucket = CandleTimeBuckets.bucketStart(timeframe, tick.timestamp());
        String normalizedSymbol = tick.symbol() != null ? tick.symbol().trim().toUpperCase(Locale.ROOT) : "";
        if (!normalizedSymbol.isEmpty()) {
            symbolIdByCode.put(normalizedSymbol, tick.symbolId());
        }
        SeriesKey key = new SeriesKey(tick.symbolId(), timeframe);

        openCandles.compute(key, (k, existing) -> {
            if (existing == null) {
                FormingCandle fresh = new FormingCandle(tick, timeframe, bucket);
                updates.add(fresh.toEvent(false));
                return fresh;
            }

            if (bucket.isBefore(existing.openTime)) {
                // Late tick targeting an already-closed bucket: drop with metric
                lateTicksDropped.increment();
                return existing;
            }

            if (bucket.equals(existing.openTime)) {
                existing.applyTick(tick);
                updates.add(existing.toEvent(false));
                return existing;
            }

            // bucket.isAfter(existing.openTime): close previous candle, skip empty gap buckets, open new candle
            updates.add(existing.toEvent(true));
            FormingCandle next = new FormingCandle(tick, timeframe, bucket);
            updates.add(next.toEvent(false));
            return next;
        });
    }
}
