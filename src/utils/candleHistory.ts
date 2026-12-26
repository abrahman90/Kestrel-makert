import { Candle, MarketCategory, Timeframe } from '../types/market';

const NY_WEEKEND_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  hour12: false,
});

const INTRADAY_TIMEFRAMES = new Set<Timeframe>([
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '45m',
  '1h',
  '2h',
  '3h',
  '4h',
]);

/**
 * Returns true when `epochSec` falls inside the official closed-market weekend window
 * (Friday 17:00 NY -> Sunday 17:00 NY for intraday bars; Saturday for 1D bars).
 * Crypto (24/7) is never filtered.
 */
export function isClosedMarketWeekendCandle(
  epochSec: number,
  category: MarketCategory | string | undefined,
  timeframe: Timeframe
): boolean {
  if (!category || String(category).toLowerCase() === 'crypto') return false;
  if (!INTRADAY_TIMEFRAMES.has(timeframe) && timeframe !== '1D') return false;
  if (!Number.isFinite(epochSec) || epochSec <= 0) return false;

  const parts = NY_WEEKEND_FMT.formatToParts(new Date(epochSec * 1000));
  const weekday = parts.find((p) => p.type === 'weekday')?.value;
  const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const hour = hourRaw === 24 ? 0 : hourRaw;

  if (timeframe === '1D') {
    return weekday === 'Sat';
  }
  if (weekday === 'Sat') return true;
  if (weekday === 'Fri' && hour >= 17) return true;
  if (weekday === 'Sun' && hour < 17) return true;
  return false;
}

export function filterClosedMarketWeekendCandles(
  candles: Candle[],
  category: MarketCategory | string | undefined,
  timeframe: Timeframe
): Candle[] {
  if (!category || String(category).toLowerCase() === 'crypto' || candles.length === 0) {
    return candles;
  }
  return candles.filter((c) => !isClosedMarketWeekendCandle(c.time, category, timeframe));
}

export interface MergePrependedResult {
  candles: Candle[];
  prependedCount: number;
}

/**
 * Prepends older ascending candles before existing candles, deduplicating by UTC epoch second `time`
 * and returning the exact number of newly inserted leading bars so the viewport and drawings stay anchored.
 */
export function mergePrependedCandles(older: Candle[], existing: Candle[]): MergePrependedResult {
  if (older.length === 0) {
    return { candles: existing, prependedCount: 0 };
  }
  if (existing.length === 0) {
    const sorted = [...older].sort((a, b) => a.time - b.time);
    return { candles: sorted, prependedCount: sorted.length };
  }

  const earliestExistingTime = existing[0].time;
  const seen = new Set<number>(existing.map((c) => c.time));
  const freshOlder: Candle[] = [];

  for (const bar of older) {
    if (bar.time < earliestExistingTime && !seen.has(bar.time)) {
      seen.add(bar.time);
      freshOlder.push(bar);
    }
  }

  if (freshOlder.length === 0) {
    return { candles: existing, prependedCount: 0 };
  }

  freshOlder.sort((a, b) => a.time - b.time);
  return {
    candles: [...freshOlder, ...existing],
    prependedCount: freshOlder.length,
  };
}

/**
 * Computes valid rightOffset bounds allowing right whitespace past the latest bar
 * and scrolling all the way back to the oldest loaded candle.
 */
export function clampRightOffset(
  offset: number,
  totalBars: number,
  visibleCount: number,
  rightWhitespaceBars: number
): number {
  const minOffset = -Math.max(rightWhitespaceBars, Math.floor(visibleCount * 0.7));
  const maxOffset = Math.max(0, totalBars - Math.min(visibleCount, Math.max(8, totalBars)) + 4);
  return Math.max(minOffset, Math.min(maxOffset, offset));
}
