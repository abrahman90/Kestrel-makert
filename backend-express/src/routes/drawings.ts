import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';

export const drawingsRouter = Router();
export const drawingTemplatesRouter = Router();

interface DrawingRow {
  id: string;
  symbol: string;
  tool: string;
  layout_id: string | null;
  points: unknown[];
  payload: Record<string, unknown>;
  version: number;
  created_at: Date;
  updated_at: Date;
}

function formatDrawing(row: DrawingRow) {
  return {
    ...(row.payload || {}),
    id: row.id,
    symbol: row.symbol,
    tool: row.tool,
    layoutId: row.layout_id,
    points: row.points || [],
    version: row.version,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function parseVersionHeader(ifMatch?: string, bodyVersion?: unknown): number | undefined {
  if (typeof bodyVersion === 'number' && Number.isFinite(bodyVersion)) return bodyVersion;
  if (ifMatch) {
    const clean = ifMatch.replace(/"/g, '').trim();
    const n = Number.parseInt(clean, 10);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

drawingsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const symbol = String(req.query.symbol || '').trim().toUpperCase();
    const layoutId = typeof req.query.layoutId === 'string' && req.query.layoutId ? req.query.layoutId : null;
    if (!symbol) throw new HttpError(400, 'VALIDATION_ERROR', 'symbol query parameter is required');

    const r = layoutId
      ? await query<DrawingRow>(
          `SELECT * FROM chart_drawings WHERE user_id = $1 AND symbol = $2 AND (layout_id = $3 OR layout_id IS NULL) ORDER BY created_at ASC`,
          [req.user!.userId, symbol, layoutId]
        )
      : await query<DrawingRow>(
          `SELECT * FROM chart_drawings WHERE user_id = $1 AND symbol = $2 ORDER BY created_at ASC`,
          [req.user!.userId, symbol]
        );
    res.json(r.rows.map(formatDrawing));
  })
);

drawingsRouter.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const symbol = String(body.symbol || '').trim().toUpperCase();
    const tool = String(body.tool || '').trim();
    const points = Array.isArray(body.points) ? body.points : [];
    if (!symbol || !tool || points.length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'symbol, tool, and points are required');
    }
    const layoutId = typeof body.layoutId === 'string' && body.layoutId ? body.layoutId : null;
    const { symbol: _s, tool: _t, points: _p, layoutId: _l, id: _i, version: _v, ...rest } = body;
    void _s; void _t; void _p; void _l; void _i; void _v;

    const inserted = await query<DrawingRow>(
      `INSERT INTO chart_drawings (user_id, layout_id, symbol, tool, points, payload)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) RETURNING *`,
      [req.user!.userId, layoutId, symbol, tool, JSON.stringify(points), JSON.stringify(rest)]
    );
    res.status(201).json(formatDrawing(inserted.rows[0]));
  })
);

drawingsRouter.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const existing = await query<DrawingRow>(
      'SELECT * FROM chart_drawings WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    const cur = existing.rows[0];
    if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Drawing not found');

    const body = (req.body || {}) as Record<string, unknown>;
    const expectedVer = parseVersionHeader(req.header('If-Match'), body.version);
    if (expectedVer !== undefined && expectedVer !== cur.version) {
      throw new HttpError(409, 'VERSION_CONFLICT', 'Drawing was modified concurrently', {
        currentVersion: cur.version,
      });
    }

    const nextPoints = Array.isArray(body.points) ? body.points : cur.points;
    const { symbol: _s, tool: _t, points: _p, layoutId: _l, id: _i, version: _v, ...patch } = body;
    void _s; void _t; void _p; void _l; void _i; void _v;
    const mergedPayload = { ...(cur.payload || {}), ...patch };

    const updated = await query<DrawingRow>(
      `UPDATE chart_drawings
       SET points = $1::jsonb, payload = $2::jsonb, version = version + 1, updated_at = NOW()
       WHERE id = $3 AND user_id = $4 RETURNING *`,
      [JSON.stringify(nextPoints), JSON.stringify(mergedPayload), cur.id, req.user!.userId]
    );
    res.json(formatDrawing(updated.rows[0]));
  })
);

drawingsRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await query('DELETE FROM chart_drawings WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user!.userId,
    ]);
    res.status(204).send();
  })
);

drawingsRouter.post(
  '/bulk',
  requireAuth,
  asyncHandler(async (req, res) => {
    const creates = Array.isArray(req.body?.creates) ? req.body.creates : [];
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    const deletes = Array.isArray(req.body?.deletes) ? req.body.deletes : [];
    const layoutId = typeof req.body?.layoutId === 'string' && req.body.layoutId ? req.body.layoutId : null;

    const createdOut = [];
    for (const c of creates) {
      const sym = String(c.symbol || '').trim().toUpperCase();
      const tool = String(c.tool || '').trim();
      const pts = Array.isArray(c.points) ? c.points : [];
      if (!sym || !tool || pts.length === 0) continue;
      const r = await query<DrawingRow>(
        `INSERT INTO chart_drawings (user_id, layout_id, symbol, tool, points, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) RETURNING *`,
        [req.user!.userId, layoutId, sym, tool, JSON.stringify(pts), JSON.stringify(c)]
      );
      createdOut.push(formatDrawing(r.rows[0]));
    }

    const updatedOut = [];
    for (const u of updates) {
      if (!u.id) continue;
      const r = await query<DrawingRow>(
        `UPDATE chart_drawings
         SET points = COALESCE($1::jsonb, points),
             payload = payload || $2::jsonb,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $3 AND user_id = $4 RETURNING *`,
        [u.points ? JSON.stringify(u.points) : null, JSON.stringify(u), u.id, req.user!.userId]
      );
      if (r.rows[0]) updatedOut.push(formatDrawing(r.rows[0]));
    }

    const deletedIds: string[] = [];
    for (const id of deletes) {
      await query('DELETE FROM chart_drawings WHERE id = $1 AND user_id = $2', [
        id,
        req.user!.userId,
      ]);
      deletedIds.push(String(id));
    }

    res.json({ created: createdOut, updated: updatedOut, deletedIds });
  })
);

// --- Drawing Templates ---
interface TemplateRow {
  id: string;
  user_id: string | null;
  tool_type: string;
  category: string;
  name: string;
  style: Record<string, unknown>;
  is_system_default: boolean;
  is_default_for_tool: boolean;
  created_at: Date;
  updated_at: Date;
}

function formatTemplate(row: TemplateRow) {
  return {
    id: row.id,
    name: row.name,
    tool: row.tool_type,
    category: row.category,
    isSystemDefault: row.is_system_default,
    isDefaultForTool: row.is_default_for_tool,
    config: row.style || {},
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

drawingTemplatesRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const tool = typeof req.query.tool === 'string' ? req.query.tool.trim() : '';
    const r = tool
      ? await query<TemplateRow>(
          `SELECT * FROM drawing_templates WHERE (user_id IS NULL OR user_id = $1) AND tool_type = $2 ORDER BY is_system_default DESC, created_at ASC`,
          [req.user!.userId, tool]
        )
      : await query<TemplateRow>(
          `SELECT * FROM drawing_templates WHERE user_id IS NULL OR user_id = $1 ORDER BY is_system_default DESC, created_at ASC`,
          [req.user!.userId]
        );
    res.json(r.rows.map(formatTemplate));
  })
);

drawingTemplatesRouter.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    const tool = String(req.body?.tool || '').trim();
    const configObj = req.body?.config || {};
    if (!name || !tool) throw new HttpError(400, 'VALIDATION_ERROR', 'name and tool are required');
    const inserted = await query<TemplateRow>(
      `INSERT INTO drawing_templates (user_id, tool_type, category, name, style, is_system_default, is_default_for_tool)
       VALUES ($1, $2, $3, $4, $5::jsonb, FALSE, FALSE) RETURNING *`,
      [req.user!.userId, tool, String(req.body?.category || 'lines'), name, JSON.stringify(configObj)]
    );
    res.status(201).json(formatTemplate(inserted.rows[0]));
  })
);

drawingTemplatesRouter.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const updated = await query<TemplateRow>(
      `UPDATE drawing_templates
       SET name = COALESCE($1, name),
           style = COALESCE($2::jsonb, style),
           updated_at = NOW()
       WHERE id = $3 AND user_id = $4 RETURNING *`,
      [
        typeof req.body?.name === 'string' ? req.body.name.trim() : null,
        req.body?.config ? JSON.stringify(req.body.config) : null,
        req.params.id,
        req.user!.userId,
      ]
    );
    if (updated.rows.length === 0) throw new HttpError(404, 'NOT_FOUND', 'Template not found');
    res.json(formatTemplate(updated.rows[0]));
  })
);

drawingTemplatesRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await query('DELETE FROM drawing_templates WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user!.userId,
    ]);
    res.status(204).send();
  })
);

drawingTemplatesRouter.post(
  '/:id/set-default',
  requireAuth,
  asyncHandler(async (req, res) => {
    const found = await query<TemplateRow>(
      'SELECT * FROM drawing_templates WHERE id = $1 AND (user_id = $2 OR user_id IS NULL)',
      [req.params.id, req.user!.userId]
    );
    const tpl = found.rows[0];
    if (!tpl) throw new HttpError(404, 'NOT_FOUND', 'Template not found');
    await query(
      'UPDATE drawing_templates SET is_default_for_tool = FALSE WHERE user_id = $1 AND tool_type = $2',
      [req.user!.userId, tpl.tool_type]
    );
    const updated = await query<TemplateRow>(
      'UPDATE drawing_templates SET is_default_for_tool = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *',
      [tpl.id]
    );
    res.json(formatTemplate(updated.rows[0]));
  })
);
