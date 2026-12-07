-- =============================================================================
-- Kestrel Trading Platform - Step 9 Calendar UTC Timestamps & Portfolio Ledger
-- =============================================================================

-- Store economic calendar event time canonically as a UTC instant
ALTER TABLE economic_events
    ADD COLUMN scheduled_at TIMESTAMPTZ;

UPDATE economic_events
SET scheduled_at = CASE
    WHEN event_time ~ '^[0-2][0-9]:[0-5][0-9]\s+EST$' THEN
        ((event_date::text || ' ' || substring(event_time FROM 1 FOR 5) || ':00-05:00')::timestamptz)
    WHEN event_time ~ '^[0-2][0-9]:[0-5][0-9]\s+EDT$' THEN
        ((event_date::text || ' ' || substring(event_time FROM 1 FOR 5) || ':00-04:00')::timestamptz)
    WHEN event_time ~ '^[0-2][0-9]:[0-5][0-9](\s+UTC)?$' THEN
        ((event_date::text || ' ' || substring(event_time FROM 1 FOR 5) || ':00+00:00')::timestamptz)
    ELSE
        ((event_date::text || ' 00:00:00+00:00')::timestamptz)
END
WHERE scheduled_at IS NULL;

ALTER TABLE economic_events
    ALTER COLUMN scheduled_at SET NOT NULL;

CREATE INDEX idx_economic_events_scheduled_at ON economic_events (scheduled_at ASC);

-- Allow NULL symbol_id for cash DEPOSIT transactions and add per-user idempotency key
ALTER TABLE portfolio_transactions
    ALTER COLUMN symbol_id DROP NOT NULL,
    ADD COLUMN idempotency_key VARCHAR(128);

ALTER TABLE portfolio_transactions
    ADD CONSTRAINT chk_portfolio_tx_symbol_required_for_trades
        CHECK (side = 'DEPOSIT' OR symbol_id IS NOT NULL);

CREATE UNIQUE INDEX uq_portfolio_tx_user_idempotency
    ON portfolio_transactions (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_portfolio_tx_user_symbol_time
    ON portfolio_transactions (user_id, symbol_id, timestamp DESC);
