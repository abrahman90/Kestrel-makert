import { Request, Router } from 'express';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { queryAdminChartAnalytics } from '../services/chartAnalyticsService.js';
import { marketDataEngine } from '../services/marketData/ohlcEngine.js';
import { marketWsHub } from '../services/wsHub.js';
import { getNewsAdminSummary, syncFinnhubNewsIfConfigured } from './news.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);

const DB_TO_UI_ASSET_CLASS: Record<string, 'Indices' | 'Forex' | 'Crypto' | 'Stocks' | 'Commodities'> = {
  INDEX: 'Indices',
  INDICES: 'Indices',
  FOREX: 'Forex',
  CRYPTO: 'Crypto',
  STOCK: 'Stocks',
  STOCKS: 'Stocks',
  COMMODITY: 'Commodities',
  COMMODITIES: 'Commodities',
};

const UI_TO_DB_ASSET_CLASS: Record<string, string> = {
  INDEX: 'INDEX',
  INDICES: 'INDEX',
  FOREX: 'FOREX',
  CRYPTO: 'CRYPTO',
  STOCK: 'STOCK',
  STOCKS: 'STOCK',
  COMMODITY: 'COMMODITY',
  COMMODITIES: 'COMMODITY',
};

function toUiAssetClass(raw: string): 'Indices' | 'Forex' | 'Crypto' | 'Stocks' | 'Commodities' {
  return DB_TO_UI_ASSET_CLASS[raw.toUpperCase()] ?? 'Stocks';
}

function toDbAssetClass(raw: string): string {
  const mapped = UI_TO_DB_ASSET_CLASS[raw.trim().toUpperCase()];
  if (!mapped) {
    throw new HttpError(400, 'VALIDATION_ERROR', `Invalid assetClass: ${raw}`);
  }
  return mapped;
}

export interface AdminUserMutationGuardInput {
  actorUserId: string;
  targetUserId: string;
  currentRole: string;
  currentEnabled: boolean;
  nextRole: string;
  nextEnabled: boolean;
  enabledAdminCount: number;
}

/**
 * Pure guard enforcing self-disable, self-demote, and last-enabled-admin protection.
 */
export function validateAdminUserMutation(input: AdminUserMutationGuardInput): void {
  const isSelf = input.actorUserId === input.targetUserId;
  const currIsAdmin = input.currentRole.toUpperCase() === 'ADMIN';
  const nextIsAdmin = input.nextRole.toUpperCase() === 'ADMIN';

  if (isSelf && !input.nextEnabled) {
    throw new HttpError(400, 'SELF_DISABLE_FORBIDDEN', 'You cannot disable your own admin account');
  }
  if (isSelf && currIsAdmin && !nextIsAdmin) {
    throw new HttpError(400, 'SELF_DEMOTE_FORBIDDEN', 'You cannot demote your own admin role');
  }

  const wasEnabledAdmin = currIsAdmin && input.currentEnabled;
  const staysEnabledAdmin = nextIsAdmin && input.nextEnabled;
  if (wasEnabledAdmin && !staysEnabledAdmin && input.enabledAdminCount <= 1) {
    throw new HttpError(
      400,
      'LAST_ADMIN_PROTECTED',
      'Cannot disable or demote the last enabled administrator'
    );
  }
}

async function recordAdminAudit(
  req: Request,
  action: string,
  targetType: string,
  targetId: string,
  details?: Record<string, unknown>
): Promise<void> {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || null;
  await query(
    `INSERT INTO admin_audit_log (admin_user_id, action, target_type, target_id, details, request_ip)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [req.user!.userId, action, targetType, targetId, details ? JSON.stringify(details) : null, ip]
  );
}

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  role_title: string;
  role: string;
  enabled: boolean;
  created_at: Date;
  avatar_path: string | null;
  avatar_version: number;
}

function formatAdminUser(row: AdminUserRow) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    roleTitle: row.role_title,
    role: row.role,
    enabled: row.enabled,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    avatarUrl: row.avatar_path ? `/api/v1/users/${row.id}/avatar?v=${row.avatar_version}` : null,
    avatarVersion: row.avatar_version,
  };
}

interface SymbolRow {
  id: number;
  symbol: string;
  name: string;
  exchange: string;
  asset_class: string;
  sector: string;
  price_scale: number;
  active: boolean;
}

function formatAdminSymbol(row: SymbolRow) {
  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    exchange: row.exchange,
    assetClass: toUiAssetClass(row.asset_class),
    sector: row.sector,
    priceScale: row.price_scale,
    active: row.active,
  };
}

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

function formatSystemTemplate(row: TemplateRow) {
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

// 1. GET /api/v1/admin/stats
adminRouter.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const [userCounts, symCounts, alertCounts, notifRes, emailNotifRes, candleCounts, news] =
      await Promise.all([
        query<{ total: string; enabled: string; enabled_admins: string }>(
          `SELECT COUNT(*)::text AS total,
                  COUNT(*) FILTER (WHERE enabled = TRUE)::text AS enabled,
                  COUNT(*) FILTER (WHERE enabled = TRUE AND UPPER(role) = 'ADMIN')::text AS enabled_admins
           FROM users`
        ),
        query<{ total: string; active: string }>(
          `SELECT COUNT(*)::text AS total,
                  COUNT(*) FILTER (WHERE active = TRUE)::text AS active
           FROM symbols`
        ),
        query<{ active_alerts: string }>(
          `SELECT COUNT(*)::text AS active_alerts FROM price_alerts WHERE status = 'Active'`
        ),
        query<{ delivery_status: string; cnt: string }>(
          `SELECT delivery_status, COUNT(*)::text AS cnt FROM notifications GROUP BY delivery_status`
        ),
        query<{ delivery_status: string; cnt: string }>(
          `SELECT delivery_status, COUNT(*)::text AS cnt FROM notifications WHERE UPPER(channel) = 'EMAIL' GROUP BY delivery_status`
        ),
        query<{ timeframe: string; cnt: string }>(
          `SELECT timeframe, COUNT(*)::text AS cnt FROM candles GROUP BY timeframe`
        ),
        getNewsAdminSummary(),
      ]);

    const notificationsByStatus: Record<string, number> = {
      PENDING: 0,
      SENT: 0,
      FAILED: 0,
      SKIPPED: 0,
    };
    for (const r of notifRes.rows) {
      notificationsByStatus[r.delivery_status] = Number(r.cnt);
    }

    const emailNotificationsByStatus: Record<string, number> = {
      PENDING: 0,
      SENT: 0,
      FAILED: 0,
      SKIPPED: 0,
    };
    for (const r of emailNotifRes.rows) {
      emailNotificationsByStatus[r.delivery_status] = Number(r.cnt);
    }

    const approxCandlesByTimeframe: Record<string, number> = {};
    for (const r of candleCounts.rows) {
      approxCandlesByTimeframe[r.timeframe] = Number(r.cnt);
    }

    res.json({
      totalUsers: Number(userCounts.rows[0]?.total || 0),
      enabledUsers: Number(userCounts.rows[0]?.enabled || 0),
      enabledAdmins: Number(userCounts.rows[0]?.enabled_admins || 0),
      totalSymbols: Number(symCounts.rows[0]?.total || 0),
      activeSymbols: Number(symCounts.rows[0]?.active || 0),
      activeAlerts: Number(alertCounts.rows[0]?.active_alerts || 0),
      notificationsByStatus,
      emailNotificationsByStatus,
      approxCandlesByTimeframe,
      activeWebSocketConnections: marketWsHub.activeConnectionCount(),
      lastTickTimeByProvider: marketDataEngine.getLastTickTimeByProvider(),
      kafkaConsumerLag: null,
      kafkaLagByGroup: [],
      newsProviderState: news.state,
      lastNewsSyncAt: news.lastSyncAt,
      news,
    });
  })
);

// 2. GET /api/v1/admin/candle-history
adminRouter.get(
  '/candle-history',
  asyncHandler(async (req, res) => {
    const symbolFilter =
      typeof req.query.symbol === 'string' && req.query.symbol.trim()
        ? req.query.symbol.trim().toUpperCase()
        : null;
    const tfFilter =
      typeof req.query.timeframe === 'string' && req.query.timeframe.trim()
        ? req.query.timeframe.trim()
        : null;

    const params: unknown[] = [];
    const conditions: string[] = [];
    if (symbolFilter) {
      params.push(symbolFilter);
      conditions.push(`s.symbol = $${params.length}`);
    }
    if (tfFilter) {
      params.push(tfFilter);
      conditions.push(`c.timeframe = $${params.length}`);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const r = await query<{
      symbol: string;
      timeframe: string;
      stored_bars: string;
      oldest_open_time: Date | null;
      newest_open_time: Date | null;
      provider: string | null;
    }>(
      `SELECT s.symbol,
              c.timeframe,
              COUNT(*)::text AS stored_bars,
              MIN(c.open_time) AS oldest_open_time,
              MAX(c.open_time) AS newest_open_time,
              MAX(c.data_source) AS provider
       FROM candles c
       JOIN symbols s ON s.id = c.symbol_id
       ${whereClause}
       GROUP BY s.symbol, c.timeframe
       ORDER BY s.symbol ASC, c.timeframe ASC`,
      params
    );

    const targetBars = config.plans.freeMaxHistoryBars;
    let totalStoredBars = 0;
    const series = r.rows.map((row) => {
      const stored = Number(row.stored_bars || 0);
      totalStoredBars += stored;
      const status = stored >= targetBars ? 'COMPLETE' : stored > 0 ? 'PARTIAL' : 'PENDING';
      return {
        symbol: row.symbol,
        timeframe: row.timeframe,
        storedBars: stored,
        targetBars,
        providerDepthBars: stored,
        provider: row.provider || 'database',
        status,
        oldestOpenTime: row.oldest_open_time ? row.oldest_open_time.toISOString() : null,
        newestOpenTime: row.newest_open_time ? row.newest_open_time.toISOString() : null,
        lastError: null,
        updatedAt: row.newest_open_time ? row.newest_open_time.toISOString() : null,
      };
    });

    res.json({
      totalSeries: series.length,
      totalStoredBars,
      series,
    });
  })
);

// 3. GET /api/v1/admin/chart-analytics
adminRouter.get(
  '/chart-analytics',
  asyncHandler(async (req, res) => {
    const result = await queryAdminChartAnalytics({
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      symbol: typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      timeframe: typeof req.query.timeframe === 'string' ? req.query.timeframe : undefined,
      perfMode: typeof req.query.perfMode === 'string' ? req.query.perfMode : undefined,
    });
    res.json(result);
  })
);

// 4. GET /api/v1/admin/news/status
adminRouter.get(
  '/news/status',
  asyncHandler(async (_req, res) => {
    res.json(await getNewsAdminSummary());
  })
);

// 5. POST /api/v1/admin/news/sync
adminRouter.post(
  '/news/sync',
  asyncHandler(async (req, res) => {
    const result = await syncFinnhubNewsIfConfigured();
    await recordAdminAudit(req, 'NEWS_SYNC', 'news', 'finnhub', result);
    res.json(result);
  })
);

// 6. POST /api/v1/admin/market/unsupported-cache/clear
adminRouter.post(
  '/market/unsupported-cache/clear',
  asyncHandler(async (req, res) => {
    marketDataEngine.clearCaches();
    await recordAdminAudit(req, 'CLEAR_MARKET_CACHE', 'market', 'caches', { cleared: true });
    res.json({ cleared: true });
  })
);

// 7. GET /api/v1/admin/users
adminRouter.get(
  '/users',
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.min(200, Math.max(1, Number(req.query.size) || 20));
    const offset = page * size;

    const params: unknown[] = [];
    const conditions: string[] = [];

    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      params.push(`%${req.query.q.trim().toLowerCase()}%`);
      conditions.push(`(LOWER(email) LIKE $${params.length} OR LOWER(full_name) LIKE $${params.length})`);
    }
    if (typeof req.query.role === 'string' && req.query.role.trim() && req.query.role !== 'ALL') {
      params.push(req.query.role.trim().toUpperCase());
      conditions.push(`UPPER(role) = $${params.length}`);
    }
    if (req.query.enabled === 'true' || req.query.enabled === 'false') {
      params.push(req.query.enabled === 'true');
      conditions.push(`enabled = $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM users ${where}`,
      params
    );

    const dataParams = [...params, size, offset];
    const rowsRes = await query<AdminUserRow>(
      `SELECT id, email, full_name, role_title, role, enabled, created_at, avatar_path, avatar_version
       FROM users ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      dataParams
    );

    const totalElements = Number(countRes.rows[0]?.cnt || 0);
    res.json({
      items: rowsRes.rows.map(formatAdminUser),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    });
  })
);

// 8. GET /api/v1/admin/users/:id
adminRouter.get(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const r = await query<AdminUserRow>(
      `SELECT id, email, full_name, role_title, role, enabled, created_at, avatar_path, avatar_version
       FROM users WHERE id = $1`,
      [id]
    );
    if (!r.rows[0]) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');
    res.json(formatAdminUser(r.rows[0]));
  })
);

// 9. PATCH /api/v1/admin/users/:id
adminRouter.patch(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const existingRes = await query<AdminUserRow>(
      `SELECT id, email, full_name, role_title, role, enabled, created_at, avatar_path, avatar_version
       FROM users WHERE id = $1`,
      [id]
    );
    const target = existingRes.rows[0];
    if (!target) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');

    const nextEnabled =
      typeof req.body?.enabled === 'boolean' ? req.body.enabled : target.enabled;
    const rawRole = req.body?.role !== undefined ? String(req.body.role).trim().toUpperCase() : target.role;
    if (rawRole !== 'USER' && rawRole !== 'ADMIN') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'role must be USER or ADMIN');
    }

    const adminCntRes = await query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM users WHERE enabled = TRUE AND UPPER(role) = 'ADMIN'`
    );
    const enabledAdminCount = Number(adminCntRes.rows[0]?.cnt || 0);

    validateAdminUserMutation({
      actorUserId: req.user!.userId,
      targetUserId: target.id,
      currentRole: target.role,
      currentEnabled: target.enabled,
      nextRole: rawRole,
      nextEnabled,
      enabledAdminCount,
    });

    const updated = await query<AdminUserRow>(
      `UPDATE users
       SET enabled = $1, role = $2, updated_at = NOW()
       WHERE id = $3
       RETURNING id, email, full_name, role_title, role, enabled, created_at, avatar_path, avatar_version`,
      [nextEnabled, rawRole, id]
    );

    await recordAdminAudit(req, 'UPDATE_USER', 'user', id, {
      previousRole: target.role,
      nextRole: rawRole,
      previousEnabled: target.enabled,
      nextEnabled,
    });

    res.json(formatAdminUser(updated.rows[0]));
  })
);

// 10. GET /api/v1/admin/symbols
adminRouter.get(
  '/symbols',
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.min(500, Math.max(1, Number(req.query.size) || 100));
    const offset = page * size;

    const [countRes, rowsRes] = await Promise.all([
      query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM symbols'),
      query<SymbolRow>(
        'SELECT id, symbol, name, exchange, asset_class, sector, price_scale, active FROM symbols ORDER BY id ASC LIMIT $1 OFFSET $2',
        [size, offset]
      ),
    ]);

    const totalElements = Number(countRes.rows[0]?.cnt || 0);
    res.json({
      items: rowsRes.rows.map(formatAdminSymbol),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    });
  })
);

// 11. POST /api/v1/admin/symbols
adminRouter.post(
  '/symbols',
  asyncHandler(async (req, res) => {
    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const exchange = String(req.body?.exchange || '').trim();
    const assetClass = toDbAssetClass(String(req.body?.assetClass || ''));
    const sector = String(req.body?.sector || 'General').trim();
    const priceScale = Math.min(8, Math.max(0, Number(req.body?.priceScale ?? 2)));

    if (!symbol || !name || !exchange) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'symbol, name, and exchange are required');
    }

    const inserted = await query<SymbolRow>(
      `INSERT INTO symbols (symbol, name, exchange, asset_class, sector, price_scale, active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)
       RETURNING id, symbol, name, exchange, asset_class, sector, price_scale, active`,
      [symbol, name, exchange, assetClass, sector, priceScale]
    );

    await marketDataEngine.reloadSymbols();
    await recordAdminAudit(req, 'CREATE_SYMBOL', 'symbol', symbol, {
      name,
      exchange,
      assetClass,
      priceScale,
    });

    res.status(201).json(formatAdminSymbol(inserted.rows[0]));
  })
);

// 12. PATCH /api/v1/admin/symbols/:id
adminRouter.patch(
  '/symbols/:id',
  asyncHandler(async (req, res) => {
    const id = Number(String(req.params.id));
    if (!Number.isInteger(id) || id <= 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid symbol id');
    }

    const existing = await query<SymbolRow>(
      'SELECT id, symbol, name, exchange, asset_class, sector, price_scale, active FROM symbols WHERE id = $1',
      [id]
    );
    const curr = existing.rows[0];
    if (!curr) throw new HttpError(404, 'SYMBOL_NOT_FOUND', 'Symbol not found');

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : curr.name;
    const exchange =
      req.body?.exchange !== undefined ? String(req.body.exchange).trim() : curr.exchange;
    const assetClass =
      req.body?.assetClass !== undefined ? toDbAssetClass(String(req.body.assetClass)) : curr.asset_class;
    const sector = req.body?.sector !== undefined ? String(req.body.sector).trim() : curr.sector;
    const priceScale =
      req.body?.priceScale !== undefined
        ? Math.min(8, Math.max(0, Number(req.body.priceScale)))
        : curr.price_scale;
    const active = typeof req.body?.active === 'boolean' ? req.body.active : curr.active;

    const updated = await query<SymbolRow>(
      `UPDATE symbols
       SET name = $1, exchange = $2, asset_class = $3, sector = $4, price_scale = $5, active = $6
       WHERE id = $7
       RETURNING id, symbol, name, exchange, asset_class, sector, price_scale, active`,
      [name, exchange, assetClass, sector, priceScale, active, id]
    );

    await marketDataEngine.reloadSymbols();
    await recordAdminAudit(req, 'UPDATE_SYMBOL', 'symbol', curr.symbol, {
      active,
      priceScale,
      assetClass,
    });

    res.json(formatAdminSymbol(updated.rows[0]));
  })
);

// 13. GET /api/v1/admin/drawing-templates
adminRouter.get(
  '/drawing-templates',
  asyncHandler(async (_req, res) => {
    const r = await query<TemplateRow>(
      `SELECT * FROM drawing_templates
       WHERE user_id IS NULL AND is_system_default = TRUE
       ORDER BY tool_type ASC, created_at ASC`
    );
    res.json(r.rows.map(formatSystemTemplate));
  })
);

// 14. POST /api/v1/admin/drawing-templates
adminRouter.post(
  '/drawing-templates',
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    const tool = String(req.body?.tool || '').trim();
    const category = String(req.body?.category || 'lines').trim();
    const configObj = req.body?.config || {};
    const isDefaultForTool = Boolean(req.body?.isDefaultForTool);

    if (!name || !tool) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'name and tool are required');
    }

    if (isDefaultForTool) {
      await query(
        `UPDATE drawing_templates SET is_default_for_tool = FALSE
         WHERE user_id IS NULL AND is_system_default = TRUE AND tool_type = $1`,
        [tool]
      );
    }

    const inserted = await query<TemplateRow>(
      `INSERT INTO drawing_templates (user_id, tool_type, category, name, style, is_system_default, is_default_for_tool)
       VALUES (NULL, $1, $2, $3, $4::jsonb, TRUE, $5)
       RETURNING *`,
      [tool, category, name, JSON.stringify(configObj), isDefaultForTool]
    );

    await recordAdminAudit(req, 'CREATE_SYSTEM_TEMPLATE', 'drawing_template', inserted.rows[0].id, {
      name,
      tool,
    });

    res.status(201).json(formatSystemTemplate(inserted.rows[0]));
  })
);

// 15. PATCH /api/v1/admin/drawing-templates/:id
adminRouter.patch(
  '/drawing-templates/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const existing = await query<TemplateRow>(
      `SELECT * FROM drawing_templates WHERE id = $1 AND user_id IS NULL AND is_system_default = TRUE`,
      [id]
    );
    const curr = existing.rows[0];
    if (!curr) throw new HttpError(404, 'NOT_FOUND', 'System template not found');

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : curr.name;
    const style = req.body?.config !== undefined ? req.body.config : curr.style;
    const isDefaultForTool =
      typeof req.body?.isDefaultForTool === 'boolean'
        ? req.body.isDefaultForTool
        : curr.is_default_for_tool;

    if (isDefaultForTool) {
      await query(
        `UPDATE drawing_templates SET is_default_for_tool = FALSE
         WHERE user_id IS NULL AND is_system_default = TRUE AND tool_type = $1 AND id <> $2`,
        [curr.tool_type, id]
      );
    }

    const updated = await query<TemplateRow>(
      `UPDATE drawing_templates
       SET name = $1, style = $2::jsonb, is_default_for_tool = $3, updated_at = NOW()
       WHERE id = $4 AND user_id IS NULL AND is_system_default = TRUE
       RETURNING *`,
      [name, JSON.stringify(style), isDefaultForTool, id]
    );

    await recordAdminAudit(req, 'UPDATE_SYSTEM_TEMPLATE', 'drawing_template', id, {
      name,
      isDefaultForTool,
    });

    res.json(formatSystemTemplate(updated.rows[0]));
  })
);

// 16. DELETE /api/v1/admin/drawing-templates/:id
adminRouter.delete(
  '/drawing-templates/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const del = await query(
      `DELETE FROM drawing_templates WHERE id = $1 AND user_id IS NULL AND is_system_default = TRUE`,
      [id]
    );
    if (del.rowCount === 0) {
      throw new HttpError(404, 'NOT_FOUND', 'System template not found');
    }
    await recordAdminAudit(req, 'DELETE_SYSTEM_TEMPLATE', 'drawing_template', id);
    res.status(204).send();
  })
);

// 17. GET /api/v1/admin/audit-log
adminRouter.get(
  '/audit-log',
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.min(200, Math.max(1, Number(req.query.size) || 20));
    const offset = page * size;

    const [countRes, rowsRes] = await Promise.all([
      query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM admin_audit_log'),
      query<{
        id: string;
        admin_user_id: string;
        action: string;
        target_type: string;
        target_id: string;
        details: Record<string, unknown> | null;
        request_ip: string | null;
        created_at: Date;
      }>(
        `SELECT id, admin_user_id, action, target_type, target_id, details, request_ip, created_at
         FROM admin_audit_log
         ORDER BY created_at DESC
         LIMIT $1 OFFSET $2`,
        [size, offset]
      ),
    ]);

    const totalElements = Number(countRes.rows[0]?.cnt || 0);
    res.json({
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        adminUserId: r.admin_user_id,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        details: r.details,
        requestIp: r.request_ip,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      })),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    });
  })
);
