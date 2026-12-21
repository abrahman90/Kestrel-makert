import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.js';
import { runMigrations } from './db/migrate.js';
import { marketDataEngine } from './services/marketData/ohlcEngine.js';
import { seedInitialNewsAndCalendar } from './routes/news.js';

const app = createApp();
let initPromise: Promise<void> | null = null;

async function ensureServerlessReady(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await runMigrations();
      await marketDataEngine.reloadSymbols();
      void seedInitialNewsAndCalendar().catch(() => {});
    })().catch((err) => {
      // Reset so next request retries if DB was waking up from cold start
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

export default async function vercelHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    await ensureServerlessReady();
    // Refresh live quotes lazily on market endpoints (cached 15s per warm instance)
    if (req.url && (/\/symbols\b|\/quotes\b|\/screener\/run\b/.test(req.url))) {
      await marketDataEngine.refreshQuotesIfStale(15_000);
    }
  } catch (err) {
    console.error('[kestrel-vercel] Cold-start initialization failed:', err);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        status: 503,
        code: 'SERVICE_INITIALIZING',
        message: 'Database connection is initializing. Please retry in a moment.',
      })
    );
    return;
  }

  return new Promise<void>((resolve) => {
    res.on('finish', resolve);
    res.on('close', resolve);
    app(req as never, res as never);
  });
}
