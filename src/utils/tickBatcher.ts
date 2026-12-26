import type { Instrument, Timeframe } from '../types/market';

export interface QueuedTickPatch {
  symbol: string;
  price: number;
  bid?: number;
  ask?: number;
  time: number;
  provider?: string;
}

/**
 * Coalesces high-frequency WebSocket ticks per symbol and flushes them into React state
 * at a throttled cadence (default 500ms), dramatically reducing PlatformProvider commits
 * while preserving exact latest prices for watchlists, screener, and overview cards.
 */
export class PlatformTickBatcher {
  private readonly pending = new Map<string, QueuedTickPatch>();
  private readonly intervalMs: number;
  private readonly onFlush: (patches: Map<string, QueuedTickPatch>) => void;
  private readonly isHidden: () => boolean;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushCount = 0;

  constructor(options: {
    intervalMs?: number;
    onFlush: (patches: Map<string, QueuedTickPatch>) => void;
    isHidden?: () => boolean;
  }) {
    this.intervalMs = Math.max(50, options.intervalMs ?? 500);
    this.onFlush = options.onFlush;
    this.isHidden =
      options.isHidden ?? (() => typeof document !== 'undefined' && Boolean(document.hidden));
  }

  enqueue(patch: QueuedTickPatch): void {
    this.pending.set(patch.symbol, patch);
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.isHidden()) {
          // Keep latest ticks buffered while tab is hidden; reschedule lightly until visible
          if (this.pending.size > 0) {
            this.timer = setTimeout(() => {
              this.timer = null;
              this.flushNow();
            }, Math.max(this.intervalMs * 2, 1000));
          }
          return;
        }
        this.flushNow();
      }, this.intervalMs);
    }
  }

  flushNow(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pending.size === 0) return;
    const batch = new Map(this.pending);
    this.pending.clear();
    this.flushCount += 1;
    this.onFlush(batch);
  }

  pendingCount(): number {
    return this.pending.size;
  }

  getFlushCount(): number {
    return this.flushCount;
  }

  dispose(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending.clear();
  }
}

/**
 * Applies a batched map of latest symbol ticks onto the instruments array while preserving
 * object references for every untouched symbol (preventing downstream memo invalidation).
 */
export function applyTickBatchToInstruments(
  prev: Instrument[],
  batch: Map<string, QueuedTickPatch>,
  nowSec = Math.floor(Date.now() / 1000)
): Instrument[] {
  if (batch.size === 0 || prev.length === 0) return prev;
  let changed = false;
  const next = prev.map((inst) => {
    const tick = batch.get(inst.symbol);
    if (!tick) return inst;
    changed = true;

    const factor = Math.pow(10, inst.decimals);
    const nextPrice = tick.price;
    const effectivePrevClose =
      typeof inst.prevClose === 'number' && Number.isFinite(inst.prevClose) && inst.prevClose > 0
        ? inst.prevClose
        : nextPrice;
    const nextChange = Math.round((nextPrice - effectivePrevClose) * factor) / factor;
    const nextChangePct =
      effectivePrevClose > 0
        ? Number(((nextChange / effectivePrevClose) * 100).toFixed(2))
        : 0;
    const providerStr = tick.provider || '';
    const ageSeconds = Math.max(0, nowSec - tick.time);
    const isSim = providerStr === 'simulated' || inst.dataSource === 'simulated';
    const isRealtimeFeed =
      providerStr === 'binance' || providerStr === 'biquote' || inst.category === 'Crypto';
    const nextDataSource = providerStr || inst.dataSource;
    const nextDataStatus: Instrument['dataStatus'] = isSim
      ? 'SIMULATED'
      : ageSeconds > 60
      ? 'STALE'
      : !isRealtimeFeed && ageSeconds > 75
      ? 'DELAYED'
      : 'LIVE';
    const nextSparkline =
      inst.sparkline && inst.sparkline.length > 0
        ? [...inst.sparkline.slice(0, -1), nextPrice]
        : [effectivePrevClose, nextPrice];
    const prevHigh = typeof inst.high24h === 'number' && Number.isFinite(inst.high24h) ? inst.high24h : nextPrice;
    const prevLow = typeof inst.low24h === 'number' && Number.isFinite(inst.low24h) && inst.low24h > 0 ? inst.low24h : nextPrice;

    return {
      ...inst,
      price: nextPrice,
      prevClose: effectivePrevClose,
      bid: typeof tick.bid === 'number' ? tick.bid : nextPrice,
      ask: typeof tick.ask === 'number' ? tick.ask : nextPrice,
      change: nextChange,
      changePercent: nextChangePct,
      high24h: Math.max(prevHigh, nextPrice),
      low24h: Math.min(prevLow, nextPrice),
      sparkline: nextSparkline,
      status: inst.status === 'Unavailable' ? (inst.category === 'Crypto' ? '24/7' : 'Open') : inst.status,
      dataSource: nextDataSource,
      dataStatus: nextDataStatus,
      dataState: nextDataStatus,
      providerName: providerStr || inst.providerName,
      lastUpdatedAt: new Date(tick.time * 1000).toISOString(),
      quoteAgeSeconds: ageSeconds,
      delaySeconds: ageSeconds,
      noData: false,
    };
  });

  return changed ? next : prev;
}

/**
 * Computes exact WebSocket candle subscribe/unsubscribe diffs so ONLY the currently active
 * (symbol, timeframe) pair stays subscribed on the server (B8).
 */
export function computeActiveCandleSubscriptionDiff(
  currentSubscribedKeys: Set<string>,
  desiredActive: { symbol: string; timeframe: Timeframe } | null
): {
  toUnsubscribe: Array<{ symbol: string; timeframe: Timeframe }>;
  toSubscribe: Array<{ symbol: string; timeframe: Timeframe }>;
  nextKeys: Set<string>;
} {
  const desiredKey = desiredActive ? `${desiredActive.symbol}|${desiredActive.timeframe}` : null;
  const toUnsubscribe: Array<{ symbol: string; timeframe: Timeframe }> = [];
  const toSubscribe: Array<{ symbol: string; timeframe: Timeframe }> = [];
  const nextKeys = new Set<string>();

  currentSubscribedKeys.forEach((key) => {
    if (key !== desiredKey) {
      const [symbol, timeframe] = key.split('|') as [string, Timeframe];
      if (symbol && timeframe) {
        toUnsubscribe.push({ symbol, timeframe });
      }
    }
  });

  if (desiredActive && desiredKey) {
    nextKeys.add(desiredKey);
    if (!currentSubscribedKeys.has(desiredKey)) {
      toSubscribe.push(desiredActive);
    }
  }

  return { toUnsubscribe, toSubscribe, nextKeys };
}
