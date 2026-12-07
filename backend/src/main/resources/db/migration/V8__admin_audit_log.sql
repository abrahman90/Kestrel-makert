-- =============================================================================
-- Kestrel Trading Platform - Step 10 Admin Audit Log
-- =============================================================================
-- Note on TimescaleDB retention: because the `candles` hypertable stores all 9
-- timeframes (1m through 1M) in shared time chunks, attaching a hypertable-wide
-- Timescale `add_retention_policy('candles', INTERVAL '90 days')` would also drop
-- 1D/1W/1M history needed for 52-week stats and long-term charts. Instead, 1m
-- retention is handled selectively by `CandleRetentionService` (configurable via
-- `kestrel.marketdata.retention-days-1m`, default 90 days) and documented in README.

CREATE TABLE admin_audit_log (
    id            UUID PRIMARY KEY,
    admin_user_id UUID         NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    action        VARCHAR(64)  NOT NULL,
    target_type   VARCHAR(64)  NOT NULL,
    target_id     VARCHAR(128) NOT NULL,
    details       JSONB        NOT NULL DEFAULT '{}'::jsonb,
    request_ip    VARCHAR(64),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_admin_audit_log_created_at ON admin_audit_log (created_at DESC);
CREATE INDEX idx_admin_audit_log_admin_user ON admin_audit_log (admin_user_id, created_at DESC);
CREATE INDEX idx_admin_audit_log_target ON admin_audit_log (target_type, target_id);
