import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { assertValidJwtSecret, config, isCorsOriginAllowed } from './config.js';
import { checkDbHealth } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { marketRouter } from './routes/market.js';
import { watchlistsRouter } from './routes/watchlists.js';
import { drawingsRouter, drawingTemplatesRouter } from './routes/drawings.js';
import { layoutsRouter, sharedLayoutsRouter } from './routes/layouts.js';
import { alertsRouter, cronRouter, notificationsRouter } from './routes/alerts.js';
import { alertEngine } from './services/marketData/alertEngine.js';
import { calendarRouter, newsRouter, seedInitialNewsAndCalendar } from './routes/news.js';
import { telemetryRouter } from './routes/telemetry.js';
import { portfolioRouter } from './routes/portfolio.js';
import { screenerRouter } from './routes/screener.js';
import { adminRouter } from './routes/admin.js';
import { marketDataEngine } from './services/marketData/ohlcEngine.js';
import { marketWsHub } from './services/wsHub.js';
import { errorTracker } from './services/errorTracker.js';

let serverlessInitPromise: Promise<void> | null = null;
let serverlessInitialized = false;
let lastServerlessInitError: string | null = null;

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***');
}

async function ensureServerlessReady(): Promise<void> {
  // Always enforce JWT_SECRET on serverless cold starts
  assertValidJwtSecret();
  if (!serverlessInitPromise) {
    serverlessInitPromise = (async () => {
      await runMigrations();
      await marketDataEngine.reloadSymbols();
      await alertEngine.start();
      serverlessInitialized = true;
      lastServerlessInitError = null;
      void seedInitialNewsAndCalendar().catch(() => {});
    })().catch((err) => {
      serverlessInitPromise = null;
      serverlessInitialized = false;
      lastServerlessInitError = sanitizeErrorMessage(err);
      throw err;
    });
  }
  await serverlessInitPromise;
}

export { isCorsOriginAllowed };

export function createApp() {
  // Refuse to create/boot the Express app (including Vercel serverless) with an invalid JWT_SECRET
  assertValidJwtSecret();

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (isCorsOriginAllowed(origin)) {
          return cb(null, true);
        }
        return cb(null, false);
      },
      credentials: true,
      exposedHeaders: [
        'X-Kestrel-Cache',
        'X-Kestrel-Backfill-Status',
        'X-Kestrel-Data-Source',
        'X-Kestrel-Data-Stale',
        'X-Kestrel-History-Limit',
        'X-Kestrel-History-Limit-Bars',
        'X-Kestrel-Quote-Age-Seconds',
        'Timing-Allow-Origin',
      ],
    })
  );

  app.use(compression());
  app.use(express.json({ limit: '1mb' }));

  // Lazy cold-start initialization when running on Vercel Serverless
  if (process.env.VERCEL === '1') {
    app.use((req, res, next) => {
      // Let / and /health always run so diagnostics are visible
      if (req.path === '/' || req.path === '/health') {
        next();
        return;
      }
      void (async () => {
        try {
          await ensureServerlessReady();
          if (req.url && /\/screener\/run\b/.test(req.url)) {
            await marketDataEngine.refreshQuotesIfStale(2_500);
          }
          next();
        } catch (err) {
          const safeMsg = sanitizeErrorMessage(err);
          console.error('[kestrel-vercel] Cold-start initialization failed:', safeMsg);
          res.status(503).json({
            status: 503,
            code: 'SERVICE_INITIALIZING',
            message: 'Database connection is initializing. Please retry in a moment.',
            hint: config.hasExternalDatabaseUrl ? safeMsg : 'DATABASE_URL / POSTGRES_URL environment variable is not set on this deployment.',
          });
        }
      })();
    });
  }

  app.get('/', (_req, res) => {
    res.json({
      service: 'kestrel-backend-express',
      status: 'OK',
      health: '/health',
      apiBase: '/api/v1',
      wsPath: '/ws/market',
    });
  });

  // Health endpoint for uptime monitors (UptimeRobot, Better Stack, Render, Railway, Vercel)
  app.get('/health', async (_req, res) => {
    if (process.env.VERCEL === '1' && !serverlessInitialized) {
      await ensureServerlessReady().catch(() => {});
    }
    const dbStartMs = Date.now();
    const dbOk = await checkDbHealth();
    const dbLatencyMs = Date.now() - dbStartMs;
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const lastRealTickByProvider = marketDataEngine.getLastRealTickByProvider();
    const alertHealth = alertEngine.getHealthStatus();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'UP' : 'DEGRADED',
      service: 'kestrel-backend-express',
      db: dbOk ? 'UP' : 'DOWN',
      dbLatencyMs,
      dbConfigured: config.hasExternalDatabaseUrl,
      migrated: process.env.VERCEL === '1' ? serverlessInitialized : true,
      initError: lastServerlessInitError,
      providers: {
        mode: config.marketData.mode,
        lastRealTickByProvider,
      },
      alerts: {
        lastAlertCheckAt: alertHealth.lastAlertCheckAt,
        lastAlertCheckAgeSeconds: alertHealth.lastAlertCheckAgeSeconds,
        lastRestartCatchUpAt: alertHealth.lastRestartCatchUpAt,
      },
      errorTracking: errorTracker.getSummary(),
      wsConnections: marketWsHub.activeConnectionCount(),
      memoryRssMb: memMb,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  // Phase 1 Core API Routes (100% compatible with Kestrel React frontend)
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1', marketRouter);
  app.use('/api/v1/watchlists', watchlistsRouter);
  app.use('/api/v1/drawings', drawingsRouter);
  app.use('/api/v1/drawing-templates', drawingTemplatesRouter);
  app.use('/api/v1/layouts', layoutsRouter);
  app.use('/api/v1/shared/layouts', sharedLayoutsRouter);
  app.use('/api/v1/alerts', alertsRouter);
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/cron', cronRouter);
  app.use('/api/v1/news', newsRouter);
  app.use('/api/v1/calendar', calendarRouter);
  app.use('/api/v1/portfolio', portfolioRouter);
  app.use('/api/v1', screenerRouter);
  app.use('/api/v1', telemetryRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use((_req, res) => {
    res.status(404).json({
      timestamp: new Date().toISOString(),
      status: 404,
      code: 'NOT_FOUND',
      message: 'Endpoint not found',
    });
  });

  app.use(errorHandler);
  return app;
}

// Default export for Vercel's native Express runtime (dist/app.js)
const defaultApp = createApp();
export default defaultApp;
