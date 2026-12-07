-- TimescaleDB extension, instruments catalog, and OHLCV candles hypertable

CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE symbols (
    id          BIGSERIAL PRIMARY KEY,
    symbol      VARCHAR(32)  NOT NULL UNIQUE,
    name        VARCHAR(150) NOT NULL,
    exchange    VARCHAR(80)  NOT NULL,
    asset_class VARCHAR(20)  NOT NULL CHECK (asset_class IN ('INDEX', 'FOREX', 'CRYPTO', 'STOCK', 'COMMODITY')),
    sector      VARCHAR(100) NOT NULL,
    price_scale INT          NOT NULL DEFAULT 2 CHECK (price_scale BETWEEN 0 AND 8),
    active      BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_symbols_exchange_symbol UNIQUE (exchange, symbol)
);

CREATE INDEX idx_symbols_asset_class_active ON symbols (asset_class, active);

CREATE TABLE candles (
    symbol_id BIGINT         NOT NULL REFERENCES symbols (id) ON DELETE CASCADE,
    timeframe VARCHAR(8)     NOT NULL CHECK (timeframe IN ('1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M')),
    open_time TIMESTAMPTZ    NOT NULL,
    open      NUMERIC(24, 8) NOT NULL,
    high      NUMERIC(24, 8) NOT NULL,
    low       NUMERIC(24, 8) NOT NULL,
    close     NUMERIC(24, 8) NOT NULL,
    volume    NUMERIC(30, 8) NOT NULL DEFAULT 0,
    PRIMARY KEY (symbol_id, timeframe, open_time),
    CONSTRAINT chk_candles_high_gte_low CHECK (high >= low),
    CONSTRAINT chk_candles_volume_non_negative CHECK (volume >= 0)
);

SELECT create_hypertable(
    'candles',
    'open_time',
    chunk_time_interval => INTERVAL '7 days',
    if_not_exists => TRUE
);

ALTER TABLE candles SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'symbol_id, timeframe',
    timescaledb.compress_orderby = 'open_time DESC'
);

SELECT add_compression_policy('candles', INTERVAL '30 days', if_not_exists => TRUE);
