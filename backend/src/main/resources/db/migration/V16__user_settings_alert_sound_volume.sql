-- Per-user alert sound volume preference (0-100, default 70)
ALTER TABLE user_settings
    ADD COLUMN IF NOT EXISTS alert_sound_volume SMALLINT NOT NULL DEFAULT 70;
