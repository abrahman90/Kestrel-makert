/**
 * Phase 4: WebSocket reconnect backoff, serverless WS detection, and
 * visibility-aware fallback polling with exponential error backoff.
 */

export type FallbackPollKind = 'activeQuote' | 'watchlist' | 'alerts';

export interface ReconnectDelayOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  randomFn?: () => number;
}

/**
 * Detects known serverless hosting domains that do not support persistent
 * WebSocket upgrades (e.g., Vercel Serverless `*.vercel.app`).
 */
export function isLikelyServerlessWsUrl(wsUrl: string): boolean {
  try {
    const parsed = new URL(wsUrl);
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.vercel.app');
  } catch {
    return false;
  }
}

/**
 * Computes exponential backoff with symmetrical jitter for WebSocket reconnects.
 * Attempt 0 -> ~baseDelayMs, Attempt 1 -> ~2*base, ..., capped at maxDelayMs.
 */
export function computeWsReconnectDelayMs(
  attempt: number,
  options: ReconnectDelayOptions = {}
): number {
  const baseDelayMs = options.baseDelayMs ?? 2_000;
  const maxDelayMs = options.maxDelayMs ?? 60_000;
  const jitterRatio = Math.max(0, Math.min(0.5, options.jitterRatio ?? 0.2));
  const rand = options.randomFn ?? Math.random;

  const safeAttempt = Math.max(0, Math.min(12, Math.floor(attempt)));
  const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, safeAttempt));
  const jitterMultiplier = 1 + (rand() * 2 - 1) * jitterRatio;
  return Math.max(500, Math.round(expDelay * jitterMultiplier));
}

export const FALLBACK_POLL_CONFIG: Record<
  FallbackPollKind,
  { baseMs: number; maxMs: number }
> = {
  activeQuote: { baseMs: 5_000, maxMs: 60_000 },
  watchlist: { baseMs: 20_000, maxMs: 120_000 },
  alerts: { baseMs: 15_000, maxMs: 120_000 },
};

/**
 * Computes the next fallback polling delay in milliseconds.
 * - Returns `null` when the browser tab is hidden (polling pauses completely until visible).
 * - Applies exponential backoff on consecutive HTTP/network errors up to each kind's cap.
 */
export function computeFallbackPollDelayMs(
  kind: FallbackPollKind,
  consecutiveErrors: number,
  isTabHidden: boolean,
  wsConnected = false
): number | null {
  if (isTabHidden) {
    return null;
  }
  const cfg = FALLBACK_POLL_CONFIG[kind];
  const baseMs = kind === 'alerts' && wsConnected ? 30_000 : cfg.baseMs;
  const safeErrors = Math.max(0, Math.min(10, Math.floor(consecutiveErrors)));
  return Math.min(cfg.maxMs, baseMs * Math.pow(2, safeErrors));
}
