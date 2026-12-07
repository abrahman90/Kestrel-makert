import type { Candle, Timeframe } from '../types/market';

export interface CachedCandleEntry {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  fetchedAtMs: number;
  stale: boolean;
  dataSource?: string;
  hasMoreHistory: boolean;
}

export interface ChartCandleCacheOptions {
  maxEntries?: number;
  maxCandlesPerEntry?: number;
}

const DEFAULT_MAX_ENTRIES = 24;
const DEFAULT_MAX_CANDLES_PER_ENTRY = 2500;

export function makeCandleCacheKey(symbol: string, timeframe: Timeframe): string {
  return `${symbol.trim().toUpperCase()}|${timeframe}`;
}

/**
 * Bounded in-memory LRU cache keyed by (symbol, timeframe).
 * Allows instant frame-1 chart renders when switching back to recently viewed pairs,
 * while capping retained candle arrays to keep long-session JS heap flat.
 */
export class ChartCandleCache {
  private readonly maxEntries: number;
  private readonly maxCandlesPerEntry: number;
  private readonly entries = new Map<string, CachedCandleEntry>();

  constructor(options: ChartCandleCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.maxCandlesPerEntry = Math.max(
      100,
      options.maxCandlesPerEntry ?? DEFAULT_MAX_CANDLES_PER_ENTRY
    );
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
    meta: { stale?: boolean; dataSource?: string; hasMoreHistory?: boolean; nowMs?: number } = {}
  ): CachedCandleEntry {
    const key = makeCandleCacheKey(symbol, timeframe);
    const trimmed =
      candles.length > this.maxCandlesPerEntry
        ? candles.slice(candles.length - this.maxCandlesPerEntry)
        : candles.slice();

    const entry: CachedCandleEntry = {
      symbol: symbol.trim().toUpperCase(),
      timeframe,
      candles: trimmed,
      fetchedAtMs: meta.nowMs ?? Date.now(),
      stale: Boolean(meta.stale),
      dataSource: meta.dataSource,
      hasMoreHistory: meta.hasMoreHistory ?? trimmed.length > 0,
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
    hasMoreHistory?: boolean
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
}

export const chartCandleCache = new ChartCandleCache();
