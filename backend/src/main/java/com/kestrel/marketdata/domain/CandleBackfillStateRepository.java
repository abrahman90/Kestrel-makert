package com.kestrel.marketdata.domain;

import com.kestrel.common.util.Timeframe;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * Lightweight JDBC repository for {@code candle_backfill_state}. Uses short standalone
 * statements so the background deep-backfill worker never holds DB connections across HTTP calls.
 */
@Repository
@RequiredArgsConstructor
public class CandleBackfillStateRepository {

    public record BackfillStateRow(
            long symbolId,
            Timeframe timeframe,
            String provider,
            String status,
            int targetBars,
            int storedBars,
            int providerDepthBars,
            Instant oldestOpenTime,
            Instant newestOpenTime,
            String lastError,
            Instant lastAttemptAt,
            Instant updatedAt
    ) {
    }

    public record StoredSeriesStats(
            long symbolId,
            String symbol,
            Timeframe timeframe,
            long storedBars,
            Instant oldestOpenTime,
            Instant newestOpenTime,
            String provider,
            String status,
            int targetBars,
            int providerDepthBars,
            String lastError,
            Instant updatedAt
    ) {
    }

    private final JdbcTemplate jdbcTemplate;

    public Optional<BackfillStateRow> findBySymbolAndTimeframe(long symbolId, Timeframe timeframe) {
        if (timeframe == null) {
            return Optional.empty();
        }
        List<BackfillStateRow> rows = jdbcTemplate.query(
                """
                SELECT symbol_id, timeframe, provider, status, target_bars, stored_bars,
                       provider_depth_bars, oldest_open_time, newest_open_time,
                       last_error, last_attempt_at, updated_at
                FROM candle_backfill_state
                WHERE symbol_id = ? AND timeframe = ?
                """,
                this::mapRow,
                symbolId,
                timeframe.getCode());
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
    }

    public void upsertState(
            long symbolId,
            Timeframe timeframe,
            String provider,
            String status,
            int targetBars,
            int storedBars,
            int providerDepthBars,
            Instant oldestOpenTime,
            Instant newestOpenTime,
            String lastError,
            Instant now) {
        String safeProvider = provider != null && !provider.isBlank() ? truncate(provider, 32) : "unknown";
        String safeStatus = status != null && !status.isBlank() ? status : "IDLE";
        String safeError = lastError != null && !lastError.isBlank() ? truncate(lastError, 500) : null;
        Instant ts = now != null ? now : Instant.now();

        jdbcTemplate.update(
                """
                INSERT INTO candle_backfill_state (
                    symbol_id, timeframe, provider, status, target_bars, stored_bars,
                    provider_depth_bars, oldest_open_time, newest_open_time,
                    last_error, last_attempt_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (symbol_id, timeframe) DO UPDATE SET
                    provider            = EXCLUDED.provider,
                    status              = EXCLUDED.status,
                    target_bars         = EXCLUDED.target_bars,
                    stored_bars         = EXCLUDED.stored_bars,
                    provider_depth_bars = GREATEST(candle_backfill_state.provider_depth_bars, EXCLUDED.provider_depth_bars),
                    oldest_open_time    = COALESCE(EXCLUDED.oldest_open_time, candle_backfill_state.oldest_open_time),
                    newest_open_time    = COALESCE(EXCLUDED.newest_open_time, candle_backfill_state.newest_open_time),
                    last_error          = EXCLUDED.last_error,
                    last_attempt_at     = EXCLUDED.last_attempt_at,
                    updated_at          = EXCLUDED.updated_at
                """,
                symbolId,
                timeframe.getCode(),
                safeProvider,
                safeStatus,
                Math.max(1, targetBars),
                Math.max(0, storedBars),
                Math.max(0, providerDepthBars),
                oldestOpenTime != null ? Timestamp.from(oldestOpenTime) : null,
                newestOpenTime != null ? Timestamp.from(newestOpenTime) : null,
                safeError,
                Timestamp.from(ts),
                Timestamp.from(ts));
    }

    /**
     * Queries live per-(symbol, timeframe) stored candle counts joined with persisted backfill state
     * for the Admin Dashboard.
     */
    public List<StoredSeriesStats> listAllSeriesHistoryStatus() {
        return jdbcTemplate.query(
                """
                WITH candle_counts AS (
                    SELECT symbol_id,
                           timeframe,
                           COUNT(*) AS cnt,
                           MIN(open_time) AS min_time,
                           MAX(open_time) AS max_time
                    FROM candles
                    GROUP BY symbol_id, timeframe
                )
                SELECT s.id AS symbol_id,
                       s.symbol AS symbol,
                       COALESCE(cc.timeframe, bs.timeframe) AS timeframe,
                       COALESCE(cc.cnt, 0) AS stored_bars,
                       COALESCE(cc.min_time, bs.oldest_open_time) AS oldest_open_time,
                       COALESCE(cc.max_time, bs.newest_open_time) AS newest_open_time,
                       COALESCE(bs.provider, 'unknown') AS provider,
                       COALESCE(bs.status, 'IDLE') AS status,
                       COALESCE(bs.target_bars, 5000) AS target_bars,
                       COALESCE(bs.provider_depth_bars, COALESCE(cc.cnt, 0)) AS provider_depth_bars,
                       bs.last_error AS last_error,
                       bs.updated_at AS updated_at
                FROM symbols s
                JOIN (
                    SELECT symbol_id, timeframe FROM candle_counts
                    UNION
                    SELECT symbol_id, timeframe FROM candle_backfill_state
                ) keys ON keys.symbol_id = s.id
                LEFT JOIN candle_counts cc
                       ON cc.symbol_id = keys.symbol_id AND cc.timeframe = keys.timeframe
                LEFT JOIN candle_backfill_state bs
                       ON bs.symbol_id = keys.symbol_id AND bs.timeframe = keys.timeframe
                WHERE s.active = TRUE
                ORDER BY s.symbol ASC, keys.timeframe ASC
                """,
                (rs, rowNum) -> {
                    Timeframe tf = Timeframe.fromCode(rs.getString("timeframe"));
                    Timestamp minTs = rs.getTimestamp("oldest_open_time");
                    Timestamp maxTs = rs.getTimestamp("newest_open_time");
                    Timestamp updTs = rs.getTimestamp("updated_at");
                    return new StoredSeriesStats(
                            rs.getLong("symbol_id"),
                            rs.getString("symbol"),
                            tf,
                            rs.getLong("stored_bars"),
                            minTs != null ? minTs.toInstant() : null,
                            maxTs != null ? maxTs.toInstant() : null,
                            rs.getString("provider"),
                            rs.getString("status"),
                            rs.getInt("target_bars"),
                            rs.getInt("provider_depth_bars"),
                            rs.getString("last_error"),
                            updTs != null ? updTs.toInstant() : null
                    );
                });
    }

    private BackfillStateRow mapRow(ResultSet rs, int rowNum) throws SQLException {
        Timestamp oldest = rs.getTimestamp("oldest_open_time");
        Timestamp newest = rs.getTimestamp("newest_open_time");
        Timestamp lastAttempt = rs.getTimestamp("last_attempt_at");
        Timestamp updated = rs.getTimestamp("updated_at");
        return new BackfillStateRow(
                rs.getLong("symbol_id"),
                Timeframe.fromCode(rs.getString("timeframe")),
                rs.getString("provider"),
                rs.getString("status"),
                rs.getInt("target_bars"),
                rs.getInt("stored_bars"),
                rs.getInt("provider_depth_bars"),
                oldest != null ? oldest.toInstant() : null,
                newest != null ? newest.toInstant() : null,
                rs.getString("last_error"),
                lastAttempt != null ? lastAttempt.toInstant() : null,
                updated != null ? updated.toInstant() : null
        );
    }

    private static String truncate(String s, int maxLen) {
        if (s == null) return null;
        return s.length() <= maxLen ? s : s.substring(0, maxLen);
    }
}
