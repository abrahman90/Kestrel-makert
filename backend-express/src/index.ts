import http from 'node:http';
import { assertValidJwtSecret, config } from './config.js';
import { createApp } from './app.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { marketDataEngine } from './services/marketData/ohlcEngine.js';
import { alertEngine } from './services/marketData/alertEngine.js';
import { seedInitialNewsAndCalendar, syncFinnhubNewsIfConfigured } from './routes/news.js';
import { pruneOldChartAnalytics } from './services/chartAnalyticsService.js';
import { marketWsHub } from './services/wsHub.js';
import { errorTracker } from './services/errorTracker.js';

process.on('unhandledRejection', (reason) => {
  errorTracker.capture(reason, { source: 'process.unhandledRejection' });
});

process.on('uncaughtException', (err) => {
  errorTracker.capture(err, { source: 'process.uncaughtException' });
});

async function bootstrap() {
  // Refuse to start if JWT_SECRET is missing, default, or < 32 chars
  assertValidJwtSecret();

  console.log('[kestrel-express] Running PostgreSQL migrations...');
  await runMigrations();

  console.log('[kestrel-express] Starting market data, news, and alert engines...');
  await marketDataEngine.start();
  await alertEngine.start();
  void seedInitialNewsAndCalendar().catch((err) => {
    console.warn('[kestrel-express] Initial news/calendar seed warning:', err);
  });

  // Periodic Finnhub news sync every 15 minutes when FINNHUB_API_KEY is configured
  const newsSyncTimer = setInterval(() => {
    void syncFinnhubNewsIfConfigured().catch(() => {});
  }, 15 * 60 * 1000);
  newsSyncTimer.unref();

  // Daily 30-day retention cleanup for chart_perf_hourly
  const retentionTimer = setInterval(() => {
    void pruneOldChartAnalytics(30).catch(() => {});
  }, 24 * 60 * 60 * 1000);
  retentionTimer.unref();

  const app = createApp();
  const server = http.createServer(app);
  marketWsHub.attach(server);

  server.listen(config.port, '0.0.0.0', () => {
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    console.log(
      `[kestrel-express] Listening on http://0.0.0.0:${config.port} (WS: /ws/market) | RSS: ${rssMb} MB`
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[kestrel-express] Received ${signal}, shutting down...`);
    marketDataEngine.stop();
    alertEngine.stop();
    server.close();
    await pool.end().catch(() => {});
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[kestrel-express] Fatal startup error:', err);
  process.exit(1);
});
