import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { config } from './config.js';
import { checkDbHealth } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { marketRouter } from './routes/market.js';
import { watchlistsRouter } from './routes/watchlists.js';
import { drawingsRouter, drawingTemplatesRouter } from './routes/drawings.js';
import { layoutsRouter, sharedLayoutsRouter } from './routes/layouts.js';
import { alertsRouter, notificationsRouter } from './routes/alerts.js';
import { calendarRouter, newsRouter, seedInitialNewsAndCalendar } from './routes/news.js';
import { telemetryRouter } from './routes/telemetry.js';
import { portfolioRouter } from './routes/portfolio.js';
import { screenerRouter } from './routes/screener.js';
import { adminRouter } from './routes/admin.js';
import { marketDataEngine } from './services/marketData/ohlcEngine.js';
import { marketWsHub } from './services/wsHub.js';

let serverlessInitPromise: Promise<void> | null = null;

async function ensureServerlessReady(): Promise<void> {
  if (!serverlessInitPromise) {
    serverlessInitPromise = (async () => {
      await runMigrations();
      await marketDataEngine.reloadSymbols();
      void seedInitialNewsAndCalendar().catch(() => {});
    })().catch((err) => {
      serverlessInitPromise = null;
      throw err;
    });
  }
  await serverlessInitPromise;
}

export function createApp() {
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
        if (
          config.corsAllowedOrigins.includes('*') ||
          config.corsAllowedOrigins.includes(origin)
        ) {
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
      void (async () => {
        try {
          await ensureServerlessReady();
          if (req.url && /\/symbols\b|\/quotes\b|\/screener\/run\b/.test(req.url)) {
            await marketDataEngine.refreshQuotesIfStale(15_000);
          }
          next();
        } catch (err) {
          console.error('[kestrel-vercel] Cold-start initialization failed:', err);
          res.status(503).json({
            status: 503,
            code: 'SERVICE_INITIALIZING',
            message: 'Database connection is initializing. Please retry in a moment.',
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

  // Lightweight health endpoint for Render / Railway / Fly.io
  app.get('/health', async (_req, res) => {
    const dbOk = await checkDbHealth();
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'UP' : 'DEGRADED',
      service: 'kestrel-backend-express',
      db: dbOk ? 'UP' : 'DOWN',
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
