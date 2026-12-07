-- =============================================================================
-- Kestrel Trading Platform - Step 8 Alerts, Notifications & Webhook Settings
-- =============================================================================

-- Optimistic locking + monotonic trigger sequence for idempotent alert firing
ALTER TABLE alerts
    ADD COLUMN version BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN trigger_sequence BIGINT NOT NULL DEFAULT 0;

-- Delivery tracking + retention cleanup index on notifications
ALTER TABLE notifications
    ADD COLUMN delivery_status VARCHAR(16) NOT NULL DEFAULT 'SENT'
        CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
    ADD COLUMN failure_reason TEXT;

CREATE INDEX idx_notifications_sent_at ON notifications (sent_at);

-- Per-user webhook endpoint & HMAC-SHA256 signing secret (never logged)
ALTER TABLE user_settings
    ADD COLUMN webhook_url VARCHAR(512),
    ADD COLUMN webhook_secret VARCHAR(128);
