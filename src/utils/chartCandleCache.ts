import type { Candle, Timeframe } from '../types/market';

export type HistoryEndState = 'more' | 'backfill_pending' | 'plan_limit' | 'exhausted';

export interface CachedCandleEntry {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  fetchedAtMs: number;
  stale: boolean;
  dataSource?: string;
  hasMoreHistory: boolean;
  historyEndState: HistoryEndState;
}

export interface ChartCandleCacheOptions {
  maxEntries?: number;
  maxCandlesPerEntry?: number;
}

export const DEFAULT_MAX_CACHE_ENTRIES = 8;
export const DEFAULT_MAX_CANDLES_PER_ENTRY = 5000;

export function makeCandleCacheKey(symbol: string, timeframe: Timeframe): string {
  return `${symbol.trim().toUpperCase()}|${timeframe}`;
}

/**
 * Merges a freshly fetched latest window (e.g. 500 bars) onto previously prefetched older
 * cached bars so switching back to a recently viewed pair refreshes the tail without discarding
 * up to `maxCandles` of prefetched history.
 */
export function mergeLatestWindowWithCached(
  freshLatest: Candle[],
  cachedExisting: Candle[] | null | undefined,
  maxCandles: number = DEFAULT_MAX_CANDLES_PER_ENTRY
): Candle[] {
  if (!cachedExisting || cachedExisting.length === 0) {
    return freshLatest.length > maxCandles
      ? freshLatest.slice(freshLatest.length - maxCandles)
      : freshLatest.slice();
  }
  if (freshLatest.length === 0) {
    return cachedExisting.length > maxCandles
      ? cachedExisting.slice(cachedExisting.length - maxCandles)
      : cachedExisting.slice();
  }

  const earliestFreshTime = freshLatest[0].time;
  const olderPrefix: Candle[] = [];
  for (let i = 0; i < cachedExisting.length; i++) {
    const bar = cachedExisting[i];
    if (bar.time < earliestFreshTime) {
      olderPrefix.push(bar);
    } else {
      break;
    }
  }
  if (olderPrefix.length === 0) {
    return freshLatest.length > maxCandles
      ? freshLatest.slice(freshLatest.length - maxCandles)
      : freshLatest.slice();
  }

  const combined = [...olderPrefix, ...freshLatest];
  return combined.length > maxCandles
    ? combined.slice(combined.length - maxCandles)
    : combined;
}

/**
 * Bounded in-memory LRU cache keyed by (symbol, timeframe).
 * Retains up to 5000 bars per pair across up to 8 recently viewed pairs (~40k bars max)
 * so instant frame-1 renders preserve deep history while keeping JS heap strictly bounded.
 */
export class ChartCandleCache {
  private readonly maxEntries: number;
  private readonly maxCandlesPerEntry: number;
  private readonly entries = new Map<string, CachedCandleEntry>();

  constructor(options: ChartCandleCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
    this.maxCandlesPerEntry = Math.max(
      100,
      options.maxCandlesPerEntry ?? DEFAULT_MAX_CANDLES_PER_ENTRY
    );
  }

  getMaxEntries(): number {
    return this.maxEntries;
  }

  getMaxCandlesPerEntry(): number {
    return this.maxCandlesPerEntry;
  }

  get(symbol: string, timeframe: Timeframe): CachedCandleEntry | null {
    const key = makeCandleCacheKey(symbol, timeframe);
    const existing = this.entries.get(key);
    if (!existing) return null;
    // Refresh LRU recency
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  set(
    symbol: string,
    timeframe: Timeframe,
    candles: Candle[],
    meta: {
      stale?: boolean;
      dataSource?: string;
      hasMoreHistory?: boolean;
      historyEndState?: HistoryEndState;
      nowMs?: number;
    } = {}
  ): CachedCandleEntry {
    const key = makeCandleCacheKey(symbol, timeframe);
    const trimmed =
      candles.length > this.maxCandlesPerEntry
        ? candles.slice(candles.length - this.maxCandlesPerEntry)
        : candles.slice();

    const hasMore = meta.hasMoreHistory ?? trimmed.length > 0;
    const endState: HistoryEndState =
      meta.historyEndState ?? (hasMore ? 'more' : 'exhausted');

    const entry: CachedCandleEntry = {
      symbol: symbol.trim().toUpperCase(),
      timeframe,
      candles: trimmed,
      fetchedAtMs: meta.nowMs ?? Date.now(),
      stale: Boolean(meta.stale),
      dataSource: meta.dataSource,
      hasMoreHistory: hasMore,
      historyEndState: endState,
    };

    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, entry);

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }

    return entry;
  }

  /**
   * Syncs the latest candle series (e.g. after live ticks or older history prepend)
   * without bumping fetchedAtMs unnecessarily.
   */
  syncCandles(
    symbol: string,
    timeframe: Timeframe,
    candles: Candle[],
    hasMoreHistory?: boolean,
    historyEndState?: HistoryEndState
  ): void {
    const key = makeCandleCacheKey(symbol, timeframe);
    const existing = this.entries.get(key);
    if (!existing) return;
    existing.candles =
      candles.length > this.maxCandlesPerEntry
        ? candles.slice(candles.length - this.maxCandlesPerEntry)
        : candles.slice();
    if (hasMoreHistory !== undefined) {
      existing.hasMoreHistory = hasMoreHistory;
    }
    if (historyEndState !== undefined) {
      existing.historyEndState = historyEndState;
    }
  }

  invalidate(symbol: string, timeframe?: Timeframe): void {
    const normSym = symbol.trim().toUpperCase();
    if (timeframe) {
      this.entries.delete(makeCandleCacheKey(normSym, timeframe));
      return;
    }
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(`${normSym}|`)) {
        this.entries.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }

  totalCachedBars(): number {
    let total = 0;
    for (const entry of this.entries.values()) {
      total += entry.candles.length;
    }
    return total;
  }
}

export const chartCandleCache = new ChartCandleCache();
