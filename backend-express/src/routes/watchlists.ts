import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';

export const watchlistsRouter = Router();

async function hydrateWatchlists(userId: string) {
  const wls = await query<{ id: string; name: string }>(
    'SELECT id, name FROM watchlists WHERE user_id = $1 ORDER BY created_at ASC',
    [userId]
  );
  if (wls.rows.length === 0) return [];
  const ids = wls.rows.map((w) => w.id);
  const items = await query<{ watchlist_id: string; symbol: string }>(
    'SELECT watchlist_id, symbol FROM watchlist_items WHERE watchlist_id = ANY($1::uuid[]) ORDER BY position ASC',
    [ids]
  );
  const map = new Map<string, string[]>();
  for (const it of items.rows) {
    const arr = map.get(it.watchlist_id) ?? [];
    arr.push(it.symbol);
    map.set(it.watchlist_id, arr);
  }
  return wls.rows.map((w) => ({
    id: w.id,
    name: w.name,
    symbols: map.get(w.id) ?? [],
  }));
}

watchlistsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await hydrateWatchlists(req.user!.userId));
  })
);

watchlistsRouter.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw new HttpError(400, 'VALIDATION_ERROR', 'Watchlist name is required');
    const symbols: string[] = Array.isArray(req.body?.symbols)
      ? req.body.symbols.map((s: unknown) => String(s).trim().toUpperCase()).filter(Boolean)
      : [];

    const inserted = await query<{ id: string; name: string }>(
      'INSERT INTO watchlists (user_id, name) VALUES ($1, $2) RETURNING id, name',
      [req.user!.userId, name]
    );
    const wl = inserted.rows[0];
    for (let i = 0; i < symbols.length; i++) {
      await query(
        'INSERT INTO watchlist_items (watchlist_id, symbol, position) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [wl.id, symbols[i], i]
      );
    }
    res.status(201).json({ id: wl.id, name: wl.name, symbols });
  })
);

watchlistsRouter.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw new HttpError(400, 'VALIDATION_ERROR', 'Watchlist name is required');
    const r = await query<{ id: string; name: string }>(
      'UPDATE watchlists SET name = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING id, name',
      [name, req.params.id, req.user!.userId]
    );
    if (r.rows.length === 0) throw new HttpError(404, 'NOT_FOUND', 'Watchlist not found');
    const all = await hydrateWatchlists(req.user!.userId);
    res.json(all.find((w) => w.id === req.params.id));
  })
);

watchlistsRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await query('DELETE FROM watchlists WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user!.userId,
    ]);
    res.status(204).send();
  })
);

watchlistsRouter.put(
  '/:id/items',
  requireAuth,
  asyncHandler(async (req, res) => {
    const owner = await query<{ id: string; name: string }>(
      'SELECT id, name FROM watchlists WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    if (owner.rows.length === 0) throw new HttpError(404, 'NOT_FOUND', 'Watchlist not found');

    const symbols: string[] = Array.isArray(req.body?.symbols)
      ? Array.from(
          new Set(
            req.body.symbols.map((s: unknown) => String(s).trim().toUpperCase()).filter(Boolean)
          )
        )
      : [];

    await query('DELETE FROM watchlist_items WHERE watchlist_id = $1', [req.params.id]);
    for (let i = 0; i < symbols.length; i++) {
      await query(
        'INSERT INTO watchlist_items (watchlist_id, symbol, position) VALUES ($1, $2, $3)',
        [req.params.id, symbols[i], i]
      );
    }
    res.json({ id: owner.rows[0].id, name: owner.rows[0].name, symbols });
  })
);
