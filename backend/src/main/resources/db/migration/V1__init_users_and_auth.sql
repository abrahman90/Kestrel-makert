-- Users, refresh tokens, user settings, and read-only connected account metadata

CREATE TABLE users (
    id            UUID PRIMARY KEY,
    email         VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name     VARCHAR(150) NOT NULL,
    role_title    VARCHAR(150) NOT NULL DEFAULT '',
    role          VARCHAR(20)  NOT NULL CHECK (role IN ('USER', 'ADMIN')),
    enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_role ON users (role);

CREATE TABLE refresh_tokens (
    id               UUID PRIMARY KEY,
    user_id          UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    family_id        UUID         NOT NULL,
    token_hash       VARCHAR(64)  NOT NULL UNIQUE,
    expires_at       TIMESTAMPTZ  NOT NULL,
    revoked          BOOLEAN      NOT NULL DEFAULT FALSE,
    replaced_by_hash VARCHAR(64),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_family_id ON refresh_tokens (family_id);

CREATE TABLE user_settings (
    user_id              UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    timezone             VARCHAR(100) NOT NULL DEFAULT 'America/New_York (EST)',
    base_currency        VARCHAR(10)  NOT NULL DEFAULT 'USD' CHECK (base_currency IN ('USD', 'EUR', 'GBP', 'JPY')),
    default_timeframe    VARCHAR(8)   NOT NULL DEFAULT '1h'  CHECK (default_timeframe IN ('1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M')),
    confirm_order_ticket BOOLEAN      NOT NULL DEFAULT TRUE,
    live_tick_simulation BOOLEAN      NOT NULL DEFAULT TRUE,
    notify_in_app        BOOLEAN      NOT NULL DEFAULT TRUE,
    notify_email         BOOLEAN      NOT NULL DEFAULT TRUE,
    notify_sound         BOOLEAN      NOT NULL DEFAULT FALSE,
    notify_economic_high BOOLEAN      NOT NULL DEFAULT TRUE,
    session_timeout_mins INT          NOT NULL DEFAULT 60 CHECK (session_timeout_mins BETWEEN 5 AND 1440),
    two_factor_enabled   BOOLEAN      NOT NULL DEFAULT FALSE,
    language             VARCHAR(50)  NOT NULL DEFAULT 'English (US)',
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Stores mock read-only brokerage/feed metadata ONLY (never credentials or tokens)
CREATE TABLE user_connected_accounts (
    id            UUID PRIMARY KEY,
    user_id       UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider      VARCHAR(100) NOT NULL,
    account_label VARCHAR(150) NOT NULL,
    status        VARCHAR(20)  NOT NULL CHECK (status IN ('CONNECTED', 'DISCONNECTED')),
    last_sync     VARCHAR(64)  NOT NULL DEFAULT 'Never',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_connected_accounts_user_id ON user_connected_accounts (user_id);
