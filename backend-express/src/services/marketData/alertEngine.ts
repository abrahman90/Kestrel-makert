import { query } from '../../db/pool.js';
import { config } from '../../config.js';
import { SlidingWindowLimiter } from '../../cache/memoryStore.js';
import { eventBus, TickEventPayload } from '../eventBus.js';
import { buildAlertEmailHtml, sendEmailWithRetry } from '../emailService.js';
import { dispatchWebhookWithRetry } from '../webhookService.js';
import { isSymbolHiddenInLiveMode, marketDataEngine } from './ohlcEngine.js';

export interface AlertQuoteEligibilityInput {
  symbol: string;
  price: number | null | undefined;
  provider: string | null | undefined;
  quoteTimeSec: number | null | undefined;
  mode?: string;
  maxAgeSec?: number;
  isClosed?: boolean;
  nowSec?: number;
}

/**
 * Pure guard shared across tick, user-poll, and cron alert paths.
 * Guarantees alerts NEVER fire on missing, simulated, stale, closed, or unsupported prices.
 */
export function isQuoteEligibleForAlert(
  input: AlertQuoteEligibilityInput
): { eligible: boolean; reason?: string } {
  const mode = (input.mode ?? config.marketData.mode).toLowerCase();
  const maxAgeSec = input.maxAgeSec ?? config.marketData.alertMaxTickAgeSeconds;
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);

  if (isSymbolHiddenInLiveMode(input.symbol, mode)) {
    return { eligible: false, reason: 'NO_LIVE_SOURCE' };
  }
  if (typeof input.price !== 'number' || !Number.isFinite(input.price) || input.price <= 0) {
    return { eligible: false, reason: 'NO_PRICE' };
  }
  if (input.isClosed) {
    return { eligible: false, reason: 'MARKET_CLOSED' };
  }
  const prov = (input.provider || '').trim().toLowerCase();
  if (mode !== 'simulated' && (!prov || prov === 'simulated' || prov === 'unavailable' || prov === 'none')) {
    return { eligible: false, reason: 'SIMULATED_OR_UNREAL_PRICE' };
  }
  if (typeof input.quoteTimeSec !== 'number' || !Number.isFinite(input.quoteTimeSec) || input.quoteTimeSec <= 0) {
    return { eligible: false, reason: 'MISSING_TIMESTAMP' };
  }
  if (nowSec - input.quoteTimeSec > maxAgeSec) {
    return { eligible: false, reason: 'STALE_PRICE' };
  }
  return { eligible: true };
}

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
  version: number;
  expires_at: Date;
}

export interface AlertEvaluationBatchSummary {
  checkedAlerts: number;
  symbolsChecked: number;
  triggeredCount: number;
  emailsSent: number;
  emailsFailed: number;
  emailsSkipped: number;
  errors: string[];
}

class AlertEvaluationEngine {
  private lastPriceBySymbol = new Map<string, number>();
  private activeAlertsBySymbol = new Map<string, ActiveAlertRow[]>();
  private emailRateLimiter = new SlidingWindowLimiter();
  private userEvalLastAt = new Map<string, number>();
  private refreshTimer: NodeJS.Timeout | null = null;
  private started = false;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.reloadActiveAlerts();
    if (process.env.VERCEL !== '1') {
      this.refreshTimer = setInterval(() => void this.reloadActiveAlerts(), 10_000);
    }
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
        `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, version, expires_at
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

  /**
   * Server-side batch evaluator (called by cron endpoint so alerts evaluate and email
   * even when every browser tab is closed, and awaited so serverless runtimes never
   * terminate SMTP delivery mid-flight).
   */
  async evaluateAllActiveAlertsNow(): Promise<AlertEvaluationBatchSummary> {
    const summary: AlertEvaluationBatchSummary = {
      checkedAlerts: 0,
      symbolsChecked: 0,
      triggeredCount: 0,
      emailsSent: 0,
      emailsFailed: 0,
      emailsSkipped: 0,
      errors: [],
    };

    const res = await query<ActiveAlertRow>(
      `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, version, expires_at
       FROM price_alerts
       WHERE status = 'Active' AND expires_at > NOW()`
    );
    if (res.rows.length === 0) {
      this.activeAlertsBySymbol = new Map();
      return summary;
    }

    const symbols = [...new Set(res.rows.map((r) => r.symbol))].filter(
      (sym) => !isSymbolHiddenInLiveMode(sym)
    );
    summary.symbolsChecked = symbols.length;
    if (symbols.length > 0) {
      await marketDataEngine.refreshQuotesForSymbols(symbols, 0);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    for (const alert of res.rows) {
      summary.checkedAlerts += 1;
      const freshQuote = marketDataEngine.getFreshRealQuote(
        alert.symbol,
        config.marketData.alertMaxTickAgeSeconds,
        nowSec
      );
      const check = isQuoteEligibleForAlert({
        symbol: alert.symbol,
        price: freshQuote?.price ?? null,
        provider: freshQuote?.dataSource ?? null,
        quoteTimeSec: freshQuote?.lastTickAtSec ?? null,
        nowSec,
      });
      if (!check.eligible || !freshQuote) continue;
      const livePrice = freshQuote.price;

      const prevPrice =
        alert.last_price !== null && alert.last_price !== undefined
          ? Number(alert.last_price)
          : (this.lastPriceBySymbol.get(alert.symbol) ?? null);
      this.lastPriceBySymbol.set(alert.symbol, livePrice);

      const matched = evaluateAlertCondition(
        alert.condition,
        Number(alert.target_price),
        livePrice,
        prevPrice
      );

      if (!matched) {
        // Persist latest observed price so Crossing Up/Down work across stateless serverless runs
        await query(
          `UPDATE price_alerts SET last_price = $2 WHERE id = $1 AND status = 'Active'`,
          [alert.id, livePrice]
        ).catch(() => {});
        continue;
      }

      const result = await this.claimAndDispatchAlert(alert, livePrice, true);
      if (result.claimed) {
        summary.triggeredCount += 1;
        if (result.emailStatus === 'SENT') summary.emailsSent += 1;
        else if (result.emailStatus === 'FAILED') {
          summary.emailsFailed += 1;
          if (result.emailError) summary.errors.push(`${alert.symbol}: ${result.emailError}`);
        } else if (result.emailStatus === 'SKIPPED') {
          summary.emailsSkipped += 1;
        }
      }
    }

    await this.reloadActiveAlerts();
    return summary;
  }

  /**
   * Evaluates a single user's active alerts on demand (used by serverless REST polling
   * so both email delivery and client-side alert sound fire within seconds without WebSockets).
   */
  async evaluateUserActiveAlertsNow(userId: string): Promise<number> {
    const now = Date.now();
    const last = this.userEvalLastAt.get(userId) ?? 0;
    if (now - last < 1_500) {
      return 0;
    }
    this.userEvalLastAt.set(userId, now);

    const res = await query<ActiveAlertRow>(
      `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, version, expires_at
       FROM price_alerts
       WHERE user_id = $1 AND status = 'Active' AND expires_at > NOW()`,
      [userId]
    );
    if (res.rows.length === 0) return 0;

    const symbols = [...new Set(res.rows.map((r) => r.symbol))].filter(
      (sym) => !isSymbolHiddenInLiveMode(sym)
    );
    if (symbols.length === 0) return 0;
    await marketDataEngine.refreshQuotesForSymbols(symbols, 1_000);

    const nowSec = Math.floor(Date.now() / 1000);
    let triggeredCount = 0;
    for (const alert of res.rows) {
      const freshQuote = marketDataEngine.getFreshRealQuote(
        alert.symbol,
        config.marketData.alertMaxTickAgeSeconds,
        nowSec
      );
      const check = isQuoteEligibleForAlert({
        symbol: alert.symbol,
        price: freshQuote?.price ?? null,
        provider: freshQuote?.dataSource ?? null,
        quoteTimeSec: freshQuote?.lastTickAtSec ?? null,
        nowSec,
      });
      if (!check.eligible || !freshQuote) continue;
      const livePrice = freshQuote.price;

      const prevPrice =
        alert.last_price !== null && alert.last_price !== undefined
          ? Number(alert.last_price)
          : (this.lastPriceBySymbol.get(alert.symbol) ?? null);
      this.lastPriceBySymbol.set(alert.symbol, livePrice);

      const matched = evaluateAlertCondition(
        alert.condition,
        Number(alert.target_price),
        livePrice,
        prevPrice
      );

      if (!matched) {
        await query(
          `UPDATE price_alerts SET last_price = $2 WHERE id = $1 AND status = 'Active'`,
          [alert.id, livePrice]
        ).catch(() => {});
        continue;
      }

      const result = await this.claimAndDispatchAlert(alert, livePrice, process.env.VERCEL === '1');
      if (result.claimed) {
        triggeredCount += 1;
      }
    }

    if (triggeredCount > 0) {
      await this.reloadActiveAlerts();
    }
    return triggeredCount;
  }

  private async onTick(tick: TickEventPayload): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    const check = isQuoteEligibleForAlert({
      symbol: tick.symbol,
      price: tick.price,
      provider: tick.provider,
      quoteTimeSec: tick.time,
      nowSec,
    });
    if (!check.eligible) {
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
        prevPrice ?? (alert.last_price !== null ? Number(alert.last_price) : null)
      );
      if (!matched) continue;

      await this.claimAndDispatchAlert(alert, tick.price, process.env.VERCEL === '1');
    }
  }

  private async claimAndDispatchAlert(
    alert: ActiveAlertRow,
    triggeredPrice: number,
    awaitDeliveries: boolean
  ): Promise<{
    claimed: boolean;
    emailStatus?: 'SENT' | 'FAILED' | 'SKIPPED';
    emailError?: string;
  }> {
    // Atomically claim & trigger alert in DB so duplicates never double-fire
    const claimed = await query<{ id: string; version: number }>(
      `UPDATE price_alerts
       SET status = 'Triggered', triggered_at = NOW(), last_price = $2, version = version + 1, updated_at = NOW()
       WHERE id = $1 AND status = 'Active'
       RETURNING id, version`,
      [alert.id, triggeredPrice]
    );
    if (claimed.rows.length === 0) return { claimed: false };

    const triggeredVersion = claimed.rows[0].version;

    // Remove immediately from in-memory active list
    this.activeAlertsBySymbol.set(
      alert.symbol,
      (this.activeAlertsBySymbol.get(alert.symbol) ?? []).filter((a) => a.id !== alert.id)
    );

    const deterministicKeyPrefix = `alert:${alert.id}:v${triggeredVersion}`;
    const triggerEventId = deterministicKeyPrefix;
    const triggeredAtIso = new Date().toISOString();
    const message = `${alert.symbol} ${alert.condition} ${alert.target_price} (triggered at ${triggeredPrice})`;

    // 1. In-app notification + instant WebSocket push (never blocked by SMTP)
    await query(
      `INSERT INTO notifications (user_id, alert_id, idempotency_key, channel, message, delivery_status)
       VALUES ($1, $2, $3, 'IN_APP', $4, 'SENT')
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [alert.user_id, alert.id, `${deterministicKeyPrefix}:IN_APP`, message]
    );

    eventBus.emitAlertTriggered({
      userId: alert.user_id,
      triggerEventId,
      alertId: alert.id,
      symbol: alert.symbol,
      condition: alert.condition,
      targetPrice: String(alert.target_price),
      triggeredPrice: String(triggeredPrice),
      triggeredAt: triggeredAtIso,
      message,
    });

    const methods = Array.isArray(alert.notification_method) ? alert.notification_method : [];
    let emailOutcome: { status: 'SENT' | 'FAILED' | 'SKIPPED'; failureReason?: string } | undefined;

    // 2. Email notification (idempotent per alert trigger version, rate-limited per user)
    if (methods.includes('Email')) {
      const emailPromise = this.dispatchAlertEmail({
        userId: alert.user_id,
        alertId: alert.id,
        idempotencyKey: `${deterministicKeyPrefix}:EMAIL`,
        symbol: alert.symbol,
        condition: alert.condition,
        targetPrice: Number(alert.target_price),
        triggeredPrice,
        message,
      });
      if (awaitDeliveries) {
        emailOutcome = await emailPromise;
      } else {
        void emailPromise;
      }
    }

    // 3. Signed Webhook notification (SSRF-protected, never blocks sound/email)
    if (methods.includes('Webhook')) {
      const webhookPromise = this.dispatchAlertWebhook({
        userId: alert.user_id,
        alertId: alert.id,
        triggerEventId,
        idempotencyKey: `${deterministicKeyPrefix}:WEBHOOK`,
        symbol: alert.symbol,
        condition: alert.condition,
        targetPrice: Number(alert.target_price),
        triggeredPrice,
        triggeredAt: triggeredAtIso,
        message,
      });
      if (awaitDeliveries) {
        await webhookPromise;
      } else {
        void webhookPromise;
      }
    }

    return {
      claimed: true,
      emailStatus: emailOutcome?.status,
      emailError: emailOutcome?.failureReason,
    };
  }

  private async dispatchAlertEmail(params: {
    userId: string;
    alertId: string;
    idempotencyKey: string;
    symbol: string;
    condition: string;
    targetPrice: number;
    triggeredPrice: number;
    message: string;
  }): Promise<{ status: 'SENT' | 'FAILED' | 'SKIPPED'; failureReason?: string }> {
    try {
      const uRes = await query<{ email: string; notify_email: boolean; timezone: string }>(
        `SELECT u.email, COALESCE(s.notify_email, TRUE) AS notify_email, COALESCE(s.timezone, 'UTC') AS timezone
         FROM users u
         LEFT JOIN user_settings s ON s.user_id = u.id
         WHERE u.id = $1`,
        [params.userId]
      );
      const user = uRes.rows[0];
      if (!user) return { status: 'SKIPPED', failureReason: 'User not found' };
      if (!user.notify_email) {
        return { status: 'SKIPPED', failureReason: 'Email notifications disabled in user settings' };
      }

      const inserted = await query<{ id: string }>(
        `INSERT INTO notifications (user_id, alert_id, idempotency_key, channel, message, delivery_status)
         VALUES ($1, $2, $3, 'EMAIL', $4, 'PENDING')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [params.userId, params.alertId, params.idempotencyKey, params.message]
      );
      const notifId = inserted.rows[0]?.id;
      if (!notifId) {
        return { status: 'SKIPPED', failureReason: 'Duplicate trigger suppressed by idempotency key' };
      }

      // Per-user hourly email flood protection
      const quota = this.emailRateLimiter.check(
        `alert-email:${params.userId}`,
        config.marketData.alertMaxEmailsPerHour,
        3_600_000
      );
      if (!quota.allowed) {
        const reason = 'Per-user hourly alert email rate limit reached';
        await query(
          `UPDATE notifications SET delivery_status = 'SKIPPED', failure_reason = $1 WHERE id = $2`,
          [reason, notifId]
        );
        return { status: 'SKIPPED', failureReason: reason };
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
      if (outcome.status !== 'SENT') {
        console.error('[alert-email] Delivery not sent:', {
          alertId: params.alertId,
          userId: params.userId,
          status: outcome.status,
          reason: outcome.failureReason,
        });
      }
      return outcome;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[alert-email] Unexpected failure:', {
        alertId: params.alertId,
        userId: params.userId,
        error: msg,
      });
      return { status: 'FAILED', failureReason: msg };
    }
  }

  private async dispatchAlertWebhook(params: {
    userId: string;
    alertId: string;
    triggerEventId: string;
    idempotencyKey: string;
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

      const inserted = await query<{ id: string }>(
        `INSERT INTO notifications (user_id, alert_id, idempotency_key, channel, message, delivery_status)
         VALUES ($1, $2, $3, 'WEBHOOK', $4, 'PENDING')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [params.userId, params.alertId, params.idempotencyKey, params.message]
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
