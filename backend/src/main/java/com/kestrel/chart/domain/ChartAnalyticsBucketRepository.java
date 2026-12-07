package com.kestrel.chart.domain;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Array;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * JDBC repository storing and querying hourly chart performance aggregates in
 * {@code chart_perf_hourly_agg}. Never persists raw per-user events.
 */
@Repository
@RequiredArgsConstructor
public class ChartAnalyticsBucketRepository {

    private static final String UPSERT_SQL = """
            INSERT INTO chart_perf_hourly_agg (
                bucket, symbol, timeframe, perf_mode, build_version,
                sample_count, sample_rate_weighted_sum,
                first_paint_count, first_paint_sum_ms, first_paint_hist,
                first_candles_count, first_candles_sum_ms, first_candles_hist,
                api_req_count, api_duration_sum_ms, api_duration_hist,
                api_compact_count, api_full_count, transfer_bytes_sum, decoded_bytes_sum,
                cache_hit_count, cache_miss_count,
                cold_start_count, cold_start_refresh_count, cold_start_refresh_hist,
                react_commits_hist, platform_commits_hist,
                ws_sub_count_sum, ws_sub_samples, ws_tick_msg_rate_sum, ws_candle_msg_rate_sum,
                ws_rate_samples, ws_msg_rate_hist,
                js_heap_hist, js_heap_max_mb,
                api_error_count, api_aborted_count, ws_reconnect_count,
                updated_at
            ) VALUES (
                ?, ?, ?, ?, ?,
                ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?,
                ?, ?, ?,
                ?, ?,
                ?, ?, ?, ?,
                ?, ?,
                ?, ?,
                ?, ?, ?,
                NOW()
            )
            ON CONFLICT (bucket, symbol, timeframe, perf_mode, build_version)
            DO UPDATE SET
                sample_count             = chart_perf_hourly_agg.sample_count + EXCLUDED.sample_count,
                sample_rate_weighted_sum = chart_perf_hourly_agg.sample_rate_weighted_sum + EXCLUDED.sample_rate_weighted_sum,
                first_paint_count        = chart_perf_hourly_agg.first_paint_count + EXCLUDED.first_paint_count,
                first_paint_sum_ms       = chart_perf_hourly_agg.first_paint_sum_ms + EXCLUDED.first_paint_sum_ms,
                first_paint_hist         = kestrel_add_bigint_arrays(chart_perf_hourly_agg.first_paint_hist, EXCLUDED.first_paint_hist),
                first_candles_count      = chart_perf_hourly_agg.first_candles_count + EXCLUDED.first_candles_count,
                first_candles_sum_ms     = chart_perf_hourly_agg.first_candles_sum_ms + EXCLUDED.first_candles_sum_ms,
                first_candles_hist       = kestrel_add_bigint_arrays(chart_perf_hourly_agg.first_candles_hist, EXCLUDED.first_candles_hist),
                api_req_count            = chart_perf_hourly_agg.api_req_count + EXCLUDED.api_req_count,
                api_duration_sum_ms      = chart_perf_hourly_agg.api_duration_sum_ms + EXCLUDED.api_duration_sum_ms,
                api_duration_hist        = kestrel_add_bigint_arrays(chart_perf_hourly_agg.api_duration_hist, EXCLUDED.api_duration_hist),
                api_compact_count        = chart_perf_hourly_agg.api_compact_count + EXCLUDED.api_compact_count,
                api_full_count           = chart_perf_hourly_agg.api_full_count + EXCLUDED.api_full_count,
                transfer_bytes_sum       = chart_perf_hourly_agg.transfer_bytes_sum + EXCLUDED.transfer_bytes_sum,
                decoded_bytes_sum        = chart_perf_hourly_agg.decoded_bytes_sum + EXCLUDED.decoded_bytes_sum,
                cache_hit_count          = chart_perf_hourly_agg.cache_hit_count + EXCLUDED.cache_hit_count,
                cache_miss_count         = chart_perf_hourly_agg.cache_miss_count + EXCLUDED.cache_miss_count,
                cold_start_count         = chart_perf_hourly_agg.cold_start_count + EXCLUDED.cold_start_count,
                cold_start_refresh_count = chart_perf_hourly_agg.cold_start_refresh_count + EXCLUDED.cold_start_refresh_count,
                cold_start_refresh_hist  = kestrel_add_bigint_arrays(chart_perf_hourly_agg.cold_start_refresh_hist, EXCLUDED.cold_start_refresh_hist),
                react_commits_hist       = kestrel_add_bigint_arrays(chart_perf_hourly_agg.react_commits_hist, EXCLUDED.react_commits_hist),
                platform_commits_hist    = kestrel_add_bigint_arrays(chart_perf_hourly_agg.platform_commits_hist, EXCLUDED.platform_commits_hist),
                ws_sub_count_sum         = chart_perf_hourly_agg.ws_sub_count_sum + EXCLUDED.ws_sub_count_sum,
                ws_sub_samples           = chart_perf_hourly_agg.ws_sub_samples + EXCLUDED.ws_sub_samples,
                ws_tick_msg_rate_sum     = chart_perf_hourly_agg.ws_tick_msg_rate_sum + EXCLUDED.ws_tick_msg_rate_sum,
                ws_candle_msg_rate_sum   = chart_perf_hourly_agg.ws_candle_msg_rate_sum + EXCLUDED.ws_candle_msg_rate_sum,
                ws_rate_samples          = chart_perf_hourly_agg.ws_rate_samples + EXCLUDED.ws_rate_samples,
                ws_msg_rate_hist         = kestrel_add_bigint_arrays(chart_perf_hourly_agg.ws_msg_rate_hist, EXCLUDED.ws_msg_rate_hist),
                js_heap_hist             = kestrel_add_bigint_arrays(chart_perf_hourly_agg.js_heap_hist, EXCLUDED.js_heap_hist),
                js_heap_max_mb           = GREATEST(chart_perf_hourly_agg.js_heap_max_mb, EXCLUDED.js_heap_max_mb),
                api_error_count          = chart_perf_hourly_agg.api_error_count + EXCLUDED.api_error_count,
                api_aborted_count        = chart_perf_hourly_agg.api_aborted_count + EXCLUDED.api_aborted_count,
                ws_reconnect_count       = chart_perf_hourly_agg.ws_reconnect_count + EXCLUDED.ws_reconnect_count,
                updated_at               = NOW()
            """;

    private final JdbcTemplate jdbcTemplate;

    public int upsertDeltas(Collection<ChartAnalyticsBucketDelta> deltas) {
        if (deltas == null || deltas.isEmpty()) {
            return 0;
        }
        List<ChartAnalyticsBucketDelta> list = new ArrayList<>(deltas);
        jdbcTemplate.batchUpdate(UPSERT_SQL, list, 100, (PreparedStatement ps, ChartAnalyticsBucketDelta d) -> {
            Connection conn = ps.getConnection();
            ps.setTimestamp(1, Timestamp.from(d.bucket()));
            ps.setString(2, d.symbol());
            ps.setString(3, d.timeframe());
            ps.setString(4, d.perfMode());
            ps.setString(5, d.buildVersion());
            ps.setLong(6, d.sampleCount());
            ps.setDouble(7, d.sampleRateWeightedSum());

            ps.setLong(8, d.firstPaintCount());
            ps.setDouble(9, d.firstPaintSumMs());
            ps.setArray(10, toSqlBigIntArray(conn, d.firstPaintHist()));

            ps.setLong(11, d.firstCandlesCount());
            ps.setDouble(12, d.firstCandlesSumMs());
            ps.setArray(13, toSqlBigIntArray(conn, d.firstCandlesHist()));

            ps.setLong(14, d.apiReqCount());
            ps.setDouble(15, d.apiDurationSumMs());
            ps.setArray(16, toSqlBigIntArray(conn, d.apiDurationHist()));
            ps.setLong(17, d.apiCompactCount());
            ps.setLong(18, d.apiFullCount());
            ps.setLong(19, d.transferBytesSum());
            ps.setLong(20, d.decodedBytesSum());

            ps.setLong(21, d.cacheHitCount());
            ps.setLong(22, d.cacheMissCount());

            ps.setLong(23, d.coldStartCount());
            ps.setLong(24, d.coldStartRefreshCount());
            ps.setArray(25, toSqlBigIntArray(conn, d.coldStartRefreshHist()));

            ps.setArray(26, toSqlBigIntArray(conn, d.reactCommitsHist()));
            ps.setArray(27, toSqlBigIntArray(conn, d.platformCommitsHist()));

            ps.setLong(28, d.wsSubCountSum());
            ps.setLong(29, d.wsSubSamples());
            ps.setDouble(30, d.wsTickMsgRateSum());
            ps.setDouble(31, d.wsCandleMsgRateSum());
            ps.setLong(32, d.wsRateSamples());
            ps.setArray(33, toSqlBigIntArray(conn, d.wsMsgRateHist()));

            ps.setArray(34, toSqlBigIntArray(conn, d.jsHeapHist()));
            ps.setDouble(35, d.jsHeapMaxMb());

            ps.setLong(36, d.apiErrorCount());
            ps.setLong(37, d.apiAbortedCount());
            ps.setLong(38, d.wsReconnectCount());
        });
        return list.size();
    }

    public List<ChartAnalyticsBucketRow> findBuckets(
            Instant from,
            Instant to,
            String symbol,
            String timeframe,
            String perfMode) {
        StringBuilder sql = new StringBuilder("""
                SELECT bucket, symbol, timeframe, perf_mode, build_version,
                       sample_count, sample_rate_weighted_sum,
                       first_paint_count, first_paint_sum_ms, first_paint_hist,
                       first_candles_count, first_candles_sum_ms, first_candles_hist,
                       api_req_count, api_duration_sum_ms, api_duration_hist,
                       api_compact_count, api_full_count, transfer_bytes_sum, decoded_bytes_sum,
                       cache_hit_count, cache_miss_count,
                       cold_start_count, cold_start_refresh_count, cold_start_refresh_hist,
                       react_commits_hist, platform_commits_hist,
                       ws_sub_count_sum, ws_sub_samples, ws_tick_msg_rate_sum, ws_candle_msg_rate_sum,
                       ws_rate_samples, ws_msg_rate_hist,
                       js_heap_hist, js_heap_max_mb,
                       api_error_count, api_aborted_count, ws_reconnect_count
                FROM chart_perf_hourly_agg
                WHERE bucket >= ? AND bucket <= ?
                """);
        List<Object> params = new ArrayList<>();
        params.add(Timestamp.from(from));
        params.add(Timestamp.from(to));

        if (symbol != null && !symbol.isBlank()) {
            sql.append(" AND symbol = ?");
            params.add(symbol);
        }
        if (timeframe != null && !timeframe.isBlank()) {
            sql.append(" AND timeframe = ?");
            params.add(timeframe);
        }
        if (perfMode != null && !perfMode.isBlank()) {
            sql.append(" AND perf_mode = ?");
            params.add(perfMode);
        }
        sql.append(" ORDER BY bucket ASC, symbol ASC, timeframe ASC");

        return jdbcTemplate.query(sql.toString(), this::mapRow, params.toArray());
    }

    public int deleteOlderThan(Instant cutoff) {
        return jdbcTemplate.update(
                "DELETE FROM chart_perf_hourly_agg WHERE bucket < ?",
                Timestamp.from(cutoff)
        );
    }

    public boolean existsBuildVersion(String buildVersion) {
        Integer found = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM (SELECT 1 FROM chart_perf_hourly_agg WHERE build_version = ? LIMIT 1) t",
                Integer.class,
                buildVersion
        );
        return found != null && found > 0;
    }

    public int countDistinctBuildVersions() {
        Integer cnt = jdbcTemplate.queryForObject(
                "SELECT COUNT(DISTINCT build_version) FROM chart_perf_hourly_agg",
                Integer.class
        );
        return cnt != null ? cnt : 0;
    }

    private ChartAnalyticsBucketRow mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new ChartAnalyticsBucketRow(
                rs.getTimestamp("bucket").toInstant(),
                rs.getString("symbol"),
                rs.getString("timeframe"),
                rs.getString("perf_mode"),
                rs.getString("build_version"),
                rs.getLong("sample_count"),
                rs.getDouble("sample_rate_weighted_sum"),
                rs.getLong("first_paint_count"),
                rs.getDouble("first_paint_sum_ms"),
                readLongArray(rs.getArray("first_paint_hist"), ChartPerfHistogram.LATENCY_BINS),
                rs.getLong("first_candles_count"),
                rs.getDouble("first_candles_sum_ms"),
                readLongArray(rs.getArray("first_candles_hist"), ChartPerfHistogram.LATENCY_BINS),
                rs.getLong("api_req_count"),
                rs.getDouble("api_duration_sum_ms"),
                readLongArray(rs.getArray("api_duration_hist"), ChartPerfHistogram.LATENCY_BINS),
                rs.getLong("api_compact_count"),
                rs.getLong("api_full_count"),
                rs.getLong("transfer_bytes_sum"),
                rs.getLong("decoded_bytes_sum"),
                rs.getLong("cache_hit_count"),
                rs.getLong("cache_miss_count"),
                rs.getLong("cold_start_count"),
                rs.getLong("cold_start_refresh_count"),
                readLongArray(rs.getArray("cold_start_refresh_hist"), ChartPerfHistogram.LATENCY_BINS),
                readLongArray(rs.getArray("react_commits_hist"), ChartPerfHistogram.COMMIT_RATE_BINS),
                readLongArray(rs.getArray("platform_commits_hist"), ChartPerfHistogram.COMMIT_RATE_BINS),
                rs.getLong("ws_sub_count_sum"),
                rs.getLong("ws_sub_samples"),
                rs.getDouble("ws_tick_msg_rate_sum"),
                rs.getDouble("ws_candle_msg_rate_sum"),
                rs.getLong("ws_rate_samples"),
                readLongArray(rs.getArray("ws_msg_rate_hist"), ChartPerfHistogram.WS_MSG_RATE_BINS),
                readLongArray(rs.getArray("js_heap_hist"), ChartPerfHistogram.JS_HEAP_BINS),
                rs.getDouble("js_heap_max_mb"),
                rs.getLong("api_error_count"),
                rs.getLong("api_aborted_count"),
                rs.getLong("ws_reconnect_count")
        );
    }

    private static Array toSqlBigIntArray(Connection conn, long[] values) throws SQLException {
        Long[] boxed = new Long[values.length];
        for (int i = 0; i < values.length; i++) {
            boxed[i] = values[i];
        }
        return conn.createArrayOf("bigint", boxed);
    }

    private static long[] readLongArray(Array sqlArray, int expectedLen) throws SQLException {
        long[] out = new long[expectedLen];
        if (sqlArray == null) {
            return out;
        }
        Object raw = sqlArray.getArray();
        if (raw instanceof Object[] arr) {
            int len = Math.min(expectedLen, arr.length);
            for (int i = 0; i < len; i++) {
                if (arr[i] instanceof Number n) {
                    out[i] = n.longValue();
                }
            }
        }
        return out;
    }
}
