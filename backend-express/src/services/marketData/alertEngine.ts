import crypto from 'node:crypto';
import { query } from '../../db/pool.js';
import { config } from '../../config.js';
import { SlidingWindowLimiter } from '../../cache/memoryStore.js';
import { eventBus, TickEventPayload } from '../eventBus.js';
import { buildAlertEmailHtml, sendEmailWithRetry } from '../emailService.js';
import { dispatchWebhookWithRetry } from '../webhookService.js';

export function evaluateAlertCondition(
  condition: string,
  targetPrice: number,
  currentPrice: number,
  previousPrice: number | null
): boolean {
  switch (condition) {
    case 'Greater Than':
    case 'Price Above':
      return currentPrice >= targetPrice;
    case 'Less Than':
    case 'Price Below':
      return currentPrice <= targetPrice;
    case 'Crossing Up':
      return previousPrice !== null
        ? previousPrice < targetPrice && currentPrice >= targetPrice
        : currentPrice >= targetPrice;
    case 'Crossing Down':
      return previousPrice !== null
        ? previousPrice > targetPrice && currentPrice <= targetPrice
        : currentPrice <= targetPrice;
    case 'Crossing':
      return (
        previousPrice !== null &&
        ((previousPrice < targetPrice && currentPrice >= targetPrice) ||
          (previousPrice > targetPrice && currentPrice <= targetPrice))
      );
    default:
      return false;
  }
}

interface ActiveAlertRow {
  id: string;
  user_id: string;
  symbol: string;
  condition: string;
  target_price: number;
  notification_method: string[];
  last_price: number | null;
  expires_at: Date;
}

class AlertEvaluationEngine {
  private lastPriceBySymbol = new Map<string, number>();
  private activeAlertsBySymbol = new Map<string, ActiveAlertRow[]>();
  private emailRateLimiter = new SlidingWindowLimiter();
  private refreshTimer: NodeJS.Timeout | null = null;
  private started = false;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.reloadActiveAlerts();
    this.refreshTimer = setInterval(() => void this.reloadActiveAlerts(), 10_000);
    eventBus.onTick((tick) => void this.onTick(tick));
  }

  stop(): void {
    this.started = false;
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  async reloadActiveAlerts(): Promise<void> {
    try {
      const res = await query<ActiveAlertRow>(
        `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, expires_at
         FROM price_alerts
         WHERE status = 'Active' AND expires_at > NOW()`
      );
      const next = new Map<string, ActiveAlertRow[]>();
      for (const row of res.rows) {
        const list = next.get(row.symbol) ?? [];
        list.push(row);
        next.set(row.symbol, list);
      }
      this.activeAlertsBySymbol = next;
    } catch {
      // ignore transient DB refresh errors
    }
  }

  private async onTick(tick: TickEventPayload): Promise<void> {
    // Freshness guard: never trigger alerts from stale/backlogged ticks
    const ageSec = Math.floor(Date.now() / 1000) - tick.time;
    if (ageSec > config.marketData.alertMaxTickAgeSeconds) {
      return;
    }

    const prevPrice = this.lastPriceBySymbol.get(tick.symbol) ?? null;
    this.lastPriceBySymbol.set(tick.symbol, tick.price);

    const candidates = this.activeAlertsBySymbol.get(tick.symbol);
    if (!candidates || candidates.length === 0) return;

    for (const alert of candidates) {
      const matched = evaluateAlertCondition(
        alert.condition,
        Number(alert.target_price),
        tick.price,
        prevPrice ?? alert.last_price
      );
      if (!matched) continue;

      // Atomically claim & trigger alert in DB so duplicates never double-fire
      const claimed = await query<{ id: string }>(
        `UPDATE price_alerts
         SET status = 'Triggered', triggered_at = NOW(), last_price = $2, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND status = 'Active'
         RETURNING id`,
        [alert.id, tick.price]
      );
      if (claimed.rows.length === 0) continue;

      // Remove immediately from in-memory active list
      this.activeAlertsBySymbol.set(
        tick.symbol,
        (this.activeAlertsBySymbol.get(tick.symbol) ?? []).filter((a) => a.id !== alert.id)
      );

      const triggerEventId = crypto.randomUUID();
      const triggeredAtIso = new Date().toISOString();
      const message = `${alert.symbol} ${alert.condition} ${alert.target_price} (triggered at ${tick.price})`;

      // 1. In-app notification + instant WebSocket push (never blocked by SMTP)
      await query(
        `INSERT INTO notifications (user_id, alert_id, idempotency_key, channel, message, delivery_status)
         VALUES ($1, $2, $3, 'IN_APP', $4, 'SENT')
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [alert.user_id, alert.id, `${triggerEventId}:IN_APP`, message]
      );

      eventBus.emitAlertTriggered({
        userId: alert.user_id,
        triggerEventId,
        alertId: alert.id,
        symbol: alert.symbol,
        condition: alert.condition,
        targetPrice: String(alert.target_price),
        triggeredPrice: String(tick.price),
        triggeredAt: triggeredAtIso,
        message,
      });

      // 2. Async Email notification (if enabled on alert & user settings, rate-limited per user)
      const methods = Array.isArray(alert.notification_method) ? alert.notification_method : [];
      if (methods.includes('Email')) {
        void this.dispatchAlertEmail({
          userId: alert.user_id,
          alertId: alert.id,
          triggerEventId,
          symbol: alert.symbol,
          condition: alert.condition,
          targetPrice: Number(alert.target_price),
          triggeredPrice: tick.price,
          message,
        });
      }

      // 3. Async Signed Webhook notification (SSRF-protected, never blocks sound/email)
      if (methods.includes('Webhook')) {
        void this.dispatchAlertWebhook({
          userId: alert.user_id,
          alertId: alert.id,
          triggerEventId,
          symbol: alert.symbol,
          condition: alert.condition,
          targetPrice: Number(alert.target_price),
          triggeredPrice: tick.price,
          triggeredAt: triggeredAtIso,
          message,
        });
      }
    }
  }

  private async dispatchAlertEmail(params: {
    userId: string;
    alertId: string;
    triggerEventId: string;
    symbol: string;
    condition: string;
    targetPrice: number;
    triggeredPrice: number;
    message: string;
  }): Promise<void> {
    try {
      const uRes = await query<{ email: string; notify_email: boolean; timezone: string }>(
        `SELECT u.email, COALESCE(s.notify_email, TRUE) AS notify_email, COALESCE(s.timezone, 'UTC') AS timezone
         FROM users u
         LEFT JOIN user_settings s ON s.user_id = u.id
         WHERE u.id = $1`,
        [params.userId]
      );
      const user = uRes.rows[0];
      if (!user || !user.notify_email) return;

      const idemKey = `${params.triggerEventId}:EMAIL`;
      const inserted = await query<{ id: string }>(
        `INSERT INTO notifications (user_id, alert_id, idempotency_key, channel, message, delivery_status)
         VALUES ($1, $2, $3, 'EMAIL', $4, 'PENDING')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [params.userId, params.alertId, idemKey, params.message]
      );
      const notifId = inserted.rows[0]?.id;
      if (!notifId) return; // Already processed (idempotency guard)

      // Per-user hourly email flood protection
      const quota = this.emailRateLimiter.check(
        `alert-email:${params.userId}`,
        config.marketData.alertMaxEmailsPerHour,
        3_600_000
      );
      if (!quota.allowed) {
        await query(
          `UPDATE notifications SET delivery_status = 'SKIPPED', failure_reason = $1 WHERE id = $2`,
          ['Per-user hourly alert email rate limit reached', notifId]
        );
        return;
      }

      let formattedTime: string;
      try {
        formattedTime = new Intl.DateTimeFormat('en-US', {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: user.timezone || 'UTC',
        }).format(new Date());
      } catch {
        formattedTime = new Date().toISOString();
      }

      const emailPayload = buildAlertEmailHtml({
        symbol: params.symbol,
        condition: params.condition,
        targetPrice: params.targetPrice,
        triggeredPrice: params.triggeredPrice,
        triggeredAtFormatted: formattedTime,
      });

      const outcome = await sendEmailWithRetry({
        to: user.email,
        ...emailPayload,
      });

      await query(
        `UPDATE notifications SET delivery_status = $1, failure_reason = $2 WHERE id = $3`,
        [outcome.status, outcome.failureReason || null, notifId]
      );
    } catch (err) {
      console.error('[alert-email] Failed:', err);
    }
  }

  private async dispatchAlertWebhook(params: {
    userId: string;
    alertId: string;
    triggerEventId: string;
    symbol: string;
    condition: string;
    targetPrice: number;
    triggeredPrice: number;
    triggeredAt: string;
    message: string;
  }): Promise<void> {
    try {
      const sRes = await query<{
        notify_webhook: boolean;
        webhook_url: string;
        webhook_secret: string;
      }>(
        `SELECT COALESCE(notify_webhook, FALSE) AS notify_webhook,
                COALESCE(webhook_url, '') AS webhook_url,
                COALESCE(webhook_secret, '') AS webhook_secret
         FROM user_settings
         WHERE user_id = $1`,
        [params.userId]
      );
      const settings = sRes.rows[0];
      if (!settings || !settings.notify_webhook || !settings.webhook_url.trim()) return;

      const idemKey = `${params.triggerEventId}:WEBHOOK`;
      const inserted = await query<{ id: string }>(
        `INSERT INTO notifications (user_id, alert_id, idempotency_key, channel, message, delivery_status)
         VALUES ($1, $2, $3, 'WEBHOOK', $4, 'PENDING')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [params.userId, params.alertId, idemKey, params.message]
      );
      const notifId = inserted.rows[0]?.id;
      if (!notifId) return;

      const outcome = await dispatchWebhookWithRetry({
        webhookUrl: settings.webhook_url,
        webhookSecret: settings.webhook_secret,
        payload: {
          event: 'alert.triggered',
          triggerEventId: params.triggerEventId,
          alertId: params.alertId,
          symbol: params.symbol,
          condition: params.condition,
          targetPrice: params.targetPrice,
          triggeredPrice: params.triggeredPrice,
          triggeredAt: params.triggeredAt,
          message: params.message,
        },
      });

      await query(
        `UPDATE notifications SET delivery_status = $1, failure_reason = $2 WHERE id = $3`,
        [outcome.status, outcome.failureReason || null, notifId]
      );
    } catch (err) {
      console.error('[alert-webhook] Delivery error');
    }
  }
}

export const alertEngine = new AlertEvaluationEngine();
