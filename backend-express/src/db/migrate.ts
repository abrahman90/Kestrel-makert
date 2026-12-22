import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool, query } from './pool.js';
import { config } from '../config.js';
import { SCHEMA_SQL } from './schemaSql.js';

export async function runMigrations(): Promise<void> {
  await pool.query(SCHEMA_SQL);

  // Clean up any previously polluted simulated bars when running in live mode
  if (config.marketData.mode !== 'simulated') {
    await query(`DELETE FROM candles WHERE data_source = 'simulated'`).catch(() => {});
  }

  // Strip closed-market weekend bars (Fri 17:00 NY -> Sun 17:00 NY) for non-Crypto assets
  // so Forex/Metals/Indices charts match TradingView without flat 48-hour weekend plateaus
  await query(
    `DELETE FROM candles c
     USING symbols s
     WHERE c.symbol_id = s.id
       AND UPPER(s.asset_class) <> 'CRYPTO'
       AND (
         (
           c.timeframe IN ('1m', '5m', '15m', '30m', '1h', '4h')
           AND (
             (EXTRACT(DOW FROM c.open_time AT TIME ZONE 'America/New_York') = 5
               AND EXTRACT(HOUR FROM c.open_time AT TIME ZONE 'America/New_York') >= 17)
             OR EXTRACT(DOW FROM c.open_time AT TIME ZONE 'America/New_York') = 6
             OR (EXTRACT(DOW FROM c.open_time AT TIME ZONE 'America/New_York') = 0
               AND EXTRACT(HOUR FROM c.open_time AT TIME ZONE 'America/New_York') < 17)
           )
         )
         OR (
           c.timeframe = '1D'
           AND EXTRACT(DOW FROM c.open_time AT TIME ZONE 'America/New_York') = 6
         )
       )`
  ).catch(() => {});

  // Bootstrap admin user if configured via env vars
  if (config.adminEmail && config.adminPassword) {
    const email = config.adminEmail.toLowerCase();
    const existing = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length === 0) {
      const hash = await bcrypt.hash(config.adminPassword, 10);
      const inserted = await query<{ id: string }>(
        `INSERT INTO users (email, password_hash, full_name, role_title, role, enabled, email_verified, account_status, plan_tier)
         VALUES ($1, $2, $3, 'Administrator', 'ADMIN', TRUE, TRUE, 'ACTIVE', 'PRO')
         RETURNING id`,
        [email, hash, config.adminFullName]
      );
      const userId = inserted.rows[0].id;
      await query('INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
      await ensureDefaultWatchlist(userId);
      console.log(`[migrate] Bootstrapped admin user: ${email}`);
    }
  }
}

export async function ensureDefaultWatchlist(userId: string): Promise<void> {
  const existing = await query<{ id: string }>(
    'SELECT id FROM watchlists WHERE user_id = $1 LIMIT 1',
    [userId]
  );
  if (existing.rows.length > 0) return;

  const wl = await query<{ id: string }>(
    'INSERT INTO watchlists (user_id, name) VALUES ($1, $2) RETURNING id',
    [userId, 'Primary Watchlist']
  );
  const wlId = wl.rows[0].id;
  const defaults = [
    'EUR/USD',
    'GBP/USD',
    'GBP/JPY',
    'EUR/CAD',
    'USD/JPY',
    'USD/ZAR',
    'XAU/USD',
    'BTC/USD',
    'ETH/USD',
    'NVDA',
    'SPX',
  ];
  for (let i = 0; i < defaults.length; i++) {
    await query(
      'INSERT INTO watchlist_items (watchlist_id, symbol, position) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [wlId, defaults[i], i]
    );
  }
}

// Allow running directly via `npm run migrate`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then(() => {
      console.log('[migrate] Database schema & seed complete.');
      return pool.end();
    })
    .catch((err) => {
      console.error('[migrate] Failed:', err);
      process.exit(1);
    });
}
