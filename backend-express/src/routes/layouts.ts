import crypto from 'node:crypto';
import { Router } from 'express';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { Timeframe, VALID_TIMEFRAMES } from '../services/eventBus.js';
import { marketDataEngine } from '../services/marketData/ohlcEngine.js';

export const layoutsRouter = Router();
export const sharedLayoutsRouter = Router();

interface LayoutRow {
  id: string;
  user_id: string;
  name: string;
  auto_save: boolean;
  data: Record<string, unknown>;
  version: number;
  created_at: Date;
  updated_at: Date;
}

function formatLayout(r: LayoutRow) {
  return {
    id: r.id,
    name: r.name,
    autoSave: r.auto_save,
    data: r.data || {},
    version: r.version,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

layoutsRouter.get(
  '/last-opened',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query<{ last_layout_id: string | null }>(
      'SELECT last_layout_id FROM users WHERE id = $1',
      [req.user!.userId]
    );
    const candidateId = r.rows[0]?.last_layout_id;
    if (candidateId) {
      const exists = await query<{ id: string }>(
        'SELECT id FROM chart_layouts WHERE id = $1 AND user_id = $2',
        [candidateId, req.user!.userId]
      );
      if (exists.rows[0]) {
        res.json({ layoutId: candidateId });
        return;
      }
    }

    const first = await query<{ id: string }>(
      'SELECT id FROM chart_layouts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1',
      [req.user!.userId]
    );
    if (first.rows[0]) {
      await query('UPDATE users SET last_layout_id = $1 WHERE id = $2', [
        first.rows[0].id,
        req.user!.userId,
      ]);
      res.json({ layoutId: first.rows[0].id });
      return;
    }

    const created = await query<{ id: string }>(
      `INSERT INTO chart_layouts (user_id, name, data) VALUES ($1, 'Default', '{}'::jsonb) RETURNING id`,
      [req.user!.userId]
    );
    await query('UPDATE users SET last_layout_id = $1 WHERE id = $2', [
      created.rows[0].id,
      req.user!.userId,
    ]);
    res.json({ layoutId: created.rows[0].id });
  })
);

layoutsRouter.put(
  '/last-opened',
  requireAuth,
  asyncHandler(async (req, res) => {
    const layoutId = String(req.body?.layoutId || '').trim();
    if (!layoutId) throw new HttpError(400, 'VALIDATION_ERROR', 'layoutId is required');
    await query('UPDATE users SET last_layout_id = $1, updated_at = NOW() WHERE id = $2', [
      layoutId,
      req.user!.userId,
    ]);
    res.json({ layoutId });
  })
);

layoutsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [r, userRow] = await Promise.all([
      query<LayoutRow>(
        'SELECT * FROM chart_layouts WHERE user_id = $1 ORDER BY updated_at DESC',
        [req.user!.userId]
      ),
      query<{ last_layout_id: string | null }>(
        'SELECT last_layout_id FROM users WHERE id = $1',
        [req.user!.userId]
      ),
    ]);
    const lastId = userRow.rows[0]?.last_layout_id ?? r.rows[0]?.id ?? null;
    res.json(
      r.rows.map((l) => ({
        id: l.id,
        name: l.name,
        autoSave: l.auto_save,
        version: l.version,
        isLastOpened: l.id === lastId,
        createdAt: l.created_at instanceof Date ? l.created_at.toISOString() : String(l.created_at),
        updatedAt: l.updated_at instanceof Date ? l.updated_at.toISOString() : String(l.updated_at),
      }))
    );
  })
);

layoutsRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query<LayoutRow>(
      'SELECT * FROM chart_layouts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    if (!r.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Layout not found');
    res.json(formatLayout(r.rows[0]));
  })
);

layoutsRouter.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || 'Untitled Layout').trim();
    const data = req.body?.data || {};
    const autoSave = req.body?.autoSave !== false;
    const inserted = await query<LayoutRow>(
      `INSERT INTO chart_layouts (user_id, name, auto_save, data)
       VALUES ($1, $2, $3, $4::jsonb) RETURNING *`,
      [req.user!.userId, name, autoSave, JSON.stringify(data)]
    );
    res.status(201).json(formatLayout(inserted.rows[0]));
  })
);

layoutsRouter.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const existing = await query<LayoutRow>(
      'SELECT * FROM chart_layouts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    const cur = existing.rows[0];
    if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Layout not found');

    const ifMatch = req.header('If-Match')?.replace(/"/g, '').trim();
    const expectedVersion =
      typeof req.body?.version === 'number'
        ? req.body.version
        : ifMatch
        ? Number.parseInt(ifMatch, 10)
        : undefined;
    if (expectedVersion !== undefined && Number.isFinite(expectedVersion) && expectedVersion !== cur.version) {
      throw new HttpError(409, 'VERSION_CONFLICT', 'Layout has a newer server version', {
        currentVersion: cur.version,
      });
    }

    const updated = await query<LayoutRow>(
      `UPDATE chart_layouts
       SET name = COALESCE($1, name),
           auto_save = COALESCE($2, auto_save),
           data = COALESCE($3::jsonb, data),
           version = version + 1,
           updated_at = NOW()
       WHERE id = $4 AND user_id = $5 RETURNING *`,
      [
        typeof req.body?.name === 'string' ? req.body.name.trim() : null,
        typeof req.body?.autoSave === 'boolean' ? req.body.autoSave : null,
        req.body?.data !== undefined ? JSON.stringify(req.body.data) : null,
        cur.id,
        req.user!.userId,
      ]
    );
    res.json(formatLayout(updated.rows[0]));
  })
);

layoutsRouter.post(
  '/:id/copy',
  requireAuth,
  asyncHandler(async (req, res) => {
    const existing = await query<LayoutRow>(
      'SELECT * FROM chart_layouts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    const cur = existing.rows[0];
    if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Layout not found');
    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : `${cur.name} (Copy)`;
    const inserted = await query<LayoutRow>(
      `INSERT INTO chart_layouts (user_id, name, auto_save, data)
       VALUES ($1, $2, $3, $4::jsonb) RETURNING *`,
      [req.user!.userId, nextName, cur.auto_save, JSON.stringify(cur.data)]
    );
    res.status(201).json(formatLayout(inserted.rows[0]));
  })
);

layoutsRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await query('DELETE FROM chart_layouts WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user!.userId,
    ]);
    res.status(204).send();
  })
);

// --- Layout Shares ---
layoutsRouter.post(
  '/:id/shares',
  requireAuth,
  asyncHandler(async (req, res) => {
    const existing = await query<LayoutRow>(
      'SELECT * FROM chart_layouts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    const cur = existing.rows[0];
    if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Layout not found');

    const token = crypto.randomBytes(24).toString('base64url');
    const isSnapshot = Boolean(req.body?.snapshot);
    const expiresAt = req.body?.expiresAt ? new Date(String(req.body.expiresAt)) : null;

    const inserted = await query<{
      id: string;
      token: string;
      is_snapshot: boolean;
      expires_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO layout_shares (layout_id, user_id, token, is_snapshot, snapshot_data, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING id, token, is_snapshot, expires_at, created_at`,
      [cur.id, req.user!.userId, token, isSnapshot, isSnapshot ? JSON.stringify(cur.data) : null, expiresAt]
    );
    const s = inserted.rows[0];
    res.status(201).json({
      id: s.id,
      token: s.token,
      shareUrl: `${config.appPublicUrl}/shared/${s.token}`,
      snapshot: s.is_snapshot,
      expiresAt: s.expires_at ? s.expires_at.toISOString() : null,
      createdAt: s.created_at.toISOString(),
    });
  })
);

layoutsRouter.get(
  '/:id/shares',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query<{
      id: string;
      token: string;
      is_snapshot: boolean;
      expires_at: Date | null;
      revoked: boolean;
      created_at: Date;
    }>(
      `SELECT id, token, is_snapshot, expires_at, revoked, created_at
       FROM layout_shares
       WHERE layout_id = $1 AND user_id = $2 AND revoked = FALSE
       ORDER BY created_at DESC`,
      [req.params.id, req.user!.userId]
    );
    res.json(
      r.rows.map((s) => ({
        id: s.id,
        token: s.token,
        shareUrl: `${config.appPublicUrl}/shared/${s.token}`,
        snapshot: s.is_snapshot,
        expiresAt: s.expires_at ? s.expires_at.toISOString() : null,
        createdAt: s.created_at.toISOString(),
      }))
    );
  })
);

layoutsRouter.delete(
  '/:id/shares/:shareId',
  requireAuth,
  asyncHandler(async (req, res) => {
    await query(
      'UPDATE layout_shares SET revoked = TRUE WHERE id = $1 AND layout_id = $2 AND user_id = $3',
      [req.params.shareId, req.params.id, req.user!.userId]
    );
    res.status(204).send();
  })
);

// --- Public Shared Layout Routes (/api/v1/shared/layouts/:token) ---
async function resolveValidShare(token: string) {
  const r = await query<{
    share_id: string;
    layout_id: string;
    layout_name: string;
    is_snapshot: boolean;
    snapshot_data: Record<string, unknown> | null;
    live_data: Record<string, unknown>;
    expires_at: Date | null;
    revoked: boolean;
  }>(
    `SELECT s.id AS share_id, s.layout_id, l.name AS layout_name, s.is_snapshot,
            s.snapshot_data, l.data AS live_data, s.expires_at, s.revoked
     FROM layout_shares s
     JOIN chart_layouts l ON l.id = s.layout_id
     WHERE s.token = $1`,
    [token]
  );
  const row = r.rows[0];
  if (!row || row.revoked || (row.expires_at && new Date() > new Date(row.expires_at))) {
    throw new HttpError(404, 'SHARE_NOT_FOUND', 'Shared layout link is invalid or expired');
  }
  return row;
}

sharedLayoutsRouter.get(
  '/:token',
  asyncHandler(async (req, res) => {
    const share = await resolveValidShare(String(req.params.token));
    res.json({
      layoutName: share.layout_name,
      snapshot: share.is_snapshot,
      data: share.is_snapshot && share.snapshot_data ? share.snapshot_data : share.live_data,
    });
  })
);

sharedLayoutsRouter.get(
  '/:token/quotes',
  asyncHandler(async (req, res) => {
    await resolveValidShare(String(req.params.token));
    res.json(marketDataEngine.listInstruments());
  })
);

sharedLayoutsRouter.get(
  '/:token/candles',
  asyncHandler(async (req, res) => {
    await resolveValidShare(String(req.params.token));
    const symbol = String(req.query.symbol || 'EUR/USD').trim().toUpperCase();
    const tf = String(req.query.timeframe || '1h');
    const validTf = (VALID_TIMEFRAMES as readonly string[]).includes(tf) ? (tf as Timeframe) : '1h';
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 300));
    const result = await marketDataEngine.getCandles({
      symbol,
      timeframe: validTf,
      limit,
      maxHistoryBars: 500,
    });
    res.json(result.candles);
  })
);

sharedLayoutsRouter.post(
  '/:token/save-copy',
  requireAuth,
  asyncHandler(async (req, res) => {
    const share = await resolveValidShare(String(req.params.token));
    const data = share.is_snapshot && share.snapshot_data ? share.snapshot_data : share.live_data;
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : `${share.layout_name} (Shared Copy)`;
    const inserted = await query<LayoutRow>(
      `INSERT INTO chart_layouts (user_id, name, auto_save, data)
       VALUES ($1, $2, TRUE, $3::jsonb) RETURNING *`,
      [req.user!.userId, name, JSON.stringify(data)]
    );
    res.status(201).json(formatLayout(inserted.rows[0]));
  })
);
