-- Phase 3: Explicit descending composite index on (symbol_id, timeframe, open_time DESC)
-- for fast cursor-paginated latest-candles & before-timestamp queries across TimescaleDB chunks.

CREATE INDEX IF NOT EXISTS idx_candles_sym_tf_time_desc
    ON candles (symbol_id, timeframe, open_time DESC);
