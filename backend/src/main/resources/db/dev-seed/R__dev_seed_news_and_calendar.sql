-- DEV-ONLY repeatable seed migration (loaded solely via application-dev.yml, never in prod).
-- Uses Flyway repeatable prefix (R__) so it can never clash with future versioned V{n}__ prod migrations.

INSERT INTO news_articles (id, title, summary, content, category, source, author, published_at, read_time, image_url, sentiment) VALUES
(
    '20000000-0000-0000-0000-000000000001',
    'Federal Reserve Minutes Signal Measured Rate Path Amid Resilient Services Inflation',
    'Policymakers emphasized data dependency into Q1 while acknowledging balanced labor market cooling across major US sectors.',
    '["Federal Open Market Committee participants noted that upside risks to core services inflation have moderated compared with the first half of the year, though several governors favored a gradual pace of policy normalization.","Treasury yields steadied following the release, with the 10-year benchmark holding near 4.26% while USD/JPY retreated toward 153.84 as rate differentials narrowed modestly.","Institutional fixed-income desks continue to price roughly 50 basis points of cumulative easing over the next four meetings, leaving upcoming PCE and non-farm payroll prints as key catalysts for G10 FX volatility."]'::jsonb,
    'Forex',
    'Kestrel Institutional Wire',
    'Claire Vance, Macro Desk',
    '2026-11-25T09:42:00Z',
    '4 min read',
    NULL,
    'NEUTRAL'
),
(
    '20000000-0000-0000-0000-000000000002',
    'Semiconductor Equipment Orders Accelerate as Hyperscaler Capex Forecasts Expand',
    'Foundry utilization and advanced packaging lead times point to sustained data-center silicon demand heading into 2027.',
    '["Leading semiconductor equities outperformed the broader Nasdaq 100 on heavy institutional volume, led by a 4.07% advance in NVIDIA shares above $141.90.","Supply-chain channel checks across Taiwan and South Korea indicate CoWoS packaging capacity allocations remain fully subscribed through the third quarter of next year.","Analysts note that gross margin stability across AI accelerator vendors continues to anchor forward earnings revisions for the SOX and NDX benchmarks."]'::jsonb,
    'Stocks',
    'Equities Research Desk',
    'Marcus Chen, Senior Tech Analyst',
    '2026-11-25T09:18:00Z',
    '3 min read',
    NULL,
    'BULLISH'
),
(
    '20000000-0000-0000-0000-000000000003',
    'Spot Gold Reclaims $2,630 Resistance on Sovereign Reserve Accumulation and Softer Yields',
    'Central bank bullion purchases and lower real yields lifted precious metals while WTI crude slipped below $69/bbl.',
    '["Spot gold (XAU/USD) climbed 0.86% to $2,634.80/oz during London-New York overlap, finding technical support at its 50-day exponential moving average.","In energy markets, WTI crude dropped 2.05% to $68.74 as traders digested higher-than-anticipated refinery inventory builds and easing geopolitical risk premia.","Silver tracked gold higher (+1.38% to $30.84), keeping the gold-to-silver ratio steady near 85.4 ahead of tomorrow''s US durable goods release."]'::jsonb,
    'Commodities',
    'Commodities & Metals Wire',
    'Henrik Lindqvist',
    '2026-11-25T09:00:00Z',
    '4 min read',
    NULL,
    'BULLISH'
),
(
    '20000000-0000-0000-0000-000000000004',
    'Bitcoin Approaches $95,000 Handle as Spot ETF Net Inflows Extend Five-Day Streak',
    'Ethereum and Solana post 3%+ gains while derivatives funding rates remain orderly relative to March peaks.',
    '["Bitcoin advanced 2.88% to $94,280 on $42.8B in 24-hour spot turnover, narrowing the distance to key psychological resistance at $95,000.","Perpetual futures open interest climbed modestly while annualized funding stayed below 18%, suggesting spot-driven accumulation rather than excessive retail leverage.","ETH/USD (+3.46%) and SOL/USD (+3.76%) led major Layer-1 rotation as institutional custody inflows broadened beyond Bitcoin."]'::jsonb,
    'Crypto',
    'Digital Asset Desk',
    'Elena Rostova',
    '2026-11-25T08:00:00Z',
    '3 min read',
    NULL,
    'BULLISH'
),
(
    '20000000-0000-0000-0000-000000000005',
    'Eurozone Industrial PMI Stabilization Offers Tentative Floor for EUR/USD Near 1.0500',
    'Services activity slowed modestly in Germany and France, though export order sub-indices ticked higher.',
    '["EUR/USD edged up 0.27% to 1.0542 after finding bids near the 1.0496 intraday low, aided by modest compression in transatlantic 2-year swap spreads.","Options desks reported balanced gamma positioning between 1.0500 and 1.0600 ahead of Friday''s flash Eurozone HICP inflation estimate."]'::jsonb,
    'Forex',
    'European FX Briefing',
    'Lukas Weber',
    '2026-11-25T07:00:00Z',
    '2 min read',
    NULL,
    'NEUTRAL'
),
(
    '20000000-0000-0000-0000-000000000006',
    'Natural Gas Jumps 4.2% as Early Winter Heating Degree Forecasts Tighten Storage Outlook',
    'Updated 14-day North American meteorological models point to colder temperatures across Midwest demand hubs.',
    '["Henry Hub front-month natural gas rallied 4.25% to $3.384/MMBtu, marking its highest close in four weeks as withdrawal projections were revised upward.","LNG feedgas demand remained near seasonal records above 13.8 Bcf/d, amplifying sensitivity to domestic weather revisions."]'::jsonb,
    'Commodities',
    'Energy Analytics Wire',
    'Daniel Brooks',
    '2026-11-25T05:00:00Z',
    '2 min read',
    NULL,
    'BULLISH'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO news_article_symbols (article_id, symbol_id)
SELECT v.article_id::uuid, s.id
FROM (VALUES
    ('20000000-0000-0000-0000-000000000001', 'EUR/USD'),
    ('20000000-0000-0000-0000-000000000001', 'USD/JPY'),
    ('20000000-0000-0000-0000-000000000001', 'SPX'),
    ('20000000-0000-0000-0000-000000000002', 'NVDA'),
    ('20000000-0000-0000-0000-000000000002', 'NDX'),
    ('20000000-0000-0000-0000-000000000002', 'MSFT'),
    ('20000000-0000-0000-0000-000000000003', 'XAU/USD'),
    ('20000000-0000-0000-0000-000000000003', 'XAG/USD'),
    ('20000000-0000-0000-0000-000000000003', 'WTI'),
    ('20000000-0000-0000-0000-000000000004', 'BTC/USD'),
    ('20000000-0000-0000-0000-000000000004', 'ETH/USD'),
    ('20000000-0000-0000-0000-000000000004', 'SOL/USD'),
    ('20000000-0000-0000-0000-000000000005', 'EUR/USD'),
    ('20000000-0000-0000-0000-000000000005', 'DAX'),
    ('20000000-0000-0000-0000-000000000005', 'GBP/USD'),
    ('20000000-0000-0000-0000-000000000006', 'NGAS'),
    ('20000000-0000-0000-0000-000000000006', 'WTI'),
    ('20000000-0000-0000-0000-000000000006', 'BRENT')
) AS v(article_id, sym)
JOIN symbols s ON s.symbol = v.sym
ON CONFLICT DO NOTHING;

INSERT INTO economic_events (id, event_date, event_time, scheduled_at, country, currency, event, impact, previous, forecast, actual, surprise, description) VALUES
('30000000-0000-0000-0000-000000000001', '2026-11-25', '13:30 UTC', '2026-11-25T13:30:00Z', 'United States',  'USD', 'Core PCE Price Index (MoM)',        'HIGH',   '0.2%',   '0.3%',    '0.3%',   'INLINE',   'Federal Reserve preferred gauge of consumer inflation excluding volatile food and energy components.'),
('30000000-0000-0000-0000-000000000002', '2026-11-25', '13:30 UTC', '2026-11-25T13:30:00Z', 'United States',  'USD', 'GDP Annualized (QoQ) Second Est.',  'HIGH',   '3.0%',   '2.8%',    '2.9%',   'POSITIVE', 'Broadest measure of US economic activity tracking annualized quarterly output growth.'),
('30000000-0000-0000-0000-000000000003', '2026-11-25', '15:00 UTC', '2026-11-25T15:00:00Z', 'United States',  'USD', 'Pending Home Sales (MoM)',          'MEDIUM', '1.4%',   '0.8%',    '1.1%',   'POSITIVE', 'Leading housing indicator measuring signed contracts for existing single-family homes.'),
('30000000-0000-0000-0000-000000000004', '2026-11-25', '15:30 UTC', '2026-11-25T15:30:00Z', 'United States',  'USD', 'EIA Crude Oil Inventories',         'MEDIUM', '0.545M', '-0.600M', '1.840M', 'NEGATIVE', 'Weekly change in commercial US crude oil barrels held in inventory by domestic firms.'),
('30000000-0000-0000-0000-000000000005', '2026-11-25', '23:50 UTC', '2026-11-25T23:50:00Z', 'Japan',          'JPY', 'Tokyo Core CPI (YoY)',              'HIGH',   '1.8%',   '2.1%',    '—',      NULL,       'Early regional inflation benchmark closely watched by the Bank of Japan for policy timing.'),
('30000000-0000-0000-0000-000000000006', '2026-11-26', '10:00 UTC', '2026-11-26T10:00:00Z', 'Eurozone',       'EUR', 'Harmonized CPI Flash (YoY)',        'HIGH',   '2.0%',   '2.3%',    '—',      NULL,       'Preliminary Eurozone consumer price inflation estimate used by ECB Governing Council.'),
('30000000-0000-0000-0000-000000000007', '2026-11-26', '09:30 UTC', '2026-11-26T09:30:00Z', 'United Kingdom', 'GBP', 'Mortgage Approvals',                'LOW',    '65.6K',  '64.5K',   '—',      NULL,       'Bank of England monthly tally of new residential mortgage approvals.'),
('30000000-0000-0000-0000-000000000008', '2026-11-26', '13:30 UTC', '2026-11-26T13:30:00Z', 'United States',  'USD', 'Initial Jobless Claims',            'MEDIUM', '213K',   '217K',    '—',      NULL,       'Weekly count of individuals filing for unemployment insurance for the first time.'),
('30000000-0000-0000-0000-000000000009', '2026-11-27', '02:30 UTC', '2026-11-27T02:30:00Z', 'Australia',      'AUD', 'Private Capital Expenditure (QoQ)', 'LOW',    '-2.2%',  '0.9%',    '—',      NULL,       'Quarterly survey of actual and expected capital expenditure by Australian private businesses.')
ON CONFLICT (id) DO NOTHING;
