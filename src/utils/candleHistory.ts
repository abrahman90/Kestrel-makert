import { Candle } from '../types/market';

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
