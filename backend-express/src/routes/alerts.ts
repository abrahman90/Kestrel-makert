import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { asyncHandler, HttpError } from '../middleware/errorHandler.js';
import { alertEngine } from '../services/marketData/alertEngine.js';
import { isSymbolHiddenInLiveMode, marketDataEngine } from '../services/marketData/ohlcEngine.js';
import { buildAlertEmailHtml, isSmtpConfigured, sendEmailWithRetry } from '../services/emailService.js';

export const alertsRouter = Router();
export const notificationsRouter = Router();
export const cronRouter = Router();

interface AlertRow {
  id: string;
  symbol: string;
  condition: string;
  target_price: number;
  status: string;
  notification_method: string[];
  note: string;
  expires_at: Date;
  triggered_at: Date | null;
  version: number;
  created_at: Date;
}

function formatAlert(r: AlertRow) {
  const noLiveData = isSymbolHiddenInLiveMode(r.symbol);
  return {
    id: r.id,
    symbol: r.symbol,
    condition: r.condition,
    targetPrice: Number(r.target_price),
    status: r.status,
    notificationMethod: Array.isArray(r.notification_method) ? r.notification_method : ['In-App'],
    note: r.note || '',
    expiresAt: r.expires_at instanceof Date ? r.expires_at.toISOString() : String(r.expires_at),
    triggeredAt: r.triggered_at ? new Date(r.triggered_at).toISOString() : undefined,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    version: r.version,
    liveDataAvailable: !noLiveData,
    feedStatus: noLiveData ? 'NO_LIVE_DATA' : 'LIVE',
    dataWarning: noLiveData ? 'No live data source available for this symbol' : undefined,
  };
}

alertsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const evaluateFlag = String(req.query.evaluate || '').trim().toLowerCase();
    if (evaluateFlag === '1' || evaluateFlag === 'true') {
      await alertEngine.evaluateUserActiveAlertsNow(req.user!.userId);
    }
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const r = status
      ? await query<AlertRow>(
          'SELECT * FROM price_alerts WHERE user_id = $1 AND status = $2 ORDER BY created_at DESC',
          [req.user!.userId, status]
        )
      : await query<AlertRow>(
          'SELECT * FROM price_alerts WHERE user_id = $1 ORDER BY created_at DESC',
          [req.user!.userId]
        );
    res.setHeader('Cache-Control', 'no-store');
    res.json(r.rows.map(formatAlert));
  })
);

alertsRouter.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const condition = String(req.body?.condition || 'Crossing Up').trim();
    const targetPrice = Number(req.body?.targetPrice);
    if (!symbol || !Number.isFinite(targetPrice) || targetPrice <= 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Valid symbol and targetPrice are required');
    }
    if (isSymbolHiddenInLiveMode(symbol)) {
      throw new HttpError(
        422,
        'NO_LIVE_DATA',
        `No live data source is currently available for ${symbol}.`
      );
    }
    const methods = Array.isArray(req.body?.notificationMethod)
      ? req.body.notificationMethod
      : ['In-App', 'Email'];
    const expiresAt = req.body?.expiresAt
      ? new Date(String(req.body.expiresAt))
      : new Date(Date.now() + 30 * 24 * 3600 * 1000);
    const note = String(req.body?.note || '');
    const currentPrice = marketDataEngine.getLivePrice(symbol);

    const inserted = await query<AlertRow>(
      `INSERT INTO price_alerts (user_id, symbol, condition, target_price, notification_method, note, last_price, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8) RETURNING *`,
      [req.user!.userId, symbol, condition, targetPrice, JSON.stringify(methods), note, currentPrice, expiresAt]
    );
    await alertEngine.reloadActiveAlerts();
    res.status(201).json(formatAlert(inserted.rows[0]));
  })
);

alertsRouter.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const updated = await query<AlertRow>(
      `UPDATE price_alerts
       SET condition = COALESCE($1, condition),
           target_price = COALESCE($2, target_price),
           notification_method = COALESCE($3::jsonb, notification_method),
           note = COALESCE($4, note),
           expires_at = COALESCE($5, expires_at),
           version = version + 1,
           updated_at = NOW()
       WHERE id = $6 AND user_id = $7 RETURNING *`,
      [
        typeof req.body?.condition === 'string' ? req.body.condition : null,
        typeof req.body?.targetPrice === 'number' ? req.body.targetPrice : null,
        Array.isArray(req.body?.notificationMethod) ? JSON.stringify(req.body.notificationMethod) : null,
        typeof req.body?.note === 'string' ? req.body.note : null,
        req.body?.expiresAt ? new Date(String(req.body.expiresAt)) : null,
        req.params.id,
        req.user!.userId,
      ]
    );
    if (!updated.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Alert not found');
    void alertEngine.reloadActiveAlerts();
    res.json(formatAlert(updated.rows[0]));
  })
);

alertsRouter.post(
  '/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    const updated = await query<AlertRow>(
      `UPDATE price_alerts SET status = 'Cancelled', version = version + 1, updated_at = NOW()
       WHERE id = $1 AND user_id = $2 RETURNING *`,
      [req.params.id, req.user!.userId]
    );
    if (!updated.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Alert not found');
    void alertEngine.reloadActiveAlerts();
    res.json(formatAlert(updated.rows[0]));
  })
);

alertsRouter.post(
  '/:id/reactivate',
  requireAuth,
  asyncHandler(async (req, res) => {
    const nextExp = req.body?.expiresAt
      ? new Date(String(req.body.expiresAt))
      : new Date(Date.now() + 30 * 24 * 3600 * 1000);
    const updated = await query<AlertRow>(
      `UPDATE price_alerts SET status = 'Active', triggered_at = NULL, expires_at = $1, version = version + 1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3 RETURNING *`,
      [nextExp, req.params.id, req.user!.userId]
    );
    if (!updated.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Alert not found');
    void alertEngine.reloadActiveAlerts();
    res.json(formatAlert(updated.rows[0]));
  })
);

alertsRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await query('DELETE FROM price_alerts WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user!.userId,
    ]);
    void alertEngine.reloadActiveAlerts();
    res.status(204).send();
  })
);

// --- Notifications ---
notificationsRouter.get(
  '/unread-count',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [req.user!.userId]
    );
    res.json({ unreadCount: Number(r.rows[0]?.count || 0) });
  })
);

notificationsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const page = Math.max(0, Number(req.query.page) || 0);
    const size = Math.max(1, Math.min(100, Number(req.query.size) || 30));
    const unreadOnly = req.query.unread === 'true';

    const where = unreadOnly ? 'user_id = $1 AND read_at IS NULL' : 'user_id = $1';
    const totalRes = await query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notifications WHERE ${where}`,
      [req.user!.userId]
    );
    const totalElements = Number(totalRes.rows[0]?.count || 0);

    const rowsRes = await query<{
      id: string;
      alert_id: string | null;
      channel: string;
      message: string;
      delivery_status: string;
      failure_reason: string | null;
      sent_at: Date;
      read_at: Date | null;
    }>(
      `SELECT id, alert_id, channel, message, delivery_status, failure_reason, sent_at, read_at
       FROM notifications
       WHERE ${where}
       ORDER BY sent_at DESC
       LIMIT $2 OFFSET $3`,
      [req.user!.userId, size, page * size]
    );

    res.json({
      items: rowsRes.rows.map((n) => ({
        id: n.id,
        alertId: n.alert_id,
        channel: n.channel,
        message: n.message,
        deliveryStatus: n.delivery_status,
        failureReason: n.failure_reason,
        sentAt: n.sent_at.toISOString(),
        readAt: n.read_at ? n.read_at.toISOString() : null,
        read: n.read_at !== null,
      })),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    });
  })
);

notificationsRouter.post(
  '/read-all',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await query(
      'UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL',
      [req.user!.userId]
    );
    res.json({ updatedCount: r.rowCount || 0 });
  })
);

notificationsRouter.post(
  '/test-email',
  requireAuth,
  rateLimit({ keyPrefix: 'test-email', maxRequests: 3, windowMs: 3600_000, keyByUser: true }),
  asyncHandler(async (req, res) => {
    const uRes = await query<{ email: string; timezone: string }>(
      `SELECT u.email, COALESCE(s.timezone, 'UTC') AS timezone
       FROM users u LEFT JOIN user_settings s ON s.user_id = u.id
       WHERE u.id = $1`,
      [req.user!.userId]
    );
    const user = uRes.rows[0];
    if (!user) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');

    const payload = buildAlertEmailHtml({
      symbol: 'EUR/USD',
      condition: 'Test Notification',
      targetPrice: 1.075,
      triggeredPrice: 1.075,
      triggeredAtFormatted: new Date().toISOString(),
    });
    const outcome = await sendEmailWithRetry({ to: user.email, ...payload });
    await query(
      `INSERT INTO notifications (user_id, channel, message, delivery_status, failure_reason)
       VALUES ($1, 'EMAIL', $2, $3, $4)`,
      [req.user!.userId, 'Test alert email from Kestrel settings', outcome.status, outcome.failureReason || null]
    );
    res.json({
      status: outcome.status,
      message:
        outcome.status === 'SENT'
          ? 'Test email sent successfully.'
          : outcome.failureReason || 'SMTP not configured.',
      recipient: user.email,
    });
  })
);

notificationsRouter.get(
  '/email-status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const uRes = await query<{ email: string; notify_email: boolean }>(
      `SELECT u.email, COALESCE(s.notify_email, TRUE) AS notify_email
       FROM users u LEFT JOIN user_settings s ON s.user_id = u.id
       WHERE u.id = $1`,
      [req.user!.userId]
    );
    res.json({
      smtpConfigured: isSmtpConfigured(),
      notifyEmail: uRes.rows[0]?.notify_email ?? true,
      recipient: uRes.rows[0]?.email ?? '',
    });
  })
);

/**
 * Strictly requires CRON_SECRET to be configured and matched via constant-time comparison.
 */
export function assertValidCronSecret(
  configuredSecret: string | undefined | null,
  authHeader: string,
  querySecret: string
): void {
  const expected = (configuredSecret || '').trim();
  if (!expected) {
    throw new HttpError(
      503,
      'CRON_NOT_CONFIGURED',
      'CRON_SECRET is required and not configured on this server'
    );
  }
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const candidate = bearer || querySecret.trim();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (
    candidateBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(candidateBuf, expectedBuf)
  ) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Invalid or missing cron secret');
  }
}

// Server-side scheduled alert evaluation endpoint (keeps alerts firing even when all browsers are closed)
const handleEvaluateAlertsCron = asyncHandler(async (req, res) => {
  assertValidCronSecret(
    config.cronSecret,
    req.header('authorization') || '',
    typeof req.query.secret === 'string' ? req.query.secret : ''
  );
  const summary = await alertEngine.evaluateAllActiveAlertsNow();
  const emailRetries = await alertEngine.runEmailRetryPass();
  res.json({
    ok: true,
    smtpConfigured: isSmtpConfigured(),
    evaluatedAt: new Date().toISOString(),
    ...summary,
    emailRetries,
  });
});

cronRouter.get('/evaluate-alerts', handleEvaluateAlertsCron);
cronRouter.post('/evaluate-alerts', handleEvaluateAlertsCron);
