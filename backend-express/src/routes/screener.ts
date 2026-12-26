import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { marketDataEngine } from '../services/marketData/ohlcEngine.js';

export const screenerRouter = Router();

export interface ScreenerInstrumentLike {
  symbol: string;
  name: string;
  category: string;
  price: number | null;
  changePercent: number | null;
  volume24h: number;
  rsi14: number | null;
  maSignal?: string;
  signal?: string;
}

export interface ScreenerFilterParams {
  category?: string;
  minChangePct?: string | number;
  maxChangePct?: string | number;
  minRsi?: string | number;
  maxRsi?: string | number;
  maFilter?: string;
  minPrice?: string | number;
  maxPrice?: string | number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc' | string;
  page?: number;
  size?: number;
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Pure deterministic screener filter + sorter + paginator.
 */
export function filterAndSortScreener<T extends ScreenerInstrumentLike>(
  instruments: T[],
  params: ScreenerFilterParams
): {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
} {
  const category = params.category && params.category !== 'All' ? params.category.toLowerCase() : '';
  const minChangePct = parseOptionalNumber(params.minChangePct);
  const maxChangePct = parseOptionalNumber(params.maxChangePct);
  const minRsi = parseOptionalNumber(params.minRsi);
  const maxRsi = parseOptionalNumber(params.maxRsi);
  const minPrice = parseOptionalNumber(params.minPrice);
  const maxPrice = parseOptionalNumber(params.maxPrice);
  const maFilter = params.maFilter && params.maFilter !== 'All' ? params.maFilter.toLowerCase() : '';

  const filtered = instruments.filter((inst) => {
    if (category && inst.category.toLowerCase() !== category) return false;
    if (minChangePct !== null && (inst.changePercent === null || inst.changePercent < minChangePct)) return false;
    if (maxChangePct !== null && (inst.changePercent === null || inst.changePercent > maxChangePct)) return false;
    if (minRsi !== null && (inst.rsi14 === null || inst.rsi14 < minRsi)) return false;
    if (maxRsi !== null && (inst.rsi14 === null || inst.rsi14 > maxRsi)) return false;
    if (minPrice !== null && (inst.price === null || inst.price < minPrice)) return false;
    if (maxPrice !== null && (inst.price === null || inst.price > maxPrice)) return false;
    if (maFilter) {
      const sig = (inst.maSignal ?? inst.signal ?? '').toLowerCase();
      if (sig !== maFilter) return false;
    }
    return true;
  });

  const sortBy = String(params.sortBy || 'volume24h');
  const dir = String(params.sortDir || 'desc').toLowerCase() === 'asc' ? 1 : -1;

  const cmpNullableNum = (aVal: number | null, bVal: number | null) => {
    if (aVal === null && bVal === null) return 0;
    if (aVal === null) return 1;
    if (bVal === null) return -1;
    return (aVal - bVal) * dir;
  };

  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'symbol':
        return a.symbol.localeCompare(b.symbol) * dir;
      case 'name':
        return a.name.localeCompare(b.name) * dir;
      case 'price':
        return cmpNullableNum(a.price, b.price);
      case 'changePercent':
        return cmpNullableNum(a.changePercent, b.changePercent);
      case 'rsi14':
        return cmpNullableNum(a.rsi14, b.rsi14);
      case 'volume24h':
      default:
        return (a.volume24h - b.volume24h) * dir;
    }
  });

  const page = Math.max(0, Number(params.page) || 0);
  const size = Math.min(500, Math.max(1, Number(params.size) || 100));
  const totalElements = filtered.length;
  const totalPages = Math.ceil(totalElements / size);
  const items = filtered.slice(page * size, page * size + size);

  return { items, page, size, totalElements, totalPages };
}

interface ScreenerPresetRow {
  id: string;
  user_id: string;
  name: string;
  filters: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

function formatPreset(row: ScreenerPresetRow) {
  const f = row.filters || {};
  return {
    id: row.id,
    name: row.name,
    category: String(f.category || 'All'),
    minChangePct: String(f.minChangePct ?? ''),
    maxChangePct: String(f.maxChangePct ?? ''),
    minRsi: String(f.minRsi ?? ''),
    maxRsi: String(f.maxRsi ?? ''),
    maFilter: String(f.maFilter || 'All'),
    minPrice: String(f.minPrice ?? ''),
    maxPrice: String(f.maxPrice ?? ''),
  };
}

function extractPresetFilters(body: Record<string, unknown>) {
  return {
    category: String(body.category || 'All'),
    minChangePct: String(body.minChangePct ?? ''),
    maxChangePct: String(body.maxChangePct ?? ''),
    minRsi: String(body.minRsi ?? ''),
    maxRsi: String(body.maxRsi ?? ''),
    maFilter: String(body.maFilter || 'All'),
    minPrice: String(body.minPrice ?? ''),
    maxPrice: String(body.maxPrice ?? ''),
  };
}

// POST /api/v1/screener/run
screenerRouter.post(
  '/screener/run',
  requireAuth,
  asyncHandler(async (req, res) => {
    const all = marketDataEngine.listInstruments();
    const result = filterAndSortScreener(all, (req.body || {}) as ScreenerFilterParams);
    res.json(result);
  })
);

// GET /api/v1/screener-presets
screenerRouter.get(
  '/screener-presets',
  requireAuth,
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.min(200, Math.max(1, Number(req.query.size) || 50));
    const offset = page * size;

    const [countRes, rowsRes] = await Promise.all([
      query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM screener_presets WHERE user_id = $1', [
        req.user!.userId,
      ]),
      query<ScreenerPresetRow>(
        'SELECT * FROM screener_presets WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2 OFFSET $3',
        [req.user!.userId, size, offset]
      ),
    ]);

    const totalElements = Number(countRes.rows[0]?.cnt || 0);
    res.json({
      items: rowsRes.rows.map(formatPreset),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    });
  })
);

// POST /api/v1/screener-presets
screenerRouter.post(
  '/screener-presets',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 120) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'name is required (1-120 chars)');
    }
    const filters = extractPresetFilters((req.body || {}) as Record<string, unknown>);
    const inserted = await query<ScreenerPresetRow>(
      `INSERT INTO screener_presets (user_id, name, filters)
       VALUES ($1, $2, $3::jsonb)
       RETURNING *`,
      [req.user!.userId, name, JSON.stringify(filters)]
    );
    res.status(201).json(formatPreset(inserted.rows[0]));
  })
);

// PATCH /api/v1/screener-presets/:id
screenerRouter.patch(
  '/screener-presets/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const existing = await query<ScreenerPresetRow>(
      'SELECT * FROM screener_presets WHERE id = $1 AND user_id = $2',
      [id, req.user!.userId]
    );
    if (!existing.rows[0]) {
      throw new HttpError(404, 'NOT_FOUND', 'Screener preset not found');
    }

    const name =
      req.body?.name !== undefined ? String(req.body.name).trim() : existing.rows[0].name;
    if (!name || name.length > 120) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'name must be 1-120 chars');
    }

    const mergedFilters = {
      ...(existing.rows[0].filters || {}),
      ...extractPresetFilters({ ...(existing.rows[0].filters || {}), ...(req.body || {}) }),
    };

    const updated = await query<ScreenerPresetRow>(
      `UPDATE screener_presets
       SET name = $1, filters = $2::jsonb, updated_at = NOW()
       WHERE id = $3 AND user_id = $4
       RETURNING *`,
      [name, JSON.stringify(mergedFilters), id, req.user!.userId]
    );
    res.json(formatPreset(updated.rows[0]));
  })
);

// DELETE /api/v1/screener-presets/:id
screenerRouter.delete(
  '/screener-presets/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const del = await query(
      'DELETE FROM screener_presets WHERE id = $1 AND user_id = $2',
      [id, req.user!.userId]
    );
    if (del.rowCount === 0) {
      throw new HttpError(404, 'NOT_FOUND', 'Screener preset not found');
    }
    res.status(204).send();
  })
);
