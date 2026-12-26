import { Timeframe } from '../types/market';

export function getTimeframeDurationSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '2m':
      return 120;
    case '3m':
      return 180;
    case '5m':
      return 300;
    case '10m':
      return 600;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '45m':
      return 2700;
    case '1h':
      return 3600;
    case '2h':
      return 7200;
    case '3h':
      return 10800;
    case '4h':
      return 14400;
    case '1D':
      return 86400;
    case '1W':
      return 604800;
    case '1M':
      return 2592000;
    case '3M':
      return 7776000;
    case '6M':
      return 15552000;
    case '12M':
      return 31536000;
  }
}

/**
 * Returns the UTC epoch-second start of the active candle bucket for {@code tf},
 * matching backend {@code getBucketStartSeconds}.
 */
export function getCurrentBucketStartSeconds(tf: Timeframe, nowMs = Date.now()): number {
  const nowSec = Math.floor(nowMs / 1000);
  if (tf === '1W') {
    const d = new Date(nowMs);
    const utcDay = d.getUTCDay(); // 0=Sun, 1=Mon, ...
    const daysSinceMonday = (utcDay + 6) % 7;
    const mondayUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday, 0, 0, 0);
    return Math.floor(mondayUtc / 1000);
  }
  if (tf === '1M' || tf === '3M' || tf === '6M' || tf === '12M') {
    const d = new Date(nowMs);
    const monthsPerBucket = tf === '1M' ? 1 : tf === '3M' ? 3 : tf === '6M' ? 6 : 12;
    const startMonth = Math.floor(d.getUTCMonth() / monthsPerBucket) * monthsPerBucket;
    const firstOfBucket = Date.UTC(d.getUTCFullYear(), startMonth, 1, 0, 0, 0);
    return Math.floor(firstOfBucket / 1000);
  }
  const dur = getTimeframeDurationSeconds(tf);
  return Math.floor(nowSec / dur) * dur;
}

/**
 * Returns the UTC epoch-millisecond timestamp when the current candle bucket completes.
 */
export function getNextCandleCloseMs(tf: Timeframe, nowMs = Date.now()): number {
  if (tf === '1W') {
    const startSec = getCurrentBucketStartSeconds('1W', nowMs);
    return (startSec + 7 * 86400) * 1000;
  }
  if (tf === '1M' || tf === '3M' || tf === '6M' || tf === '12M') {
    const d = new Date(nowMs);
    const monthsPerBucket = tf === '1M' ? 1 : tf === '3M' ? 3 : tf === '6M' ? 6 : 12;
    const nextStartMonth = (Math.floor(d.getUTCMonth() / monthsPerBucket) + 1) * monthsPerBucket;
    return Date.UTC(d.getUTCFullYear(), nextStartMonth, 1, 0, 0, 0);
  }
  const dur = getTimeframeDurationSeconds(tf);
  const startSec = getCurrentBucketStartSeconds(tf, nowMs);
  return (startSec + dur) * 1000;
}

/**
 * Computes seconds remaining until the current candle closes for the selected timeframe.
 */
export function getRemainingCandleSeconds(tf: Timeframe, nowMs = Date.now()): number {
  const nextCloseMs = getNextCandleCloseMs(tf, nowMs);
  return Math.max(0, Math.ceil((nextCloseMs - nowMs) / 1000));
}

export interface CandleCountdownState {
  /** True only when the market is open AND the latest candle is actively forming */
  active: boolean;
  /** Remaining seconds until candle close, or null when market is closed / inactive */
  remainingSeconds: number | null;
  /** Formatted countdown string (e.g. "12:34"), or null when market is closed / inactive */
  label: string | null;
}

/**
 * Computes whether a live candle countdown should be displayed and its exact
 * remaining time tied to the actual latest candle (`lastCandleTimeSec + duration`).
 *
 * - Immediately stops & hides countdown when `instrumentStatus === 'Closed'`.
 * - Stops & hides countdown when the latest candle timestamp is already stale
 *   (market closed / no active candle forming for the current interval).
 */
export function computeCandleCountdownState(
  tf: Timeframe,
  instrumentStatus: string | undefined,
  lastCandleTimeSec: number | undefined,
  nowMs = Date.now()
): CandleCountdownState {
  if (instrumentStatus === 'Closed') {
    return { active: false, remainingSeconds: null, label: null };
  }

  const tfSec = getTimeframeDurationSeconds(tf);
  const nowSec = Math.floor(nowMs / 1000);

  if (typeof lastCandleTimeSec === 'number' && Number.isFinite(lastCandleTimeSec) && lastCandleTimeSec > 0) {
    const candleCloseSec = lastCandleTimeSec + tfSec;
    // If we are more than 1 full bar past the latest candle's close, the feed is closed/stale
    if (nowSec >= candleCloseSec + tfSec) {
      return { active: false, remainingSeconds: null, label: null };
    }
    const remainingFromCandle =
      candleCloseSec > nowSec
        ? Math.ceil((candleCloseSec * 1000 - nowMs) / 1000)
        : getRemainingCandleSeconds(tf, nowMs);
    const clamped = Math.max(0, remainingFromCandle);
    return {
      active: true,
      remainingSeconds: clamped,
      label: formatCandleCountdown(clamped, tf),
    };
  }

  const remaining = getRemainingCandleSeconds(tf, nowMs);
  return {
    active: true,
    remainingSeconds: remaining,
    label: formatCandleCountdown(remaining, tf),
  };
}

/**
 * Formats remaining candle time in TradingView style:
 * - MM:SS for <= 1h (e.g. "04:48", "14:59", "59:12")
 * - HH:MM:SS for 4h / 1D (e.g. "03:42:15")
 * - Dd HH:MM for >= 24h (e.g. "4d 11:24")
 */
export function formatCandleCountdown(remainingSeconds: number, tf: Timeframe): string {
  const sec = Math.max(0, Math.floor(remainingSeconds));
  const pad = (n: number) => String(n).padStart(2, '0');

  if (sec >= 86400) {
    const days = Math.floor(sec / 86400);
    const hours = Math.floor((sec % 86400) / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    return `${days}d ${pad(hours)}:${pad(mins)}`;
  }

  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = sec % 60;

  if (
    hours > 0 ||
    tf === '2h' ||
    tf === '3h' ||
    tf === '4h' ||
    tf === '1D' ||
    tf === '1W' ||
    tf === '1M' ||
    tf === '3M' ||
    tf === '6M' ||
    tf === '12M'
  ) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }

  return `${pad(mins)}:${pad(secs)}`;
}

export function formatTimeframeShortLabel(tf: Timeframe): string {
  switch (tf) {
    case '1m':
      return '1';
    case '2m':
      return '2';
    case '3m':
      return '3';
    case '5m':
      return '5';
    case '10m':
      return '10';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '45m':
      return '45';
    case '1h':
      return '1H';
    case '2h':
      return '2H';
    case '3h':
      return '3H';
    case '4h':
      return '4H';
    case '1D':
      return '1D';
    case '1W':
      return '1W';
    case '1M':
      return '1M';
    case '3M':
      return '3M';
    case '6M':
      return '6M';
    case '12M':
      return '12M';
  }
}
