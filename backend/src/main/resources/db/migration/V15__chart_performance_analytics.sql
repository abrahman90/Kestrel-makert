-- Phase 4A: Hourly aggregated chart performance telemetry (zero raw per-user events, zero PII).
-- Stores fixed-bin histograms + counters/sums per (bucket, symbol, timeframe, perf_mode, build_version)
-- so p50/p95/p99 and before/after comparisons can be queried efficiently with 30-day retention.

CREATE OR REPLACE FUNCTION kestrel_add_bigint_arrays(a BIGINT[], b BIGINT[])
RETURNS BIGINT[]
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT ARRAY(
        SELECT COALESCE(a[i], 0) + COALESCE(b[i], 0)
        FROM generate_subscripts(
            CASE WHEN COALESCE(array_length(a, 1), 0) >= COALESCE(array_length(b, 1), 0) THEN a ELSE b END,
            1
        ) AS i
    );
$$;

CREATE TABLE IF NOT EXISTS chart_perf_hourly_agg (
    bucket                   TIMESTAMPTZ      NOT NULL,
    symbol                   VARCHAR(32)      NOT NULL,
    timeframe                VARCHAR(8)       NOT NULL,
    perf_mode                VARCHAR(16)      NOT NULL,
    build_version            VARCHAR(32)      NOT NULL DEFAULT 'unknown',

    sample_count             BIGINT           NOT NULL DEFAULT 0,
    sample_rate_weighted_sum DOUBLE PRECISION NOT NULL DEFAULT 0,

    first_paint_count        BIGINT           NOT NULL DEFAULT 0,
    first_paint_sum_ms       DOUBLE PRECISION NOT NULL DEFAULT 0,
    first_paint_hist         BIGINT[]         NOT NULL,

    first_candles_count      BIGINT           NOT NULL DEFAULT 0,
    first_candles_sum_ms     DOUBLE PRECISION NOT NULL DEFAULT 0,
    first_candles_hist       BIGINT[]         NOT NULL,

    api_req_count            BIGINT           NOT NULL DEFAULT 0,
    api_duration_sum_ms      DOUBLE PRECISION NOT NULL DEFAULT 0,
    api_duration_hist        BIGINT[]         NOT NULL,
    api_compact_count        BIGINT           NOT NULL DEFAULT 0,
    api_full_count           BIGINT           NOT NULL DEFAULT 0,
    transfer_bytes_sum       BIGINT           NOT NULL DEFAULT 0,
    decoded_bytes_sum        BIGINT           NOT NULL DEFAULT 0,

    cache_hit_count          BIGINT           NOT NULL DEFAULT 0,
    cache_miss_count         BIGINT           NOT NULL DEFAULT 0,

    cold_start_count         BIGINT           NOT NULL DEFAULT 0,
    cold_start_refresh_count BIGINT           NOT NULL DEFAULT 0,
    cold_start_refresh_hist  BIGINT[]         NOT NULL,

    react_commits_hist       BIGINT[]         NOT NULL,
    platform_commits_hist    BIGINT[]         NOT NULL,

    ws_sub_count_sum         BIGINT           NOT NULL DEFAULT 0,
    ws_sub_samples           BIGINT           NOT NULL DEFAULT 0,
    ws_tick_msg_rate_sum     DOUBLE PRECISION NOT NULL DEFAULT 0,
    ws_candle_msg_rate_sum   DOUBLE PRECISION NOT NULL DEFAULT 0,
    ws_rate_samples          BIGINT           NOT NULL DEFAULT 0,
    ws_msg_rate_hist         BIGINT[]         NOT NULL,

    js_heap_hist             BIGINT[]         NOT NULL,
    js_heap_max_mb           DOUBLE PRECISION NOT NULL DEFAULT 0,

    api_error_count          BIGINT           NOT NULL DEFAULT 0,
    api_aborted_count        BIGINT           NOT NULL DEFAULT 0,
    ws_reconnect_count       BIGINT           NOT NULL DEFAULT 0,

    updated_at               TIMESTAMPTZ      NOT NULL DEFAULT NOW(),

    PRIMARY KEY (bucket, symbol, timeframe, perf_mode, build_version)
);

CREATE INDEX IF NOT EXISTS idx_chart_perf_hourly_bucket_sym_tf
    ON chart_perf_hourly_agg (bucket DESC, symbol, timeframe);

CREATE INDEX IF NOT EXISTS idx_chart_perf_hourly_mode_bucket
    ON chart_perf_hourly_agg (perf_mode, bucket DESC);

DO $$
BEGIN
    PERFORM create_hypertable(
        'chart_perf_hourly_agg',
        'bucket',
        chunk_time_interval => INTERVAL '7 days',
        if_not_exists => TRUE
    );
    PERFORM add_retention_policy(
        'chart_perf_hourly_agg',
        INTERVAL '30 days',
        if_not_exists => TRUE
    );
EXCEPTION
    WHEN undefined_function THEN
        -- Vanilla PostgreSQL without TimescaleDB extension; scheduled ChartAnalyticsRetentionService handles pruning.
        NULL;
END $$;
