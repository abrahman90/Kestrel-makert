-- V9: Real financial news provider metadata, idempotent upsert keys, deduplication index,
-- and incremental sync state (minId cursors) for Finnhub news ingestion.
-- Existing dev-seed rows automatically default to provider = 'seed' and are never pruned
-- by provider retention jobs.

ALTER TABLE news_articles
    ADD COLUMN provider             VARCHAR(32)  NOT NULL DEFAULT 'seed',
    ADD COLUMN provider_item_id     VARCHAR(128),
    ADD COLUMN url                  TEXT,
    ADD COLUMN source_name          VARCHAR(120),
    ADD COLUMN fetched_at           TIMESTAMPTZ,
    ADD COLUMN headline_fingerprint VARCHAR(64);

UPDATE news_articles
SET source_name = source
WHERE source_name IS NULL;

CREATE UNIQUE INDEX uq_news_articles_provider_item_id
    ON news_articles (provider, provider_item_id)
    WHERE provider_item_id IS NOT NULL;

CREATE INDEX idx_news_articles_provider_published
    ON news_articles (provider, published_at DESC);

CREATE INDEX idx_news_articles_dedup
    ON news_articles (source_name, headline_fingerprint, published_at DESC)
    WHERE headline_fingerprint IS NOT NULL;

CREATE TABLE news_sync_state (
    sync_key       VARCHAR(64) PRIMARY KEY,
    provider       VARCHAR(32) NOT NULL,
    last_min_id    BIGINT      NOT NULL DEFAULT 0,
    last_synced_at TIMESTAMPTZ,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
