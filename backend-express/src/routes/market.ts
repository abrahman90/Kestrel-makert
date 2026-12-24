import { Router } from 'express';
import { maxHistoryBarsForPlan } from '../config.js';
import { wsTicketStore } from '../cache/memoryStore.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { Timeframe, VALID_TIMEFRAMES } from '../services/eventBus.js';
import { marketDataEngine } from '../services/marketData/ohlcEngine.js';

export const marketRouter = Router();

const VALID_TF_SET = new Set<string>(VALID_TIMEFRAMES);

marketRouter.get(
  '/symbols',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (process.env.VERCEL === '1') {
      await marketDataEngine.refreshQuotesIfStale(2_500);
    }
    res.setHeader('Cache-Control', 'no-store');
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json(marketDataEngine.listInstruments(category, q));
  })
);

marketRouter.get(
  '/quotes',
  requireAuth,
  asyncHandler(async (req, res) => {
    const raw = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const symbols = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (symbols.length > 0) {
      await marketDataEngine.refreshQuotesForSymbols(symbols, 350);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(marketDataEngine.getQuotes(symbols));
  })
);

marketRouter.get(
  '/market/status',
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json(marketDataEngine.getMarketStatus());
  })
);

marketRouter.get(
  '/candles',
  requireAuth,
  asyncHandler(async (req, res) => {
    const symbol = String(req.query.symbol || '').trim().toUpperCase();
    const rawTf = req.query.timeframe !== undefined ? req.query.timeframe : req.query.tf;
    const timeframe = String(rawTf || '1h').trim();
    if (!symbol) throw new HttpError(400, 'VALIDATION_ERROR', 'symbol query parameter is required');
    if (!VALID_TF_SET.has(timeframe)) {
      throw new HttpError(400, 'INVALID_TIMEFRAME', `Unsupported timeframe: ${timeframe}`);
    }

    const format = String(req.query.format || 'full').trim().toLowerCase();
    if (format !== 'full' && format !== 'compact') {
      throw new HttpError(400, 'INVALID_FORMAT', "format must be 'full' or 'compact'");
    }

    const limit = Math.max(1, Math.min(1000, Number(req.query.limit) || 500));
    const before = req.query.before !== undefined ? Number(req.query.before) : undefined;
    const from = req.query.from !== undefined ? Number(req.query.from) : undefined;
    const to = req.query.to !== undefined ? Number(req.query.to) : undefined;
    const maxHistoryBars = maxHistoryBarsForPlan(req.user?.planTier);
    const isLatestWindow = before === undefined && from === undefined && to === undefined;
    if (isLatestWindow) {
      await marketDataEngine.refreshQuotesForSymbols([symbol], 350);
    }

    const result = await marketDataEngine.getCandles({
      symbol,
      timeframe: timeframe as Timeframe,
      limit,
      before: Number.isFinite(before) ? before : undefined,
      from: Number.isFinite(from) ? from : undefined,
      to: Number.isFinite(to) ? to : undefined,
      maxHistoryBars,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Timing-Allow-Origin', '*');
    res.setHeader('X-Kestrel-Data-Stale', String(result.stale));
    res.setHeader('X-Kestrel-Cache', result.cacheHit ? 'HIT' : 'MISS');
    res.setHeader('X-Kestrel-Backfill-Status', result.backfillStatus);
    res.setHeader('X-Kestrel-Data-Source', result.dataSource);
    res.setHeader('X-Kestrel-History-Limit-Bars', String(maxHistoryBars));
    if (result.quoteAgeSeconds !== null) {
      res.setHeader('X-Kestrel-Quote-Age-Seconds', String(result.quoteAgeSeconds));
    }
    if (result.historyLimitReached) {
      res.setHeader('X-Kestrel-History-Limit', 'reached');
    }

    if (format === 'compact') {
      res.json(
        result.candles.map((c) => [
          c.time,
          c.open,
          c.high,
          c.low,
          c.close,
          Math.round(c.volume * 100) / 100,
        ])
      );
      return;
    }

    res.json(result.candles);
  })
);

marketRouter.post(
  '/ws/ticket',
  requireAuth,
  asyncHandler(async (req, res) => {
    const issued = wsTicketStore.issue({
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
    });
    res.json({
      ticket: issued.ticket,
      expiresInSeconds: issued.expiresInSeconds,
      wsPath: '/ws/market',
    });
  })
);
