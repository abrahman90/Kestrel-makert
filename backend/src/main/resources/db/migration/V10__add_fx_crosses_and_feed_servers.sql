-- Add popular FX crosses (matching TradingView FX watchlist) and update feed/server labels
-- so Forex pairs display OANDA and live Crypto pairs display BINANCE.

UPDATE symbols
SET exchange = 'OANDA'
WHERE asset_class = 'FOREX' AND exchange = 'FX Spot';

UPDATE symbols
SET exchange = 'BINANCE'
WHERE asset_class = 'CRYPTO' AND symbol IN ('BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD', 'AVAX/USD');

INSERT INTO symbols (symbol, name, exchange, asset_class, sector, price_scale, active) VALUES
    ('GBP/JPY', 'British Pound / Japanese Yen',      'OANDA', 'FOREX', 'G10 Cross',     3, TRUE),
    ('EUR/CAD', 'Euro / Canadian Dollar',            'OANDA', 'FOREX', 'G10 Cross',     4, TRUE),
    ('NZD/USD', 'New Zealand Dollar / US Dollar',    'OANDA', 'FOREX', 'Commodity FX',  4, TRUE),
    ('USD/ZAR', 'US Dollar / South African Rand',    'OANDA', 'FOREX', 'EM FX',         4, TRUE)
ON CONFLICT (symbol) DO UPDATE SET exchange = EXCLUDED.exchange;
