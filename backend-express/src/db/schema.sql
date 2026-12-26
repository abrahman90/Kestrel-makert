-- Kestrel Express Backend — Plain PostgreSQL Schema (Neon / Supabase / Render / Railway / Local PG15+)
-- Idempotent: safe to run on every startup.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users & Auth
CREATE TABLE IF NOT EXISTS users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email             VARCHAR(255) NOT NULL UNIQUE,
  password_hash     VARCHAR(255) NOT NULL,
  full_name         VARCHAR(120) NOT NULL,
  role_title        VARCHAR(120) NOT NULL DEFAULT 'Trader',
  role              VARCHAR(32)  NOT NULL DEFAULT 'USER',
  enabled           BOOLEAN      NOT NULL DEFAULT TRUE,
  email_verified    BOOLEAN      NOT NULL DEFAULT TRUE,
  account_status    VARCHAR(32)  NOT NULL DEFAULT 'ACTIVE',
  plan_tier         VARCHAR(20)  NOT NULL DEFAULT 'FREE',
  avatar_path       VARCHAR(512),
  avatar_mime       VARCHAR(64),
  avatar_data       BYTEA,
  avatar_version    INTEGER      NOT NULL DEFAULT 0,
  last_layout_id    UUID,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data BYTEA;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash        VARCHAR(128) NOT NULL UNIQUE,
  expires_at        TIMESTAMPTZ  NOT NULL,
  revoked           BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS auth_otp_codes (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email             VARCHAR(255) NOT NULL,
  purpose           VARCHAR(40)  NOT NULL, -- REGISTRATION | EMAIL_LOGIN | PASSWORD_RESET
  code_hash         VARCHAR(128) NOT NULL,
  attempts          INTEGER      NOT NULL DEFAULT 0,
  expires_at        TIMESTAMPTZ  NOT NULL,
  consumed          BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_otp_email_purpose ON auth_otp_codes(email, purpose, created_at DESC);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id               UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme                 VARCHAR(16)  NOT NULL DEFAULT 'dark',
  default_timeframe     VARCHAR(16)  NOT NULL DEFAULT '1h',
  timezone              VARCHAR(64)  NOT NULL DEFAULT 'UTC',
  notify_in_app         BOOLEAN      NOT NULL DEFAULT TRUE,
  notify_email          BOOLEAN      NOT NULL DEFAULT TRUE,
  notify_webhook        BOOLEAN      NOT NULL DEFAULT FALSE,
  notify_sound          BOOLEAN      NOT NULL DEFAULT TRUE,
  alert_sound_volume    INTEGER      NOT NULL DEFAULT 70,
  webhook_url           VARCHAR(512) NOT NULL DEFAULT '',
  webhook_secret        VARCHAR(128) NOT NULL DEFAULT '',
  live_tick_simulation  BOOLEAN      NOT NULL DEFAULT TRUE,
  chart_visual_json     JSONB        NOT NULL DEFAULT '{}'::jsonb,
  updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- 2. Symbols & Candles (Plain Postgres B-Tree index for fast <15ms before-pagination up to 5000+ bars)
CREATE TABLE IF NOT EXISTS symbols (
  id                SERIAL PRIMARY KEY,
  symbol            VARCHAR(32)  NOT NULL UNIQUE,
  name              VARCHAR(160) NOT NULL,
  exchange          VARCHAR(64)  NOT NULL,
  asset_class       VARCHAR(32)  NOT NULL, -- INDEX | FOREX | CRYPTO | STOCK | COMMODITY
  sector            VARCHAR(80)  NOT NULL DEFAULT 'General',
  price_scale       INTEGER      NOT NULL DEFAULT 2,
  active            BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS candles (
  symbol_id         INTEGER      NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
  timeframe         VARCHAR(12)  NOT NULL,
  open_time         TIMESTAMPTZ  NOT NULL,
  open              DOUBLE PRECISION NOT NULL,
  high              DOUBLE PRECISION NOT NULL,
  low               DOUBLE PRECISION NOT NULL,
  close             DOUBLE PRECISION NOT NULL,
  volume            DOUBLE PRECISION NOT NULL DEFAULT 0,
  data_source       VARCHAR(32)  NOT NULL DEFAULT 'live',
  is_complete       BOOLEAN      NOT NULL DEFAULT TRUE,
  PRIMARY KEY (symbol_id, timeframe, open_time)
);
ALTER TABLE candles ADD COLUMN IF NOT EXISTS is_complete BOOLEAN NOT NULL DEFAULT TRUE;
CREATE INDEX IF NOT EXISTS idx_candles_sym_tf_time_desc
  ON candles (symbol_id, timeframe, open_time DESC);

-- 3. Watchlists
CREATE TABLE IF NOT EXISTS watchlists (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              VARCHAR(120) NOT NULL,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_watchlists_user ON watchlists(user_id);

CREATE TABLE IF NOT EXISTS watchlist_items (
  watchlist_id      UUID         NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
  symbol            VARCHAR(32)  NOT NULL,
  position          INTEGER      NOT NULL DEFAULT 0,
  PRIMARY KEY (watchlist_id, symbol)
);

-- 4. Drawings & Templates
CREATE TABLE IF NOT EXISTS chart_layouts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              VARCHAR(120) NOT NULL,
  auto_save         BOOLEAN      NOT NULL DEFAULT TRUE,
  data              JSONB        NOT NULL DEFAULT '{}'::jsonb,
  version           INTEGER      NOT NULL DEFAULT 1,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chart_layouts_user ON chart_layouts(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS layout_shares (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  layout_id         UUID         NOT NULL REFERENCES chart_layouts(id) ON DELETE CASCADE,
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token             VARCHAR(96)  NOT NULL UNIQUE,
  is_snapshot       BOOLEAN      NOT NULL DEFAULT FALSE,
  snapshot_data     JSONB,
  expires_at        TIMESTAMPTZ,
  revoked           BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_layout_shares_layout ON layout_shares(layout_id);

CREATE TABLE IF NOT EXISTS chart_drawings (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  layout_id         UUID         REFERENCES chart_layouts(id) ON DELETE SET NULL,
  symbol            VARCHAR(32)  NOT NULL,
  tool              VARCHAR(64)  NOT NULL,
  points            JSONB        NOT NULL,
  payload           JSONB        NOT NULL DEFAULT '{}'::jsonb,
  version           INTEGER      NOT NULL DEFAULT 1,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chart_drawings_user_sym ON chart_drawings(user_id, symbol);

CREATE TABLE IF NOT EXISTS drawing_templates (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID         REFERENCES users(id) ON DELETE CASCADE,
  tool_type           VARCHAR(64)  NOT NULL,
  category            VARCHAR(40)  NOT NULL DEFAULT 'lines',
  name                VARCHAR(120) NOT NULL,
  style               JSONB        NOT NULL DEFAULT '{}'::jsonb,
  is_system_default   BOOLEAN      NOT NULL DEFAULT FALSE,
  is_default_for_tool BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_drawing_templates_user ON drawing_templates(user_id, tool_type);

-- 5. Price Alerts & Notifications (with idempotency key for at-most-once email delivery)
CREATE TABLE IF NOT EXISTS price_alerts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol              VARCHAR(32)  NOT NULL,
  condition           VARCHAR(40)  NOT NULL,
  target_price        DOUBLE PRECISION NOT NULL,
  status              VARCHAR(24)  NOT NULL DEFAULT 'Active',
  notification_method JSONB        NOT NULL DEFAULT '["In-App"]'::jsonb,
  note                TEXT         NOT NULL DEFAULT '',
  expires_at          TIMESTAMPTZ  NOT NULL,
  triggered_at        TIMESTAMPTZ,
  last_price          DOUBLE PRECISION,
  last_checked_at     TIMESTAMPTZ,
  version             INTEGER      NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
ALTER TABLE price_alerts ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_price_alerts_active_sym ON price_alerts(status, symbol);
CREATE INDEX IF NOT EXISTS idx_price_alerts_user ON price_alerts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_id            UUID         REFERENCES price_alerts(id) ON DELETE SET NULL,
  idempotency_key     VARCHAR(160) UNIQUE,
  channel             VARCHAR(24)  NOT NULL, -- IN_APP | EMAIL | WEBHOOK
  message             TEXT         NOT NULL,
  delivery_status     VARCHAR(24)  NOT NULL DEFAULT 'SENT', -- PENDING | SENT | FAILED | SKIPPED
  failure_reason      TEXT,
  retry_count         INTEGER      NOT NULL DEFAULT 0,
  max_retries         INTEGER      NOT NULL DEFAULT 5,
  next_retry_at       TIMESTAMPTZ,
  recipient_email     VARCHAR(255),
  email_subject       TEXT,
  email_text          TEXT,
  email_html          TEXT,
  retry_claimed_at    TIMESTAMPTZ,
  sent_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  read_at             TIMESTAMPTZ
);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS max_retries INTEGER NOT NULL DEFAULT 5;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(255);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_subject TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_text TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS email_html TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS retry_claimed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_notifications_user_sent ON notifications(user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_email_retry
  ON notifications (next_retry_at ASC)
  WHERE channel = 'EMAIL' AND delivery_status = 'PENDING' AND next_retry_at IS NOT NULL;

-- 6. News & Economic Calendar
CREATE TABLE IF NOT EXISTS news_articles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id         VARCHAR(160) UNIQUE,
  title               TEXT         NOT NULL,
  summary             TEXT         NOT NULL DEFAULT '',
  source              VARCHAR(120) NOT NULL DEFAULT 'Kestrel Wire',
  category            VARCHAR(40)  NOT NULL DEFAULT 'Markets',
  related_symbols     JSONB        NOT NULL DEFAULT '[]'::jsonb,
  url                 TEXT,
  image_url           TEXT,
  sentiment           VARCHAR(24)  NOT NULL DEFAULT 'Neutral',
  published_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_news_published ON news_articles(published_at DESC);

CREATE TABLE IF NOT EXISTS economic_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key        VARCHAR(160) UNIQUE,
  event_time          TIMESTAMPTZ  NOT NULL,
  country             VARCHAR(32)  NOT NULL,
  currency            VARCHAR(16)  NOT NULL,
  event_name          VARCHAR(220) NOT NULL,
  impact              VARCHAR(16)  NOT NULL DEFAULT 'Medium',
  previous            VARCHAR(40)  NOT NULL DEFAULT '',
  forecast            VARCHAR(40)  NOT NULL DEFAULT '',
  actual              VARCHAR(40)  NOT NULL DEFAULT '',
  description         TEXT         NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_econ_events_time ON economic_events(event_time ASC);

-- 6b. Phase 2 Tables: Portfolio Ledger, Screener Presets, Admin Audit Log, Chart Performance Analytics
CREATE TABLE IF NOT EXISTS portfolio_transactions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID             NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_type        VARCHAR(24)      NOT NULL DEFAULT 'Simulated', -- Simulated | Real
  symbol              VARCHAR(32)      NOT NULL DEFAULT 'USD',
  side                VARCHAR(24)      NOT NULL, -- Buy | Sell | Deposit | Dividend
  quantity            DOUBLE PRECISION NOT NULL DEFAULT 0,
  price               DOUBLE PRECISION NOT NULL DEFAULT 1,
  total_usd           DOUBLE PRECISION NOT NULL,
  fee_usd             DOUBLE PRECISION NOT NULL DEFAULT 0,
  idempotency_key     VARCHAR(160)     UNIQUE,
  executed_at         TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_portfolio_tx_user_time
  ON portfolio_transactions (user_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS portfolio_allocation_targets (
  user_id             UUID             NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_type        VARCHAR(24)      NOT NULL DEFAULT 'Simulated',
  symbol              VARCHAR(32)      NOT NULL,
  target_pct          DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at          TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, account_type, symbol)
);

CREATE TABLE IF NOT EXISTS screener_presets (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID             NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                VARCHAR(120)     NOT NULL,
  filters             JSONB            NOT NULL DEFAULT '{}'::jsonb,
  created_at          TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_screener_presets_user ON screener_presets(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id       UUID             NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action              VARCHAR(80)      NOT NULL,
  target_type         VARCHAR(64)      NOT NULL,
  target_id           VARCHAR(128)     NOT NULL,
  details             JSONB,
  request_ip          VARCHAR(64),
  created_at          TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS chart_perf_hourly (
  bucket                    TIMESTAMPTZ      NOT NULL,
  symbol                    VARCHAR(32)      NOT NULL,
  timeframe                 VARCHAR(12)      NOT NULL,
  perf_mode                 VARCHAR(24)      NOT NULL,
  build_version             VARCHAR(32)      NOT NULL,
  sample_count              INTEGER          NOT NULL DEFAULT 0,
  sample_rate_sum           DOUBLE PRECISION NOT NULL DEFAULT 0,
  api_request_count         INTEGER          NOT NULL DEFAULT 0,
  cache_hit_count           INTEGER          NOT NULL DEFAULT 0,
  cache_miss_count          INTEGER          NOT NULL DEFAULT 0,
  cold_start_count          INTEGER          NOT NULL DEFAULT 0,
  compact_count             INTEGER          NOT NULL DEFAULT 0,
  transfer_bytes_sum        BIGINT           NOT NULL DEFAULT 0,
  decoded_bytes_sum         BIGINT           NOT NULL DEFAULT 0,
  api_error_count           INTEGER          NOT NULL DEFAULT 0,
  api_aborted_count         INTEGER          NOT NULL DEFAULT 0,
  ws_reconnect_count        INTEGER          NOT NULL DEFAULT 0,
  ws_subs_sum               DOUBLE PRECISION NOT NULL DEFAULT 0,
  ws_subs_samples           INTEGER          NOT NULL DEFAULT 0,
  ws_msgs_sum               DOUBLE PRECISION NOT NULL DEFAULT 0,
  ws_msgs_samples           INTEGER          NOT NULL DEFAULT 0,
  js_heap_max_mb            DOUBLE PRECISION,
  first_paint_bins          JSONB            NOT NULL DEFAULT '{}'::jsonb,
  first_candles_bins        JSONB            NOT NULL DEFAULT '{}'::jsonb,
  api_duration_bins         JSONB            NOT NULL DEFAULT '{}'::jsonb,
  cold_start_refresh_bins   JSONB            NOT NULL DEFAULT '{}'::jsonb,
  react_commits_bins        JSONB            NOT NULL DEFAULT '{}'::jsonb,
  platform_commits_bins     JSONB            NOT NULL DEFAULT '{}'::jsonb,
  ws_msgs_bins              JSONB            NOT NULL DEFAULT '{}'::jsonb,
  js_heap_bins              JSONB            NOT NULL DEFAULT '{}'::jsonb,
  updated_at                TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  PRIMARY KEY (bucket, symbol, timeframe, perf_mode, build_version)
);
CREATE INDEX IF NOT EXISTS idx_chart_perf_bucket_sym_tf
  ON chart_perf_hourly (bucket, symbol, timeframe);

-- 7. Seed 30 Instruments (5-decimal FX scale matching V4 + V10 + V19)
INSERT INTO symbols (symbol, name, exchange, asset_class, sector, price_scale, active) VALUES
  ('SPX',     'S&P 500 Index',                  'CME / CBOE', 'INDEX',     'US Large Cap',       2, TRUE),
  ('NDX',     'Nasdaq 100 Index',               'NASDAQ',     'INDEX',     'US Tech & Growth',   2, TRUE),
  ('DJI',     'Dow Jones Industrial',           'NYSE / CBOT','INDEX',     'US Blue Chip',       2, TRUE),
  ('DAX',     'Germany 40 Performance',         'XETRA',      'INDEX',     'European Equities',  2, TRUE),
  ('FTSE',    'UK 100 Index',                   'LSE',        'INDEX',     'UK Large Cap',       2, TRUE),
  ('EUR/USD', 'Euro / US Dollar',               'FX Spot',    'FOREX',     'G10 Major',          5, TRUE),
  ('GBP/USD', 'British Pound / US Dollar',      'FX Spot',    'FOREX',     'G10 Major',          5, TRUE),
  ('USD/JPY', 'US Dollar / Japanese Yen',       'FX Spot',    'FOREX',     'G10 Major',          3, TRUE),
  ('AUD/USD', 'Australian Dollar / US Dollar',  'FX Spot',    'FOREX',     'Commodity FX',       5, TRUE),
  ('USD/CHF', 'US Dollar / Swiss Franc',        'FX Spot',    'FOREX',     'G10 Safe Haven',     5, TRUE),
  ('GBP/JPY', 'British Pound / Japanese Yen',   'FX Spot',    'FOREX',     'G10 Cross',          3, TRUE),
  ('EUR/CAD', 'Euro / Canadian Dollar',         'FX Spot',    'FOREX',     'G10 Cross',          5, TRUE),
  ('NZD/USD', 'New Zealand Dollar / US Dollar', 'FX Spot',    'FOREX',     'Commodity FX',       5, TRUE),
  ('USD/ZAR', 'US Dollar / South African Rand', 'FX Spot',    'FOREX',     'EM FX',              5, TRUE),
  ('BTC/USD', 'Bitcoin / US Dollar',            'BINANCE',    'CRYPTO',    'Layer 1',            2, TRUE),
  ('ETH/USD', 'Ethereum / US Dollar',           'BINANCE',    'CRYPTO',    'Smart Contracts',    2, TRUE),
  ('SOL/USD', 'Solana / US Dollar',             'BINANCE',    'CRYPTO',    'Layer 1',            2, TRUE),
  ('XRP/USD', 'Ripple / US Dollar',             'BINANCE',    'CRYPTO',    'Payments',           4, TRUE),
  ('AVAX/USD','Avalanche / US Dollar',          'BINANCE',    'CRYPTO',    'Layer 1',            2, TRUE),
  ('NVDA',    'NVIDIA Corporation',             'NASDAQ',     'STOCK',     'Semiconductors',     2, TRUE),
  ('AAPL',    'Apple Inc.',                     'NASDAQ',     'STOCK',     'Consumer Tech',      2, TRUE),
  ('MSFT',    'Microsoft Corporation',          'NASDAQ',     'STOCK',     'Enterprise Cloud',   2, TRUE),
  ('TSLA',    'Tesla, Inc.',                    'NASDAQ',     'STOCK',     'Automotive / EV',    2, TRUE),
  ('AMZN',    'Amazon.com, Inc.',               'NASDAQ',     'STOCK',     'Cloud & Retail',     2, TRUE),
  ('META',    'Meta Platforms, Inc.',           'NASDAQ',     'STOCK',     'Digital Media',      2, TRUE),
  ('XAU/USD', 'Gold Spot / US Dollar',          'COMEX / LBMA','COMMODITY','Precious Metals',    2, TRUE),
  ('XAG/USD', 'Silver Spot / US Dollar',        'COMEX / LBMA','COMMODITY','Precious Metals',    2, TRUE),
  ('WTI',     'WTI Crude Oil Futures',          'NYMEX',      'COMMODITY', 'Energy',             2, TRUE),
  ('BRENT',   'Brent Crude Oil Futures',        'ICE Futures','COMMODITY', 'Energy',             2, TRUE),
  ('NGAS',    'Henry Hub Natural Gas',          'NYMEX',      'COMMODITY', 'Energy',             3, TRUE)
ON CONFLICT (symbol) DO NOTHING;

-- 8. Seed System Default Drawing Templates
INSERT INTO drawing_templates (id, user_id, tool_type, category, name, style, is_system_default, is_default_for_tool) VALUES
  ('10000000-0000-0000-0000-000000000001', NULL, 'trendline', 'lines', 'Standard Trendline', '{"color":"#2962FF","lineWidth":1.5,"lineStyle":"solid","opacity":1,"extendLeft":false,"extendRight":false}'::jsonb, TRUE, TRUE),
  ('10000000-0000-0000-0000-000000000002', NULL, 'trendline', 'lines', 'Gold Resistance Line', '{"color":"#F0B90B","lineWidth":3,"lineStyle":"dashed","opacity":0.95,"extendLeft":false,"extendRight":true}'::jsonb, TRUE, FALSE),
  ('10000000-0000-0000-0000-000000000003', NULL, 'horizontal', 'lines', 'Institutional Support Level', '{"color":"#089981","lineWidth":2,"lineStyle":"dashed","opacity":0.9}'::jsonb, TRUE, TRUE),
  ('10000000-0000-0000-0000-000000000004', NULL, 'rectangle', 'shapes', 'Supply / Demand Zone', '{"color":"#2962FF","fillColor":"#2962FF","fillOpacity":0.16,"lineWidth":1.5,"lineStyle":"solid","opacity":1}'::jsonb, TRUE, TRUE),
  ('10000000-0000-0000-0000-000000000005', NULL, 'fibonacci', 'fibonacci', 'Golden Pocket Retracement', '{"color":"#F0B90B","lineWidth":1.5,"lineStyle":"solid","opacity":0.95,"showLabels":true}'::jsonb, TRUE, TRUE),
  ('10000000-0000-0000-0000-000000000006', NULL, 'long_position', 'forecasting', 'Institutional Long Setup', '{"color":"#089981","lineWidth":1.5,"lineStyle":"solid","opacity":0.9}'::jsonb, TRUE, TRUE),
  ('10000000-0000-0000-0000-000000000007', NULL, 'short_position', 'forecasting', 'Institutional Short Setup', '{"color":"#F23645","lineWidth":1.5,"lineStyle":"solid","opacity":0.9}'::jsonb, TRUE, TRUE),
  ('10000000-0000-0000-0000-000000000008', NULL, 'parallel_channel', 'channels', 'Trend Channel', '{"color":"#2962FF","fillColor":"#2962FF","fillOpacity":0.1,"lineWidth":1.5,"lineStyle":"solid","opacity":1}'::jsonb, TRUE, TRUE)
ON CONFLICT (id) DO NOTHING;
