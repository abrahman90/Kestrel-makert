-- Step 12: Per-user chart layouts, layout-scoped drawings, read-only share links, and user profile avatars

CREATE TABLE chart_layouts (
    id         UUID PRIMARY KEY,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       VARCHAR(80) NOT NULL,
    data       JSONB       NOT NULL DEFAULT '{}'::jsonb,
    version    BIGINT      NOT NULL DEFAULT 0,
    auto_save  BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_chart_layouts_name_len CHECK (char_length(trim(name)) BETWEEN 1 AND 80)
);

CREATE UNIQUE INDEX uq_chart_layouts_user_name_ci
    ON chart_layouts (user_id, LOWER(name));

CREATE INDEX idx_chart_layouts_user_updated
    ON chart_layouts (user_id, updated_at DESC);

-- Tracks each user's last-opened chart layout and one-time idempotent drawing attachment
-- without altering the existing user_settings / UserSettingsState contract.
CREATE TABLE user_layout_state (
    user_id               UUID        PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    last_opened_layout_id UUID        REFERENCES chart_layouts (id) ON DELETE SET NULL,
    drawings_migrated     BOOLEAN     NOT NULL DEFAULT FALSE,
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Layout-scoped drawings: nullable FK so legacy drawings are attached lazily per user on first GET /layouts.
ALTER TABLE drawings
    ADD COLUMN layout_id UUID REFERENCES chart_layouts (id) ON DELETE CASCADE;

CREATE INDEX idx_drawings_user_layout_symbol
    ON drawings (user_id, layout_id, symbol_id);

CREATE INDEX idx_drawings_user_unassigned
    ON drawings (user_id)
    WHERE layout_id IS NULL;

-- Read-only share links for chart layouts (only SHA-256 hash of the random 32-byte token is stored).
CREATE TABLE layout_shares (
    id                UUID PRIMARY KEY,
    layout_id         UUID        NOT NULL REFERENCES chart_layouts (id) ON DELETE CASCADE,
    token_hash        VARCHAR(64) NOT NULL UNIQUE,
    snapshot_mode     BOOLEAN     NOT NULL DEFAULT FALSE,
    snapshot_name     VARCHAR(80),
    snapshot_data     JSONB,
    snapshot_drawings JSONB,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at        TIMESTAMPTZ,
    revoked_at        TIMESTAMPTZ
);

CREATE INDEX idx_layout_shares_layout_active
    ON layout_shares (layout_id)
    WHERE revoked_at IS NULL;

-- Profile picture metadata stored on users; binary files live behind AvatarStorage outside any web root.
ALTER TABLE users
    ADD COLUMN avatar_storage_key  VARCHAR(128),
    ADD COLUMN avatar_content_type VARCHAR(32),
    ADD COLUMN avatar_version      BIGINT NOT NULL DEFAULT 0;
