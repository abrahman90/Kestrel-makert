import { query } from '../../db/pool.js';
import { config } from '../../config.js';
import { SlidingWindowLimiter } from '../../cache/memoryStore.js';
import { eventBus, CandleDto, TickEventPayload } from '../eventBus.js';
import { buildAlertEmailHtml, EmailSendOutcome, sendEmailWithRetry } from '../emailService.js';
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

export interface ActiveAlertRow {
  id: string;
  user_id: string;
  symbol: string;
  condition: string;
  target_price: number;
  notification_method: string[];
  last_price: number | null;
  last_checked_at?: Date | null;
  created_at?: Date;
  version: number;
  expires_at: Date;
}

export interface MissedCandleEvaluationResult {
  matched: boolean;
  triggeredPrice?: number;
  candleTimeSec?: number;
  evaluatedBars: number;
  latestObservedClose?: number;
}

/**
 * Evaluates an active alert against missed candles after a server restart.
 * STRICT rules:
 * 1. Uses ONLY real candles (`dataSource` present and not `'simulated'`/`'unavailable'`).
 * 2. Uses ONLY candles whose `open_time` is strictly at or after the alert's `created_at`
 *    timestamp (never triggers from pre-creation price movement).
 */
export function evaluateAlertAgainstMissedCandles(
  alert: {
    symbol: string;
    condition: string;
    targetPrice: number;
    lastPrice: number | null;
    createdAtSec: number;
  },
  candles: CandleDto[],
  mode: string = config.marketData.mode
): MissedCandleEvaluationResult {
  if (isSymbolHiddenInLiveMode(alert.symbol, mode)) {
    return { matched: false, evaluatedBars: 0 };
  }

  const eligibleCandles = candles
    .filter((c) => {
      if (!Number.isFinite(c.time) || c.time < alert.createdAtSec) return false;
      if (!Number.isFinite(c.open) || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
        return false;
      }
      if (c.high <= 0 || c.low <= 0 || c.low > c.high) return false;
      const src = (c.dataSource || '').trim().toLowerCase();
      if (mode.toLowerCase() !== 'simulated' && (!src || src === 'simulated' || src === 'unavailable')) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.time - b.time);

  if (eligibleCandles.length === 0) {
    return { matched: false, evaluatedBars: 0 };
  }

  let runningPrice = alert.lastPrice;
  const target = alert.targetPrice;

  for (const c of eligibleCandles) {
    let matched = false;
    let triggeredPrice = c.close;

    switch (alert.condition) {
      case 'Greater Than':
      case 'Price Above':
        if (c.high >= target) {
          matched = true;
          triggeredPrice = c.high;
        }
        break;
      case 'Less Than':
      case 'Price Below':
        if (c.low <= target) {
          matched = true;
          triggeredPrice = c.low;
        }
        break;
      case 'Crossing Up': {
        const wasBelow = (runningPrice !== null && runningPrice < target) || c.open < target;
        if (wasBelow && c.high >= target) {
          matched = true;
          triggeredPrice = c.high;
        }
        break;
      }
      case 'Crossing Down': {
        const wasAbove = (runningPrice !== null && runningPrice > target) || c.open > target;
        if (wasAbove && c.low <= target) {
          matched = true;
          triggeredPrice = c.low;
        }
        break;
      }
      case 'Crossing': {
        const crossedUp =
          ((runningPrice !== null && runningPrice < target) || c.open < target) && c.high >= target;
        const crossedDown =
          ((runningPrice !== null && runningPrice > target) || c.open > target) && c.low <= target;
        if (crossedUp) {
          matched = true;
          triggeredPrice = c.high;
        } else if (crossedDown) {
          matched = true;
          triggeredPrice = c.low;
        }
        break;
      }
      default:
        break;
    }

    if (matched) {
      return {
        matched: true,
        triggeredPrice,
        candleTimeSec: c.time,
        evaluatedBars: eligibleCandles.length,
        latestObservedClose: c.close,
      };
    }

    runningPrice = c.close;
  }

  return {
    matched: false,
    evaluatedBars: eligibleCandles.length,
    latestObservedClose: eligibleCandles[eligibleCandles.length - 1].close,
  };
}

const EMAIL_RETRY_BACKOFF_SECONDS = [30, 60, 180, 600, 1800];

export function computeEmailRetryDelaySec(nextRetryNumber: number): number {
  const idx = Math.max(0, Math.min(EMAIL_RETRY_BACKOFF_SECONDS.length - 1, nextRetryNumber - 1));
  return EMAIL_RETRY_BACKOFF_SECONDS[idx];
}

export interface QueuedEmailRow {
  id: string;
  user_id: string;
  alert_id: string | null;
  recipient_email: string | null;
  email_subject: string | null;
  email_text: string | null;
  email_html: string | null;
  retry_count: number;
  max_retries: number;
}

export type EmailQueueQueryRunner = <T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  args?: unknown[]
) => Promise<{ rows: T[]; rowCount?: number | null }>;

export type EmailSenderFn = (params: {
  to: string;
  subject: string;
  text: string;
  html: string;
  maxAttempts?: number;
}) => Promise<EmailSendOutcome>;

/**
 * Atomically claims due PENDING alert emails from PostgreSQL (`FOR UPDATE SKIP LOCKED`)
 * and retries delivery with bounded exponential backoff and zero duplicate sends.
 */
export async function processDueEmailRetries(
  queryRunner: EmailQueueQueryRunner,
  sendFn: EmailSenderFn,
  nowMs = Date.now()
): Promise<{ claimed: number; sent: number; rescheduled: number; failedFinal: number }> {
  const nowSec = Math.floor(nowMs / 1000);
  const staleClaimCutoffSec = nowSec - 120;

  const claimedRes = await queryRunner<QueuedEmailRow & Record<string, unknown>>(
    `UPDATE notifications
     SET retry_claimed_at = to_timestamp($1)
     WHERE id IN (
       SELECT id FROM notifications
       WHERE channel = 'EMAIL'
         AND delivery_status = 'PENDING'
         AND next_retry_at IS NOT NULL
         AND next_retry_at <= to_timestamp($1)
         AND (retry_claimed_at IS NULL OR retry_claimed_at < to_timestamp($2))
       ORDER BY next_retry_at ASC
       LIMIT 10
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, user_id, alert_id, recipient_email, email_subject, email_text, email_html, retry_count, max_retries`,
    [nowSec, staleClaimCutoffSec]
  );

  let sent = 0;
  let rescheduled = 0;
  let failedFinal = 0;

  for (const row of claimedRes.rows) {
    if (!row.recipient_email || !row.email_subject || !row.email_html) {
      await queryRunner(
        `UPDATE notifications
         SET delivery_status = 'FAILED',
             failure_reason = 'Missing queued email payload for retry',
             next_retry_at = NULL,
             retry_claimed_at = NULL
         WHERE id = $1`,
        [row.id]
      );
      failedFinal += 1;
      continue;
    }

    if (row.retry_count >= row.max_retries) {
      await queryRunner(
        `UPDATE notifications
         SET delivery_status = 'FAILED',
             failure_reason = COALESCE(failure_reason, 'Max retries exceeded'),
             next_retry_at = NULL,
             retry_claimed_at = NULL
         WHERE id = $1`,
        [row.id]
      );
      failedFinal += 1;
      continue;
    }

    const outcome = await sendFn({
      to: row.recipient_email,
      subject: row.email_subject,
      text: row.email_text || row.email_subject,
      html: row.email_html,
      maxAttempts: 1,
    });

    if (outcome.status === 'SENT') {
      await queryRunner(
        `UPDATE notifications
         SET delivery_status = 'SENT',
             failure_reason = NULL,
             next_retry_at = NULL,
             retry_claimed_at = NULL,
             sent_at = to_timestamp($1)
         WHERE id = $2`,
        [nowSec, row.id]
      );
      sent += 1;
      continue;
    }

    const nextRetryCount = row.retry_count + 1;
    const isPermanent = Boolean(outcome.permanent) || outcome.status === 'SKIPPED';
    if (isPermanent || nextRetryCount >= row.max_retries) {
      const finalStatus = outcome.status === 'SKIPPED' ? 'SKIPPED' : 'FAILED';
      const reason =
        !isPermanent && nextRetryCount >= row.max_retries
          ? `Max retries (${row.max_retries}) exceeded: ${outcome.failureReason || 'SMTP error'}`
          : outcome.failureReason || 'SMTP delivery failed';
      await queryRunner(
        `UPDATE notifications
         SET delivery_status = $1,
             retry_count = $2,
             failure_reason = $3,
             next_retry_at = NULL,
             retry_claimed_at = NULL
         WHERE id = $4`,
        [finalStatus, nextRetryCount, reason, row.id]
      );
      failedFinal += 1;
    } else {
      const delaySec = computeEmailRetryDelaySec(nextRetryCount);
      await queryRunner(
        `UPDATE notifications
         SET delivery_status = 'PENDING',
             retry_count = $1,
             failure_reason = $2,
             next_retry_at = to_timestamp($3),
             retry_claimed_at = NULL
         WHERE id = $4`,
        [nextRetryCount, outcome.failureReason || 'Transient SMTP failure', nowSec + delaySec, row.id]
      );
      rescheduled += 1;
    }
  }

  return { claimed: claimedRes.rows.length, sent, rescheduled, failedFinal };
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
  private continuousCheckTimer: NodeJS.Timeout | null = null;
  private emailRetryTimer: NodeJS.Timeout | null = null;
  private continuousCheckBusy = false;
  private emailRetryBusy = false;
  private lastAlertCheckAtIso: string | null = null;
  private lastRestartCatchUpAtIso: string | null = null;
  private started = false;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.reloadActiveAlerts();
    if (process.env.VERCEL !== '1') {
      this.refreshTimer = setInterval(() => void this.reloadActiveAlerts(), 10_000);
      this.refreshTimer.unref();

      // Catch up on any missed real-candle price movement during downtime/restart
      void this.catchUpMissedAlertMovements().catch((err) => {
        console.warn('[alert-engine] Restart catch-up warning:', err);
      });

      // Continuous server-side alert check loop (fires even with every browser closed)
      const checkMs = Math.max(5_000, config.marketData.alertCheckIntervalMs);
      this.continuousCheckTimer = setInterval(() => {
        void this.runContinuousAlertCheck().catch(() => {});
      }, checkMs);
      this.continuousCheckTimer.unref();

      // Durable PostgreSQL email retry worker (runs immediately on boot + every 15s)
      void this.runEmailRetryPass().catch(() => {});
      const retryMs = Math.max(5_000, config.marketData.emailRetryPollMs);
      this.emailRetryTimer = setInterval(() => {
        void this.runEmailRetryPass().catch(() => {});
      }, retryMs);
      this.emailRetryTimer.unref();
    }
    eventBus.onTick((tick) => void this.onTick(tick));
  }

  stop(): void {
    this.started = false;
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.continuousCheckTimer) {
      clearInterval(this.continuousCheckTimer);
      this.continuousCheckTimer = null;
    }
    if (this.emailRetryTimer) {
      clearInterval(this.emailRetryTimer);
      this.emailRetryTimer = null;
    }
  }

  getHealthStatus(nowMs = Date.now()): {
    lastAlertCheckAt: string | null;
    lastAlertCheckAgeSeconds: number | null;
    lastRestartCatchUpAt: string | null;
  } {
    const lastMs = this.lastAlertCheckAtIso ? Date.parse(this.lastAlertCheckAtIso) : NaN;
    const ageSeconds = Number.isFinite(lastMs)
      ? Math.max(0, Math.floor((nowMs - lastMs) / 1000))
      : null;
    return {
      lastAlertCheckAt: this.lastAlertCheckAtIso,
      lastAlertCheckAgeSeconds: ageSeconds,
      lastRestartCatchUpAt: this.lastRestartCatchUpAtIso,
    };
  }

  async reloadActiveAlerts(): Promise<void> {
    try {
      const res = await query<ActiveAlertRow>(
        `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, last_checked_at, created_at, version, expires_at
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
   * Checks active alerts against real candles formed AFTER each alert's `created_at`
   * so price movements missed during a server restart still trigger alerts reliably.
   */
  async catchUpMissedAlertMovements(): Promise<{ checked: number; triggered: number }> {
    let checked = 0;
    let triggered = 0;
    try {
      const res = await query<ActiveAlertRow>(
        `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, last_checked_at, created_at, version, expires_at
         FROM price_alerts
         WHERE status = 'Active' AND expires_at > NOW()`
      );
      if (res.rows.length === 0) {
        this.lastRestartCatchUpAtIso = new Date().toISOString();
        return { checked, triggered };
      }

      const bySymbol = new Map<string, ActiveAlertRow[]>();
      for (const row of res.rows) {
        if (isSymbolHiddenInLiveMode(row.symbol)) continue;
        const list = bySymbol.get(row.symbol) ?? [];
        list.push(row);
        bySymbol.set(row.symbol, list);
      }

      const nowSec = Math.floor(Date.now() / 1000);
      for (const [symbol, alerts] of bySymbol.entries()) {
        // Fetch real 1m bars covering the earliest post-creation window (capped at 500 bars)
        const earliestFromSec = alerts.reduce((minSec, a) => {
          const createdSec = a.created_at ? Math.floor(new Date(a.created_at).getTime() / 1000) : nowSec;
          const checkedSec = a.last_checked_at ? Math.floor(new Date(a.last_checked_at).getTime() / 1000) : createdSec;
          const sinceSec = Math.max(createdSec, checkedSec);
          return Math.min(minSec, sinceSec);
        }, nowSec);

        const candleRes = await marketDataEngine.getCandles({
          symbol,
          timeframe: '1m',
          limit: 500,
          from: earliestFromSec,
          maxHistoryBars: 5000,
        });

        for (const alert of alerts) {
          checked += 1;
          const createdSec = alert.created_at
            ? Math.floor(new Date(alert.created_at).getTime() / 1000)
            : nowSec;
          const evalRes = evaluateAlertAgainstMissedCandles(
            {
              symbol: alert.symbol,
              condition: alert.condition,
              targetPrice: Number(alert.target_price),
              lastPrice: alert.last_price !== null ? Number(alert.last_price) : null,
              createdAtSec: createdSec,
            },
            candleRes.candles
          );
          if (evalRes.matched && evalRes.triggeredPrice !== undefined) {
            const claim = await this.claimAndDispatchAlert(alert, evalRes.triggeredPrice, false);
            if (claim.claimed) triggered += 1;
          } else if (evalRes.latestObservedClose !== undefined) {
            await query(
              `UPDATE price_alerts SET last_price = $2, last_checked_at = NOW() WHERE id = $1 AND status = 'Active'`,
              [alert.id, evalRes.latestObservedClose]
            ).catch(() => {});
          }
        }
      }

      this.lastRestartCatchUpAtIso = new Date().toISOString();
      this.lastAlertCheckAtIso = this.lastRestartCatchUpAtIso;
      if (triggered > 0) {
        await this.reloadActiveAlerts();
      }
    } catch (err) {
      console.warn('[alert-engine] Restart catch-up failed:', err);
    }
    return { checked, triggered };
  }

  private async runContinuousAlertCheck(): Promise<void> {
    if (this.continuousCheckBusy || !this.started) return;
    this.continuousCheckBusy = true;
    try {
      await this.evaluateAllActiveAlertsNow();
    } finally {
      this.continuousCheckBusy = false;
    }
  }

  async runEmailRetryPass(): Promise<{ claimed: number; sent: number; rescheduled: number; failedFinal: number }> {
    if (this.emailRetryBusy) {
      return { claimed: 0, sent: 0, rescheduled: 0, failedFinal: 0 };
    }
    this.emailRetryBusy = true;
    try {
      return await processDueEmailRetries(
        <T extends Record<string, unknown>>(sql: string, args?: unknown[]) => query<T>(sql, args),
        sendEmailWithRetry
      );
    } catch (err) {
      console.warn('[alert-email-retry] Queue pass error:', err);
      return { claimed: 0, sent: 0, rescheduled: 0, failedFinal: 0 };
    } finally {
      this.emailRetryBusy = false;
    }
  }

  /**
   * Server-side batch evaluator (called by continuous loop on always-on server and by cron
   * endpoint so alerts evaluate and email even when every browser tab is closed).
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
      `SELECT id, user_id, symbol, condition, target_price, notification_method, last_price, last_checked_at, created_at, version, expires_at
       FROM price_alerts
       WHERE status = 'Active' AND expires_at > NOW()`
    );
    this.lastAlertCheckAtIso = new Date().toISOString();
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
        // Persist latest observed price & check timestamp so Crossing Up/Down and restart catch-up work accurately
        await query(
          `UPDATE price_alerts SET last_price = $2, last_checked_at = NOW() WHERE id = $1 AND status = 'Active'`,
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
    this.lastAlertCheckAtIso = new Date(now).toISOString();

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

      const maxRetries = Math.max(1, config.marketData.emailRetryMaxAttempts);
      const inserted = await query<{ id: string }>(
        `INSERT INTO notifications (
           user_id, alert_id, idempotency_key, channel, message, delivery_status,
           retry_count, max_retries, recipient_email, email_subject, email_text, email_html
         )
         VALUES ($1, $2, $3, 'EMAIL', $4, 'PENDING', 0, $5, $6, $7, $8, $9)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          params.userId,
          params.alertId,
          params.idempotencyKey,
          params.message,
          maxRetries,
          user.email,
          emailPayload.subject,
          emailPayload.text,
          emailPayload.html,
        ]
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
          `UPDATE notifications SET delivery_status = 'SKIPPED', failure_reason = $1, next_retry_at = NULL WHERE id = $2`,
          [reason, notifId]
        );
        return { status: 'SKIPPED', failureReason: reason };
      }

      const outcome = await sendEmailWithRetry({
        to: user.email,
        ...emailPayload,
        maxAttempts: process.env.VERCEL === '1' ? 2 : 1,
      });

      if (outcome.status === 'SENT') {
        await query(
          `UPDATE notifications
           SET delivery_status = 'SENT', failure_reason = NULL, next_retry_at = NULL, sent_at = NOW()
           WHERE id = $1`,
          [notifId]
        );
        return outcome;
      }

      const isPermanent = Boolean(outcome.permanent) || outcome.status === 'SKIPPED';
      if (isPermanent || maxRetries <= 1) {
        await query(
          `UPDATE notifications
           SET delivery_status = $1, retry_count = 1, failure_reason = $2, next_retry_at = NULL
           WHERE id = $3`,
          [outcome.status, outcome.failureReason || null, notifId]
        );
      } else {
        // Queue for durable PostgreSQL retry with exponential backoff (never lost across restarts)
        const delaySec = computeEmailRetryDelaySec(1);
        const nextRetrySec = Math.floor(Date.now() / 1000) + delaySec;
        await query(
          `UPDATE notifications
           SET delivery_status = 'PENDING',
               retry_count = 1,
               failure_reason = $1,
               next_retry_at = to_timestamp($2)
           WHERE id = $3`,
          [outcome.failureReason || 'Transient SMTP failure', nextRetrySec, notifId]
        );
      }
      console.error('[alert-email] Initial delivery not sent:', {
        alertId: params.alertId,
        userId: params.userId,
        status: outcome.status,
        queuedForRetry: !isPermanent && maxRetries > 1,
        reason: outcome.failureReason,
      });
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
