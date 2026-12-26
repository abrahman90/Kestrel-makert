import { Router } from 'express';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

export const newsRouter = Router();
export const calendarRouter = Router();

let lastNewsSyncAt: string | null = null;
let newsProviderState: 'ACTIVE' | 'DEGRADED' | 'DISABLED' | 'SEED' = config.marketData.finnhubApiKey
  ? 'ACTIVE'
  : config.marketData.mode === 'simulated'
    ? 'SEED'
    : 'DISABLED';

export function shouldSeedPlaceholderNewsAndCalendar(mode: string = config.marketData.mode): boolean {
  return mode.trim().toLowerCase() === 'simulated';
}

export async function syncFinnhubNewsIfConfigured(): Promise<{
  synced: boolean;
  fetched: number;
  inserted: number;
  providerState: string;
}> {
  if (!config.marketData.finnhubApiKey) {
    return { synced: false, fetched: 0, inserted: 0, providerState: newsProviderState };
  }
  try {
    const resp = await fetch(
      `https://finnhub.io/api/v1/news?category=general&token=${encodeURIComponent(config.marketData.finnhubApiKey)}`,
      { signal: AbortSignal.timeout(8_000) }
    );
    if (!resp.ok) {
      newsProviderState = 'DEGRADED';
      return { synced: false, fetched: 0, inserted: 0, providerState: newsProviderState };
    }
    const items = (await resp.json()) as Array<{
      id?: number;
      headline?: string;
      summary?: string;
      source?: string;
      category?: string;
      related?: string;
      url?: string;
      image?: string;
      datetime?: number;
    }>;
    let insertedCount = 0;
    for (const item of items.slice(0, 40)) {
      if (!item.headline) continue;
      const related = item.related
        ? item.related
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : [];
      const r = await query(
        `INSERT INTO news_articles (external_id, title, summary, source, category, related_symbols, url, image_url, published_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, to_timestamp($9))
         ON CONFLICT (external_id) DO NOTHING`,
        [
          `finnhub-${item.id ?? item.headline.slice(0, 60)}`,
          item.headline,
          item.summary || '',
          item.source || 'Finnhub',
          item.category || 'Markets',
          JSON.stringify(related),
          item.url || null,
          item.image || null,
          item.datetime || Math.floor(Date.now() / 1000),
        ]
      );
      if (r.rowCount && r.rowCount > 0) insertedCount++;
    }
    lastNewsSyncAt = new Date().toISOString();
    newsProviderState = 'ACTIVE';
    return {
      synced: true,
      fetched: Math.min(40, items.length),
      inserted: insertedCount,
      providerState: newsProviderState,
    };
  } catch {
    newsProviderState = 'DEGRADED';
    return { synced: false, fetched: 0, inserted: 0, providerState: newsProviderState };
  }
}

export async function getNewsAdminSummary() {
  const countRes = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM news_articles');
  const byCatRes = await query<{ category: string; count: string }>(
    'SELECT category, COUNT(*)::text AS count FROM news_articles GROUP BY category'
  );
  const articlesByCategory: Record<string, number> = {};
  for (const row of byCatRes.rows) {
    articlesByCategory[row.category] = Number(row.count);
  }
  return {
    provider: config.marketData.finnhubApiKey
      ? 'finnhub'
      : shouldSeedPlaceholderNewsAndCalendar()
        ? 'kestrel-seed'
        : 'none',
    state: newsProviderState,
    lastSyncAt: lastNewsSyncAt,
    itemCount: Number(countRes.rows[0]?.count || 0),
    articlesByCategory,
    budgetMinuteRemaining: 60,
    budgetDayRemaining: 5000,
  };
}

export async function seedInitialNewsAndCalendar(): Promise<void> {
  await syncFinnhubNewsIfConfigured();

  // Never insert placeholder news articles or synthetic economic events in live mode
  if (!shouldSeedPlaceholderNewsAndCalendar()) {
    return;
  }

  const existingNews = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM news_articles');
  if (Number(existingNews.rows[0]?.count || 0) === 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const seedNews = [
      {
        ext: 'seed-1',
        title: 'ECB officials signal data-dependent path ahead of next rate meeting',
        summary: 'Euro area bond yields steady as policymakers monitor core inflation trends.',
        source: 'Kestrel Macro Wire',
        category: 'Forex',
        symbols: ['EUR/USD', 'EUR/CAD', 'DAX'],
        sentiment: 'Neutral',
        offsetSec: -1800,
      },
      {
        ext: 'seed-2',
        title: 'UK wage growth and BoE commentary keep GBP crosses active in London session',
        summary: 'Sterling volatility increases across GBP/USD and GBP/JPY ahead of UK labor releases.',
        source: 'Kestrel Macro Wire',
        category: 'Forex',
        symbols: ['GBP/USD', 'GBP/JPY', 'FTSE'],
        sentiment: 'Bullish',
        offsetSec: -3600,
      },
      {
        ext: 'seed-3',
        title: 'Bitcoin spot flows remain resilient above key weekly demand zone',
        summary: 'Crypto derivatives open interest expands alongside steady Binance spot demand.',
        source: 'Kestrel Digital Desk',
        category: 'Crypto',
        symbols: ['BTC/USD', 'ETH/USD', 'SOL/USD'],
        sentiment: 'Bullish',
        offsetSec: -5400,
      },
    ];
    for (const n of seedNews) {
      await query(
        `INSERT INTO news_articles (external_id, title, summary, source, category, related_symbols, sentiment, published_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, to_timestamp($8))
         ON CONFLICT (external_id) DO NOTHING`,
        [n.ext, n.title, n.summary, n.source, n.category, JSON.stringify(n.symbols), n.sentiment, nowSec + n.offsetSec]
      );
    }
  }

  // Ensure upcoming economic events exist relative to today so chart event markers stay populated
  const upcomingCount = await query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM economic_events WHERE event_time > NOW()'
  );
  if (Number(upcomingCount.rows[0]?.count || 0) === 0) {
    const baseHour = Math.ceil(Date.now() / 3600_000) * 3600;
    const events = [
      { key: `seed-gbp-${baseHour}`, offsetH: 2, country: 'UK', currency: 'GBP', name: 'UK Unemployment Rate', impact: 'High', forecast: '4.3%', prev: '4.3%' },
      { key: `seed-eur-${baseHour}`, offsetH: 5, country: 'EU', currency: 'EUR', name: 'Eurozone Core CPI (YoY)', impact: 'High', forecast: '2.7%', prev: '2.7%' },
      { key: `seed-usd-${baseHour}`, offsetH: 8, country: 'US', currency: 'USD', name: 'US Retail Sales (MoM)', impact: 'High', forecast: '0.4%', prev: '0.3%' },
      { key: `seed-jpy-${baseHour}`, offsetH: 14, country: 'JP', currency: 'JPY', name: 'BoJ Monetary Policy Statement', impact: 'High', forecast: '0.50%', prev: '0.50%' },
      { key: `seed-cad-${baseHour}`, offsetH: 20, country: 'CA', currency: 'CAD', name: 'Canada CPI (YoY)', impact: 'Medium', forecast: '2.1%', prev: '2.0%' },
    ];
    for (const ev of events) {
      await query(
        `INSERT INTO economic_events (external_key, event_time, country, currency, event_name, impact, forecast, previous, actual, description)
         VALUES ($1, to_timestamp($2), $3, $4, $5, $6, $7, $8, '', $9)
         ON CONFLICT (external_key) DO NOTHING`,
        [
          ev.key,
          baseHour + ev.offsetH * 3600,
          ev.country,
          ev.currency,
          ev.name,
          ev.impact,
          ev.forecast,
          ev.prev,
          `${ev.country} ${ev.impact} impact macro release`,
        ]
      );
    }
  }
}

newsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.max(1, Math.min(100, Number(req.query.size) || 50));
    const category = typeof req.query.category === 'string' && req.query.category !== 'All' ? req.query.category : null;

    const excludePlaceholders = !shouldSeedPlaceholderNewsAndCalendar();
    const liveNewsFilter =
      `(external_id IS NULL OR external_id NOT LIKE 'seed-%') AND source NOT IN ('Kestrel Macro Wire', 'Kestrel Digital Desk', 'Kestrel Wire')`;

    const r = category
      ? await query(
          `SELECT * FROM news_articles
           WHERE LOWER(category) = LOWER($1)${excludePlaceholders ? ` AND ${liveNewsFilter}` : ''}
           ORDER BY published_at DESC LIMIT $2 OFFSET $3`,
          [category, size, page * size]
        )
      : await query(
          `SELECT * FROM news_articles
           ${excludePlaceholders ? `WHERE ${liveNewsFilter}` : ''}
           ORDER BY published_at DESC LIMIT $1 OFFSET $2`,
          [size, page * size]
        );

    const items = r.rows.map((a) => ({
      id: a.id,
      title: a.title,
      summary: a.summary,
      source: a.source,
      category: a.category,
      publishedAt: a.published_at instanceof Date ? a.published_at.toISOString() : String(a.published_at),
      relatedSymbols: Array.isArray(a.related_symbols) ? a.related_symbols : [],
      url: a.url || undefined,
      imageUrl: a.image_url || undefined,
      sentiment: a.sentiment || 'Neutral',
    }));

    res.json({
      items,
      page,
      size,
      totalElements: items.length,
      totalPages: 1,
    });
  })
);

newsRouter.get(
  '/status',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const excludePlaceholders = !shouldSeedPlaceholderNewsAndCalendar();
    const countRes = await query<{ count: string }>(
      excludePlaceholders
        ? `SELECT COUNT(*)::text AS count FROM news_articles
           WHERE (external_id IS NULL OR external_id NOT LIKE 'seed-%')
             AND source NOT IN ('Kestrel Macro Wire', 'Kestrel Digital Desk', 'Kestrel Wire')`
        : 'SELECT COUNT(*)::text AS count FROM news_articles'
    );
    const isSimulated = shouldSeedPlaceholderNewsAndCalendar();
    res.json({
      provider: config.marketData.finnhubApiKey ? 'finnhub' : isSimulated ? 'kestrel-seed' : 'none',
      state: newsProviderState,
      lastSyncAt: lastNewsSyncAt,
      itemCount: Number(countRes.rows[0]?.count || 0),
      attribution: config.marketData.finnhubApiKey
        ? 'Market news powered by Finnhub'
        : isSimulated
          ? 'Kestrel seed macro wire'
          : 'No live news provider configured',
      disclaimer: 'Informational market news only.',
    });
  })
);

calendarRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.max(1, Math.min(100, Number(req.query.size) || 50));
    const excludePlaceholders = !shouldSeedPlaceholderNewsAndCalendar();
    const r = await query(
      `SELECT * FROM economic_events
       WHERE event_time >= NOW() - INTERVAL '3 days'
         ${excludePlaceholders ? "AND (external_key IS NULL OR external_key NOT LIKE 'seed-%')" : ''}
       ORDER BY event_time ASC
       LIMIT $1 OFFSET $2`,
      [size, page * size]
    );
    const items = r.rows.map((e) => {
      const dt = new Date(e.event_time);
      const iso = dt.toISOString();
      return {
        id: e.id,
        date: iso.slice(0, 10),
        time: iso.slice(11, 16),
        country: e.country,
        currency: e.currency,
        event: e.event_name,
        impact: e.impact,
        previous: e.previous || '',
        forecast: e.forecast || '',
        actual: e.actual || '',
        description: e.description || '',
      };
    });

    res.json({
      items,
      page,
      size,
      totalElements: items.length,
      totalPages: 1,
    });
  })
);
