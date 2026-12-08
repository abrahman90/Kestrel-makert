-- Phase 5: User subscription plan tier (FREE = 5000-bar history limit, PRO placeholder)
-- and resumable per-(symbol, timeframe) deep historical candle backfill state tracking.
-- Uses V18 to avoid colliding with any local V17 migration.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS plan_tier VARCHAR(16) NOT NULL DEFAULT 'FREE';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_plan_tier'
    ) THEN
        ALTER TABLE users
            ADD CONSTRAINT chk_users_plan_tier CHECK (plan_tier IN ('FREE', 'PRO'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS candle_backfill_state (
    symbol_id           BIGINT       NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    timeframe           VARCHAR(8)   NOT NULL CHECK (timeframe IN ('1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M')),
    provider            VARCHAR(32)  NOT NULL DEFAULT 'unknown',
    status              VARCHAR(24)  NOT NULL DEFAULT 'IDLE'
        CHECK (status IN ('IDLE', 'QUEUED', 'RUNNING', 'PARTIAL', 'COMPLETE', 'EXHAUSTED', 'FAILED')),
    target_bars         INT          NOT NULL DEFAULT 5000,
    stored_bars         INT          NOT NULL DEFAULT 0,
    provider_depth_bars INT          NOT NULL DEFAULT 0,
    oldest_open_time    TIMESTAMPTZ,
    newest_open_time    TIMESTAMPTZ,
    last_error          VARCHAR(500),
    last_attempt_at     TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    PRIMARY KEY (symbol_id, timeframe)
);

CREATE INDEX IF NOT EXISTS idx_candle_backfill_status
    ON candle_backfill_state (status, updated_at DESC);
