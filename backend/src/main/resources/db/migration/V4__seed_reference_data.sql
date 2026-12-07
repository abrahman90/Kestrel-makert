-- Reference data ONLY: 26 instruments (exact match to src/data/mockMarketData.ts)
-- and 8 built-in system drawing templates (exact match to src/data/drawingTemplatesCatalog.ts).

INSERT INTO symbols (symbol, name, exchange, asset_class, sector, price_scale, active) VALUES
    -- Indices (5)
    ('SPX',      'S&P 500 Index',               'CME / CBOE',      'INDEX',     'US Large Cap',       2, TRUE),
    ('NDX',      'Nasdaq 100 Index',            'NASDAQ',          'INDEX',     'US Tech & Growth',   2, TRUE),
    ('DJI',      'Dow Jones Industrial',        'NYSE / CBOT',     'INDEX',     'US Blue Chip',       2, TRUE),
    ('DAX',      'Germany 40 Performance',      'XETRA',           'INDEX',     'European Equities',  2, TRUE),
    ('FTSE',     'UK 100 Index',                'LSE',             'INDEX',     'UK Large Cap',       2, TRUE),

    -- Forex (5)
    ('EUR/USD',  'Euro / US Dollar',            'FX Spot',         'FOREX',     'G10 Major',          4, TRUE),
    ('GBP/USD',  'British Pound / US Dollar',   'FX Spot',         'FOREX',     'G10 Major',          4, TRUE),
    ('USD/JPY',  'US Dollar / Japanese Yen',    'FX Spot',         'FOREX',     'G10 Major',          2, TRUE),
    ('AUD/USD',  'Australian Dollar / US Dollar','FX Spot',        'FOREX',     'Commodity FX',       4, TRUE),
    ('USD/CHF',  'US Dollar / Swiss Franc',     'FX Spot',         'FOREX',     'G10 Safe Haven',     4, TRUE),

    -- Crypto (5)
    ('BTC/USD',  'Bitcoin / US Dollar',         'Coinbase / Spot', 'CRYPTO',    'Layer 1',            2, TRUE),
    ('ETH/USD',  'Ethereum / US Dollar',        'Coinbase / Spot', 'CRYPTO',    'Smart Contracts',    2, TRUE),
    ('SOL/USD',  'Solana / US Dollar',          'Kraken / Spot',   'CRYPTO',    'Layer 1',            2, TRUE),
    ('XRP/USD',  'Ripple / US Dollar',          'Bitstamp',        'CRYPTO',    'Payments',           4, TRUE),
    ('AVAX/USD', 'Avalanche / US Dollar',       'Coinbase',        'CRYPTO',    'Layer 1',            2, TRUE),

    -- Stocks (6)
    ('NVDA',     'NVIDIA Corporation',          'NASDAQ',          'STOCK',     'Semiconductors',     2, TRUE),
    ('AAPL',     'Apple Inc.',                  'NASDAQ',          'STOCK',     'Consumer Tech',      2, TRUE),
    ('MSFT',     'Microsoft Corporation',       'NASDAQ',          'STOCK',     'Enterprise Cloud',   2, TRUE),
    ('TSLA',     'Tesla, Inc.',                 'NASDAQ',          'STOCK',     'Automotive / EV',    2, TRUE),
    ('AMZN',     'Amazon.com, Inc.',            'NASDAQ',          'STOCK',     'Cloud & Retail',     2, TRUE),
    ('META',     'Meta Platforms, Inc.',        'NASDAQ',          'STOCK',     'Digital Media',      2, TRUE),

    -- Commodities (5)
    ('XAU/USD',  'Gold Spot / US Dollar',       'COMEX / LBMA',    'COMMODITY', 'Precious Metals',    2, TRUE),
    ('XAG/USD',  'Silver Spot / US Dollar',     'COMEX / LBMA',    'COMMODITY', 'Precious Metals',    2, TRUE),
    ('WTI',      'WTI Crude Oil Futures',       'NYMEX',           'COMMODITY', 'Energy',             2, TRUE),
    ('BRENT',    'Brent Crude Oil Futures',     'ICE Futures',     'COMMODITY', 'Energy',             2, TRUE),
    ('NGAS',     'Henry Hub Natural Gas',       'NYMEX',           'COMMODITY', 'Energy',             3, TRUE)
ON CONFLICT (symbol) DO NOTHING;

-- 8 System Default Drawing Templates (user_id IS NULL, is_system_default = TRUE)
INSERT INTO drawing_templates (id, user_id, tool_type, category, name, style, is_system_default, is_default_for_tool, created_at, updated_at) VALUES
(
    '10000000-0000-0000-0000-000000000001',
    NULL,
    'trendline',
    'lines',
    'Standard Trendline',
    '{"color":"#2962FF","lineWidth":1.5,"lineStyle":"solid","opacity":1,"extendLeft":false,"extendRight":false}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000002',
    NULL,
    'trendline',
    'lines',
    'Gold Resistance Line',
    '{"color":"#F0B90B","lineWidth":3,"lineStyle":"dashed","opacity":0.95,"extendLeft":false,"extendRight":true}'::jsonb,
    TRUE,
    FALSE,
    '2026-01-12T00:00:00Z',
    '2026-01-12T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000003',
    NULL,
    'horizontal',
    'lines',
    'Institutional Support Level',
    '{"color":"#089981","lineWidth":2,"lineStyle":"dashed","opacity":0.9}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000004',
    NULL,
    'rectangle',
    'shapes',
    'Supply / Demand Zone',
    '{"color":"#2962FF","fillColor":"#2962FF","fillOpacity":0.16,"lineWidth":1.5,"lineStyle":"solid","opacity":1}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000005',
    NULL,
    'fibonacci',
    'fibonacci',
    'Golden Pocket Retracement',
    '{"color":"#F0B90B","lineWidth":1.5,"lineStyle":"solid","opacity":0.95,"showLabels":true,"fibLevels":[{"ratio":0,"enabled":true,"color":"#787B86"},{"ratio":0.236,"enabled":true,"color":"#F23645"},{"ratio":0.382,"enabled":true,"color":"#F0B90B"},{"ratio":0.5,"enabled":true,"color":"#089981"},{"ratio":0.618,"enabled":true,"color":"#2962FF"},{"ratio":0.786,"enabled":true,"color":"#26A69A"},{"ratio":1,"enabled":true,"color":"#787B86"}]}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000006',
    NULL,
    'long_position',
    'forecasting',
    'Institutional Long Setup',
    '{"color":"#089981","lineWidth":1.5,"lineStyle":"solid","opacity":0.9,"positionStyle":{"profitColor":"#089981","lossColor":"#F23645","entryColor":"#2962FF"}}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000007',
    NULL,
    'short_position',
    'forecasting',
    'Institutional Short Setup',
    '{"color":"#F23645","lineWidth":1.5,"lineStyle":"solid","opacity":0.9,"positionStyle":{"profitColor":"#089981","lossColor":"#F23645","entryColor":"#2962FF"}}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
),
(
    '10000000-0000-0000-0000-000000000008',
    NULL,
    'text',
    'annotations',
    'Clean Desk Annotation',
    '{"color":"#D1D4DC","textColor":"#D1D4DC","backgroundColor":"#1E222D","borderColor":"#2A2E39","fontFamily":"Plus Jakarta Sans","fontSize":12,"textAlign":"left","lineWidth":1.5,"lineStyle":"solid","opacity":1}'::jsonb,
    TRUE,
    TRUE,
    '2026-01-10T00:00:00Z',
    '2026-01-10T00:00:00Z'
)
ON CONFLICT (id) DO NOTHING;
