-- Replace misleading OANDA exchange label on Forex symbols with the neutral label 'FX Spot'
-- because live Forex market data is sourced from Twelve Data rather than OANDA.

UPDATE symbols
SET exchange = 'FX Spot'
WHERE asset_class = 'FOREX' AND UPPER(exchange) = 'OANDA';
