package com.kestrel.marketdata.domain;

import com.kestrel.common.util.Timeframe;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * High-throughput JDBC batch upserter for the TimescaleDB {@code candles} hypertable.
 * Records upsert latency metrics and maintains O(1) approximate candle counts without
 * running full table scans on the hypertable.
 */
@Repository
public class CandleBatchWriter {

    private static final int BATCH_SIZE = 500;

    private static final String UPSERT_SQL = """
            INSERT INTO candles (symbol_id, timeframe, open_time, open, high, low, close, volume)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (symbol_id, timeframe, open_time)
            DO UPDATE SET
                open   = EXCLUDED.open,
                high   = EXCLUDED.high,
                low    = EXCLUDED.low,
                close  = EXCLUDED.close,
                volume = EXCLUDED.volume
            """;

    private final JdbcTemplate jdbcTemplate;
    private final Timer upsertTimer;
    private final ConcurrentHashMap<Timeframe, AtomicLong> writtenByTimeframe = new ConcurrentHashMap<>();
    private volatile CachedTimeframeCounts cachedCounts;

    private record CachedTimeframeCounts(Map<String, Long> counts, long expiresAtMillis) {
    }

    @Autowired
    public CandleBatchWriter(JdbcTemplate jdbcTemplate, ObjectProvider<MeterRegistry> meterRegistryProvider) {
        this(jdbcTemplate, meterRegistryProvider.getIfAvailable(SimpleMeterRegistry::new));
    }

    public CandleBatchWriter(JdbcTemplate jdbcTemplate) {
        this(jdbcTemplate, new SimpleMeterRegistry());
    }

    CandleBatchWriter(JdbcTemplate jdbcTemplate, MeterRegistry meterRegistry) {
        this.jdbcTemplate = jdbcTemplate;
        this.upsertTimer = Timer.builder("kestrel.marketdata.candles.upsert.duration")
                .description("JDBC batch upsert duration for TimescaleDB candles hypertable")
                .register(meterRegistry);
        for (Timeframe tf : Timeframe.values()) {
            writtenByTimeframe.put(tf, new AtomicLong(0L));
        }
    }

    public record CandleRow(
            long symbolId,
            Timeframe timeframe,
            Instant openTime,
            BigDecimal open,
            BigDecimal high,
            BigDecimal low,
            BigDecimal close,
            BigDecimal volume
    ) {
    }

    public void upsertBatch(List<CandleRow> candles) {
        if (candles == null || candles.isEmpty()) {
            return;
        }
        Timer.Sample sample = Timer.start();
        try {
            jdbcTemplate.batchUpdate(UPSERT_SQL, candles, BATCH_SIZE, (PreparedStatement ps, CandleRow row) -> {
                ps.setLong(1, row.symbolId());
                ps.setString(2, row.timeframe().getCode());
                ps.setTimestamp(3, Timestamp.from(row.openTime()));
                ps.setBigDecimal(4, row.open());
                ps.setBigDecimal(5, row.high());
                ps.setBigDecimal(6, row.low());
                ps.setBigDecimal(7, row.close());
                ps.setBigDecimal(8, row.volume());
            });
            Map<Timeframe, Long> deltas = new EnumMap<>(Timeframe.class);
            for (CandleRow row : candles) {
                deltas.merge(row.timeframe(), 1L, Long::sum);
            }
            for (Map.Entry<Timeframe, Long> e : deltas.entrySet()) {
                writtenByTimeframe.computeIfAbsent(e.getKey(), ignored -> new AtomicLong(0L))
                        .addAndGet(e.getValue());
            }
        } finally {
            sample.stop(upsertTimer);
        }
    }

    public void upsertSingle(CandleRow candle) {
        upsertBatch(List.of(candle));
    }

    /**
     * Atomically replaces all stored candles for a specific {@code (symbolId, timeframe)} series.
     * Used when syncing authoritative real historical candles so stale simulated rows are removed.
     */
    @Transactional
    public void replaceSeries(long symbolId, Timeframe timeframe, List<CandleRow> candles) {
        if (candles == null || candles.isEmpty()) {
            return;
        }
        jdbcTemplate.update(
                "DELETE FROM candles WHERE symbol_id = ? AND timeframe = ?",
                symbolId,
                timeframe.getCode()
        );
        upsertBatch(candles);
        cachedCounts = null;
    }

    /**
     * Returns real stored candle counts per timeframe from {@code candles} (cached briefly for 15s
     * so admin dashboard polling stays cheap), replacing cumulative upsert-call approximations.
     */
    public Map<String, Long> getApproxCandleCountsByTimeframe() {
        long nowMs = System.currentTimeMillis();
        CachedTimeframeCounts cached = this.cachedCounts;
        if (cached != null && nowMs < cached.expiresAtMillis()) {
            return cached.counts();
        }

        Map<String, Long> result = new LinkedHashMap<>();
        for (Timeframe tf : Timeframe.values()) {
            result.put(tf.getCode(), 0L);
        }
        try {
            jdbcTemplate.query(
                    "SELECT timeframe, COUNT(*) AS cnt FROM candles GROUP BY timeframe",
                    rs -> {
                        String tf = rs.getString("timeframe");
                        long cnt = rs.getLong("cnt");
                        if (tf != null) {
                            result.put(tf, cnt);
                        }
                    });
            Map<String, Long> immutable = Map.copyOf(result);
            this.cachedCounts = new CachedTimeframeCounts(immutable, nowMs + 15_000L);
            return immutable;
        } catch (Exception ex) {
            return cached != null ? cached.counts() : result;
        }
    }

    public long queryCatalogApproxTotal() {
        try {
            Long approx = jdbcTemplate.queryForObject(
                    """
                    SELECT COALESCE(SUM(GREATEST(c.reltuples, 0))::bigint, 0)
                    FROM pg_inherits i
                    JOIN pg_class c ON c.oid = i.inhrelid
                    WHERE i.inhparent = 'candles'::regclass
                    """,
                    Long.class);
            return approx == null ? 0L : approx;
        } catch (Exception ex) {
            return 0L;
        }
    }
}
