-- Watchlists, drawings, drawing templates (+ user_template_defaults), alerts,
-- notifications, screener presets, news, economic calendar, and portfolio transactions

CREATE TABLE watchlists (
    id         UUID PRIMARY KEY,
    user_id    UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_watchlists_user_name UNIQUE (user_id, name)
);

CREATE TABLE watchlist_items (
    watchlist_id UUID   NOT NULL REFERENCES watchlists (id) ON DELETE CASCADE,
    symbol_id    BIGINT NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    position     INT    NOT NULL CHECK (position >= 0),
    PRIMARY KEY (watchlist_id, symbol_id)
);

CREATE INDEX idx_watchlist_items_order ON watchlist_items (watchlist_id, position);

-- Drawings: tool_type intentionally has NO CHECK constraint for forward-compatibility with new tools.
-- Each point in `points` JSONB stores epoch-second `time`, `price`, and optional `index`.
CREATE TABLE drawings (
    id                UUID PRIMARY KEY,
    user_id           UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    symbol_id         BIGINT       NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    tool_type         TEXT         NOT NULL,
    category          VARCHAR(32)  NOT NULL,
    name              VARCHAR(150) NOT NULL,
    group_name        VARCHAR(100) NOT NULL DEFAULT 'Default',
    visible           BOOLEAN      NOT NULL DEFAULT TRUE,
    visible_intervals TEXT[],
    points            JSONB        NOT NULL,
    style             JSONB        NOT NULL,
    properties        JSONB        NOT NULL DEFAULT '{}'::jsonb,
    locked            BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_drawings_user_symbol ON drawings (user_id, symbol_id);

-- Drawing templates: user_id is NULL for shared system templates.
-- Shared system rows are never mutated per user; per-user defaults live in user_template_defaults.
CREATE TABLE drawing_templates (
    id                  UUID PRIMARY KEY,
    user_id             UUID         REFERENCES users (id) ON DELETE CASCADE,
    tool_type           TEXT         NOT NULL,
    category            VARCHAR(32)  NOT NULL,
    name                VARCHAR(150) NOT NULL,
    style               JSONB        NOT NULL,
    is_system_default   BOOLEAN      NOT NULL DEFAULT FALSE,
    is_default_for_tool BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_drawing_templates_system_owner CHECK (
        (is_system_default = TRUE AND user_id IS NULL) OR
        (is_system_default = FALSE AND user_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX uq_drawing_templates_user_tool_name
    ON drawing_templates (user_id, tool_type, name)
    WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX uq_drawing_templates_system_tool_name
    ON drawing_templates (tool_type, name)
    WHERE user_id IS NULL;

CREATE UNIQUE INDEX uq_drawing_templates_system_default
    ON drawing_templates (tool_type)
    WHERE user_id IS NULL AND is_default_for_tool = TRUE;

-- Per-user default template selection (can reference either a user template or a shared system template)
CREATE TABLE user_template_defaults (
    user_id     UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    tool_type   TEXT        NOT NULL,
    template_id UUID        NOT NULL REFERENCES drawing_templates (id) ON DELETE CASCADE,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, tool_type)
);

CREATE TABLE alerts (
    id                   UUID PRIMARY KEY,
    user_id              UUID           NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    symbol_id            BIGINT         NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    condition            VARCHAR(24)    NOT NULL CHECK (condition IN ('CROSSING', 'CROSSES_ABOVE', 'CROSSES_BELOW', 'GREATER_THAN', 'LESS_THAN')),
    target_price         NUMERIC(24, 8) NOT NULL,
    price_at_creation    NUMERIC(24, 8) NOT NULL,
    note                 TEXT,
    notification_methods TEXT[]         NOT NULL,
    status               VARCHAR(16)    NOT NULL CHECK (status IN ('ACTIVE', 'TRIGGERED', 'CANCELLED', 'EXPIRED')),
    repeat_mode          VARCHAR(16)    NOT NULL DEFAULT 'ONCE' CHECK (repeat_mode IN ('ONCE', 'EVERY')),
    expires_at           TIMESTAMPTZ    NOT NULL,
    triggered_at         TIMESTAMPTZ,
    created_at           TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_alerts_active_symbol ON alerts (symbol_id) WHERE status = 'ACTIVE';
CREATE INDEX idx_alerts_user_status ON alerts (user_id, status);

CREATE TABLE notifications (
    id               UUID PRIMARY KEY,
    user_id          UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    alert_id         UUID        REFERENCES alerts (id) ON DELETE SET NULL,
    trigger_event_id VARCHAR(128),
    channel          VARCHAR(16) NOT NULL CHECK (channel IN ('EMAIL', 'PUSH', 'IN_APP', 'WEBHOOK')),
    message          TEXT        NOT NULL,
    sent_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at          TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_notifications_idempotency
    ON notifications (trigger_event_id, channel)
    WHERE trigger_event_id IS NOT NULL;

CREATE INDEX idx_notifications_user_sent ON notifications (user_id, sent_at DESC);

CREATE TABLE screener_presets (
    id         UUID PRIMARY KEY,
    user_id    UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       VARCHAR(150) NOT NULL,
    filters    JSONB        NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_screener_presets_user_name UNIQUE (user_id, name)
);

CREATE TABLE news_articles (
    id           UUID PRIMARY KEY,
    title        VARCHAR(300) NOT NULL,
    summary      TEXT         NOT NULL,
    content      JSONB        NOT NULL,
    category     VARCHAR(32)  NOT NULL,
    source       VARCHAR(120) NOT NULL,
    author       VARCHAR(120) NOT NULL,
    published_at TIMESTAMPTZ  NOT NULL,
    read_time    VARCHAR(32)  NOT NULL,
    image_url    TEXT,
    sentiment    VARCHAR(16)  NOT NULL CHECK (sentiment IN ('BULLISH', 'BEARISH', 'NEUTRAL')),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_news_articles_category_published ON news_articles (category, published_at DESC);

CREATE TABLE news_article_symbols (
    article_id UUID   NOT NULL REFERENCES news_articles (id) ON DELETE CASCADE,
    symbol_id  BIGINT NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    PRIMARY KEY (article_id, symbol_id)
);

CREATE INDEX idx_news_article_symbols_symbol_id ON news_article_symbols (symbol_id);

CREATE TABLE economic_events (
    id          UUID PRIMARY KEY,
    event_date  DATE         NOT NULL,
    event_time  VARCHAR(32)  NOT NULL,
    country     VARCHAR(80)  NOT NULL,
    currency    VARCHAR(16)  NOT NULL,
    event       VARCHAR(200) NOT NULL,
    impact      VARCHAR(16)  NOT NULL CHECK (impact IN ('LOW', 'MEDIUM', 'HIGH')),
    previous    VARCHAR(40)  NOT NULL DEFAULT '',
    forecast    VARCHAR(40)  NOT NULL DEFAULT '',
    actual      VARCHAR(40)  NOT NULL DEFAULT '—',
    surprise    VARCHAR(16)  CHECK (surprise IN ('POSITIVE', 'NEGATIVE', 'INLINE')),
    description TEXT         NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_economic_events_date_impact_currency ON economic_events (event_date, impact, currency);

-- Transactions are the single source of truth for portfolio holdings and average entry price.
CREATE TABLE portfolio_transactions (
    id           UUID PRIMARY KEY,
    user_id      UUID           NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_type VARCHAR(16)    NOT NULL CHECK (account_type IN ('REAL', 'SIMULATED')),
    symbol_id    BIGINT         NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    side         VARCHAR(16)    NOT NULL CHECK (side IN ('BUY', 'SELL', 'DIVIDEND', 'DEPOSIT')),
    quantity     NUMERIC(24, 8) NOT NULL CHECK (quantity > 0),
    price        NUMERIC(24, 8) NOT NULL CHECK (price >= 0),
    fee          NUMERIC(24, 8) NOT NULL DEFAULT 0 CHECK (fee >= 0),
    status       VARCHAR(16)    NOT NULL CHECK (status IN ('SETTLED', 'EXECUTED')),
    timestamp    TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_portfolio_tx_user_account_time
    ON portfolio_transactions (user_id, account_type, timestamp ASC);

CREATE TABLE portfolio_allocation_targets (
    user_id               UUID          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_type          VARCHAR(16)   NOT NULL CHECK (account_type IN ('REAL', 'SIMULATED')),
    symbol_id             BIGINT        NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    allocation_target_pct NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (allocation_target_pct BETWEEN 0 AND 100),
    PRIMARY KEY (user_id, account_type, symbol_id)
);
