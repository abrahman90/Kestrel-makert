import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { marketDataEngine } from '../services/marketData/ohlcEngine.js';
import {
  AllocationTargetInput,
  computePortfolioLedger,
  LedgerTransactionInput,
  PortfolioAccountType,
  PortfolioSide,
} from '../services/portfolioLedger.js';

export const portfolioRouter = Router();

interface PortfolioTxRow {
  id: string;
  user_id: string;
  account_type: string;
  symbol: string;
  side: string;
  quantity: number;
  price: number;
  total_usd: number;
  fee_usd: number;
  idempotency_key: string | null;
  executed_at: Date;
}

interface AllocationRow {
  account_type: string;
  symbol: string;
  target_pct: number;
}

function normalizeAccountType(raw: unknown): PortfolioAccountType {
  return String(raw || '').trim().toLowerCase() === 'real' ? 'Real' : 'Simulated';
}

function formatTransaction(row: PortfolioTxRow) {
  return {
    id: row.id,
    timestamp: row.executed_at instanceof Date ? row.executed_at.toISOString() : String(row.executed_at),
    accountType: normalizeAccountType(row.account_type),
    symbol: row.symbol,
    side: row.side as PortfolioSide,
    quantity: Number(row.quantity),
    price: Number(row.price),
    totalUsd: Number(row.total_usd),
    feeUsd: Number(row.fee_usd),
    status: row.side === 'Deposit' || row.side === 'Dividend' ? 'Settled' : 'Executed',
  };
}

async function loadUserLedger(userId: string) {
  const [txRes, allocRes] = await Promise.all([
    query<PortfolioTxRow>(
      'SELECT * FROM portfolio_transactions WHERE user_id = $1 ORDER BY executed_at ASC',
      [userId]
    ),
    query<AllocationRow>(
      'SELECT account_type, symbol, target_pct FROM portfolio_allocation_targets WHERE user_id = $1',
      [userId]
    ),
  ]);

  const txInputs: LedgerTransactionInput[] = txRes.rows.map((r) => ({
    id: r.id,
    accountType: normalizeAccountType(r.account_type),
    symbol: r.symbol,
    side: r.side as PortfolioSide,
    quantity: Number(r.quantity),
    price: Number(r.price),
    totalUsd: Number(r.total_usd),
    feeUsd: Number(r.fee_usd),
    executedAt: r.executed_at instanceof Date ? r.executed_at.toISOString() : String(r.executed_at),
  }));

  const allocInputs: AllocationTargetInput[] = allocRes.rows.map((r) => ({
    accountType: normalizeAccountType(r.account_type),
    symbol: r.symbol,
    targetPct: Number(r.target_pct),
  }));

  const livePrices: Record<string, number> = {};
  for (const tx of txInputs) {
    const sym = tx.symbol.toUpperCase();
    if (sym === 'USD' || livePrices[sym] !== undefined) continue;
    const p = marketDataEngine.getLivePrice(sym);
    if (p !== null) livePrices[sym] = p;
  }

  return computePortfolioLedger(txInputs, livePrices, allocInputs);
}

// GET /api/v1/portfolio/holdings
portfolioRouter.get(
  '/holdings',
  requireAuth,
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.min(500, Math.max(1, Number(req.query.size) || 100));
    const ledger = await loadUserLedger(req.user!.userId);

    const accountFilter =
      typeof req.query.accountType === 'string' && req.query.accountType.trim()
        ? normalizeAccountType(req.query.accountType)
        : null;

    const all = accountFilter
      ? ledger.holdings.filter((h) => h.accountType === accountFilter)
      : ledger.holdings;

    const slice = all.slice(page * size, page * size + size).map((h) => ({
      id: h.id,
      symbol: h.symbol,
      accountType: h.accountType,
      quantity: h.quantity,
      avgEntryPrice: h.avgEntryPrice,
      allocationTargetPct: h.allocationTargetPct,
    }));

    res.json({
      items: slice,
      page,
      size,
      totalElements: all.length,
      totalPages: Math.ceil(all.length / size),
    });
  })
);

// GET /api/v1/portfolio/transactions
portfolioRouter.get(
  '/transactions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.min(500, Math.max(1, Number(req.query.size) || 100));
    const offset = page * size;

    const [countRes, rowsRes] = await Promise.all([
      query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM portfolio_transactions WHERE user_id = $1', [
        req.user!.userId,
      ]),
      query<PortfolioTxRow>(
        'SELECT * FROM portfolio_transactions WHERE user_id = $1 ORDER BY executed_at DESC LIMIT $2 OFFSET $3',
        [req.user!.userId, size, offset]
      ),
    ]);

    const totalElements = Number(countRes.rows[0]?.cnt || 0);
    res.json({
      items: rowsRes.rows.map(formatTransaction),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    });
  })
);

// GET /api/v1/portfolio/summary
portfolioRouter.get(
  '/summary',
  requireAuth,
  asyncHandler(async (req, res) => {
    const ledger = await loadUserLedger(req.user!.userId);
    const rawAcct = typeof req.query.accountType === 'string' ? req.query.accountType.trim() : '';
    if (rawAcct.toLowerCase() === 'real') {
      res.json(ledger.real);
      return;
    }
    if (rawAcct.toLowerCase() === 'simulated') {
      res.json(ledger.simulated);
      return;
    }
    res.json(ledger.combined);
  })
);

// GET /api/v1/portfolio/cash
portfolioRouter.get(
  '/cash',
  requireAuth,
  asyncHandler(async (req, res) => {
    const ledger = await loadUserLedger(req.user!.userId);
    res.json({
      simulatedCashUsd: ledger.simulated.cashUsd,
      realCashUsd: ledger.real.cashUsd,
      totalCashUsd: ledger.combined.cashUsd,
    });
  })
);

// POST /api/v1/portfolio/orders
portfolioRouter.post(
  '/orders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.user!.userId;
    const rawKey = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawKey === 'string' && rawKey.trim().length > 0 ? `${userId}:${rawKey.trim().slice(0, 120)}` : null;

    if (idempotencyKey) {
      const existing = await query<PortfolioTxRow>(
        'SELECT * FROM portfolio_transactions WHERE idempotency_key = $1 AND user_id = $2',
        [idempotencyKey, userId]
      );
      if (existing.rows[0]) {
        res.status(200).json(formatTransaction(existing.rows[0]));
        return;
      }
    }

    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const rawSide = String(req.body?.side || '').trim().toLowerCase();
    const side: 'Buy' | 'Sell' = rawSide === 'sell' ? 'Sell' : rawSide === 'buy' ? 'Buy' : (() => {
      throw new HttpError(400, 'VALIDATION_ERROR', 'side must be Buy or Sell');
    })();
    const quantity = Number(req.body?.quantity);
    const accountType = normalizeAccountType(req.body?.accountType);

    if (!symbol) throw new HttpError(400, 'VALIDATION_ERROR', 'symbol is required');
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'quantity must be a positive number');
    }

    const meta = marketDataEngine.getSymbolMeta(symbol);
    if (!meta) {
      throw new HttpError(404, 'SYMBOL_NOT_FOUND', `Unknown instrument symbol: ${symbol}`);
    }

    const price = marketDataEngine.getLivePrice(symbol);
    if (price === null || price <= 0) {
      throw new HttpError(422, 'PRICE_UNAVAILABLE', `Live price unavailable for ${symbol}`);
    }

    const totalUsd = Math.round(quantity * price * 100) / 100;
    const feeUsd = Math.round(totalUsd * 0.001 * 100) / 100; // 10 bps simulated fee

    const ledger = await loadUserLedger(userId);
    const acctSummary = accountType === 'Real' ? ledger.real : ledger.simulated;

    if (side === 'Buy') {
      if (acctSummary.cashUsd < totalUsd + feeUsd) {
        throw new HttpError(
          400,
          'INSUFFICIENT_FUNDS',
          `Insufficient ${accountType} cash balance ($${acctSummary.cashUsd.toFixed(2)} available, $${(totalUsd + feeUsd).toFixed(2)} required)`
        );
      }
    } else {
      const holding = ledger.holdings.find(
        (h) => h.accountType === accountType && h.symbol === symbol
      );
      if (!holding || holding.quantity + 1e-8 < quantity) {
        throw new HttpError(
          400,
          'INSUFFICIENT_POSITION',
          `Insufficient ${symbol} position in ${accountType} account`
        );
      }
    }

    const inserted = await query<PortfolioTxRow>(
      `INSERT INTO portfolio_transactions (user_id, account_type, symbol, side, quantity, price, total_usd, fee_usd, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [userId, accountType, symbol, side, quantity, price, totalUsd, feeUsd, idempotencyKey]
    );

    res.status(201).json(formatTransaction(inserted.rows[0]));
  })
);

// POST /api/v1/portfolio/deposits
portfolioRouter.post(
  '/deposits',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.user!.userId;
    const rawKey = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawKey === 'string' && rawKey.trim().length > 0 ? `${userId}:${rawKey.trim().slice(0, 120)}` : null;

    if (idempotencyKey) {
      const existing = await query<PortfolioTxRow>(
        'SELECT * FROM portfolio_transactions WHERE idempotency_key = $1 AND user_id = $2',
        [idempotencyKey, userId]
      );
      if (existing.rows[0]) {
        res.status(200).json(formatTransaction(existing.rows[0]));
        return;
      }
    }

    const amount = Number(req.body?.amount);
    const accountType = normalizeAccountType(req.body?.accountType);

    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'amount must be between 0.01 and 10,000,000');
    }

    const roundedAmount = Math.round(amount * 100) / 100;
    const inserted = await query<PortfolioTxRow>(
      `INSERT INTO portfolio_transactions (user_id, account_type, symbol, side, quantity, price, total_usd, fee_usd, idempotency_key)
       VALUES ($1, $2, 'USD', 'Deposit', $3, 1, $3, 0, $4)
       RETURNING *`,
      [userId, accountType, roundedAmount, idempotencyKey]
    );

    res.status(201).json(formatTransaction(inserted.rows[0]));
  })
);

// PUT /api/v1/portfolio/allocation-targets
portfolioRouter.put(
  '/allocation-targets',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.user!.userId;
    const accountType = normalizeAccountType(req.body?.accountType);
    const targets = Array.isArray(req.body?.targets) ? req.body.targets : [];

    for (const entry of targets) {
      const sym = String(entry?.symbol || '').trim().toUpperCase();
      const pct = Number(entry?.targetPct);
      if (!sym || !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
      await query(
        `INSERT INTO portfolio_allocation_targets (user_id, account_type, symbol, target_pct, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (user_id, account_type, symbol)
         DO UPDATE SET target_pct = EXCLUDED.target_pct, updated_at = NOW()`,
        [userId, accountType, sym, pct]
      );
    }

    const resRows = await query<AllocationRow>(
      'SELECT account_type, symbol, target_pct FROM portfolio_allocation_targets WHERE user_id = $1 AND account_type = $2 ORDER BY symbol ASC',
      [userId, accountType]
    );

    res.json({
      accountType,
      targets: resRows.rows.map((r) => ({
        symbol: r.symbol,
        targetPct: Number(r.target_pct),
      })),
    });
  })
);
