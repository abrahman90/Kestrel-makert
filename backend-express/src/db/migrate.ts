import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool, query } from './pool.js';
import { config } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function readSchemaSql(): Promise<string> {
  // Primary static URL so @vercel/nft automatically traces and bundles dist/db/schema.sql
  try {
    return await fs.readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  } catch {
    // fall through to path fallbacks
  }
  const candidates = [
    path.join(__dirname, 'schema.sql'),
    path.join(process.cwd(), 'dist', 'db', 'schema.sql'),
    path.join(process.cwd(), 'src', 'db', 'schema.sql'),
  ];
  for (const candidate of candidates) {
    try {
      return await fs.readFile(candidate, 'utf8');
    } catch {
      // try next path
    }
  }
  throw new Error(`Could not locate schema.sql in: ${candidates.join(', ')}`);
}

export async function runMigrations(): Promise<void> {
  const sql = await readSchemaSql();
  await pool.query(sql);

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
