import type { Candle, Timeframe } from '../types/market';
import { getTimeframeDurationSeconds } from './candleTimer';

export interface LiveSeriesTickInput {
  price: number;
  time: number;
  provider?: string;
  tickType?: string;
}

export type FrameListener = (snapshot: LiveSeriesFrameSnapshot) => void;
export type StructuralListener = (candles: Candle[], reason: 'replace' | 'prepend' | 'rollover') => void;

export interface LiveSeriesFrameSnapshot {
  candles: Candle[];
  version: number;
  lastBarMutatedOnly: boolean;
  latestCandle: Candle | null;
  lastTickTimeSec: number | null;
}

export interface RafScheduler {
  request: (cb: () => void) => number;
  cancel: (id: number) => void;
}

const DEFAULT_MAX_RETAINED_BARS = 4000;

function createDefaultScheduler(): RafScheduler {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return {
      request: (cb) => window.requestAnimationFrame(() => cb()),
      cancel: (id) => window.cancelAnimationFrame(id),
    };
  }
  return {
    request: (cb) => Number(setTimeout(cb, 16)),
    cancel: (id) => clearTimeout(id),
  };
}

/**
 * Imperative mutable candle store for the active chart.
 *
 * Live ticks and forming-candle WS frames mutate the tail candle in-place and coalesce
 * canvas redraws into a single requestAnimationFrame callback — triggering ZERO React
 * state updates per tick. Structural changes (initial load, older-history prepend, or
 * genuine interval rollover) notify structural listeners separately.
 */
export class ChartLiveSeriesStore {
  private candles: Candle[] = [];
  private version = 0;
  private lastTickTimeSec: number | null = null;
  private pendingRafId: number | null = null;
  private pendingLastBarMutatedOnly = true;
  private readonly maxRetainedBars: number;
  private readonly scheduler: RafScheduler;
  private readonly frameListeners = new Set<FrameListener>();
  private readonly structuralListeners = new Set<StructuralListener>();

  // Telemetry / test counters
  private ticksApplied = 0;
  private framesDispatched = 0;
  private structuralNotifications = 0;

  constructor(options?: { maxRetainedBars?: number; scheduler?: RafScheduler }) {
    this.maxRetainedBars = Math.max(500, options?.maxRetainedBars ?? DEFAULT_MAX_RETAINED_BARS);
    this.scheduler = options?.scheduler ?? createDefaultScheduler();
  }

  getCandles(): Candle[] {
    return this.candles;
  }

  getLatestCandle(): Candle | null {
    return this.candles.length > 0 ? this.candles[this.candles.length - 1] : null;
  }

  getVersion(): number {
    return this.version;
  }

  getLastTickTimeSec(): number | null {
    return this.lastTickTimeSec;
  }

  getStats(): {
    barCount: number;
    version: number;
    ticksApplied: number;
    framesDispatched: number;
    structuralNotifications: number;
  } {
    return {
      barCount: this.candles.length,
      version: this.version,
      ticksApplied: this.ticksApplied,
      framesDispatched: this.framesDispatched,
      structuralNotifications: this.structuralNotifications,
    };
  }

  subscribeFrame(listener: FrameListener): () => void {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  }

  subscribeStructural(listener: StructuralListener): () => void {
    this.structuralListeners.add(listener);
    return () => {
      this.structuralListeners.delete(listener);
    };
  }

  replaceSeries(nextCandles: Candle[], reason: 'replace' | 'prepend' = 'replace'): void {
    const copy =
      nextCandles.length > this.maxRetainedBars
        ? nextCandles.slice(nextCandles.length - this.maxRetainedBars)
        : nextCandles.map((c) => ({ ...c }));
    this.candles = copy;
    this.version += 1;
    if (reason === 'replace') {
      this.lastTickTimeSec = copy.length > 0 ? copy[copy.length - 1].time : null;
    }
    this.cancelPendingFrame();
    this.notifyStructural(reason);
    this.dispatchFrameNow(false);
  }

  /**
   * Applies an authoritative live candle frame in place (zero React setCandles on forming updates).
   * Only emits a structural notification if a new bar was appended.
   */
  applyCandle(incoming: Candle, options?: { closed?: boolean }): boolean {
    if (!incoming || !Number.isFinite(incoming.time) || !Number.isFinite(incoming.close)) {
      return false;
    }

    const len = this.candles.length;
    if (len === 0) {
      this.candles = [{ ...incoming }];
      this.version += 1;
      this.lastTickTimeSec = incoming.time;
      this.notifyStructural('rollover');
      this.scheduleFrame(false);
      return true;
    }

    const last = this.candles[len - 1];

    // Update current forming candle in place
    if (incoming.time === last.time) {
      const merged: Candle = options?.closed
        ? {
            ...last,
            ...incoming,
            open: last.open > 0 ? last.open : incoming.open,
            high: Math.max(last.high, incoming.high),
            low: Math.min(last.low, incoming.low),
            close: incoming.close,
            volume: Math.max(last.volume, incoming.volume),
          }
        : {
            ...last,
            ...incoming,
            open: last.open > 0 ? last.open : incoming.open,
            high: Math.max(last.high, incoming.high, incoming.close),
            low: Math.min(last.low, incoming.low, incoming.close),
            close: incoming.close,
            volume: Math.max(last.volume, incoming.volume),
          };
      this.candles[len - 1] = merged;
      this.version += 1;
      this.lastTickTimeSec = Math.max(this.lastTickTimeSec ?? 0, incoming.time);
      this.scheduleFrame(true);
      return true;
    }

    // Genuine rollover: append new bar
    if (incoming.time > last.time) {
      this.candles.push({ ...incoming });
      if (this.candles.length > this.maxRetainedBars) {
        this.candles.shift();
      }
      this.version += 1;
      this.lastTickTimeSec = Math.max(this.lastTickTimeSec ?? 0, incoming.time);
      this.notifyStructural('rollover');
      this.scheduleFrame(false);
      return true;
    }

    // Late finalization for an existing historical bar (binary search near tail)
    for (let i = len - 2; i >= Math.max(0, len - 20); i--) {
      if (this.candles[i].time === incoming.time) {
        this.candles[i] = { ...this.candles[i], ...incoming };
        this.version += 1;
        this.scheduleFrame(false);
        return true;
      }
    }

    return false;
  }

  /**
   * Applies a live trade/poll tick in place (zero React setCandles on forming bar updates).
   * Matches liveCandleUpdater.ts semantics exactly.
   */
  applyTick(tick: LiveSeriesTickInput, timeframe: Timeframe): boolean {
    if (this.candles.length === 0) return false;
    if (!Number.isFinite(tick.price) || tick.price <= 0) return false;
    if (tick.tickType && tick.tickType.toUpperCase() === 'QUOTE') return false;

    const tfSec = getTimeframeDurationSeconds(timeframe);
    if (!Number.isFinite(tfSec) || tfSec <= 0) return false;

    const tickSec =
      typeof tick.time === 'number' && Number.isFinite(tick.time) && tick.time > 0
        ? Math.floor(tick.time)
        : 0;
    if (tickSec <= 0) return false;

    const len = this.candles.length;
    const last = this.candles[len - 1];
    if (tickSec < last.time) return false;

    const bucketStart = Math.floor(tickSec / tfSec) * tfSec;
    this.ticksApplied += 1;
    this.lastTickTimeSec = Math.max(this.lastTickTimeSec ?? 0, tickSec);

    // Same forming bar: mutate in place + coalesce rAF
    if (bucketStart <= last.time) {
      const nextHigh = Math.max(last.high, tick.price);
      const nextLow = Math.min(last.low, tick.price);
      if (last.close === tick.price && last.high === nextHigh && last.low === nextLow) {
        return false;
      }
      last.high = nextHigh;
      last.low = nextLow;
      last.close = tick.price;
      this.version += 1;
      this.scheduleFrame(true);
      return true;
    }

    // Genuine interval rollover
    const newBar: Candle = {
      time: bucketStart,
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      volume: 0,
      dataSource: tick.provider || last.dataSource,
    };
    this.candles.push(newBar);
    if (this.candles.length > this.maxRetainedBars) {
      this.candles.shift();
    }
    this.version += 1;
    this.notifyStructural('rollover');
    this.scheduleFrame(false);
    return true;
  }

  flushPendingFrameNow(): void {
    if (this.pendingRafId === null) return;
    const lastOnly = this.pendingLastBarMutatedOnly;
    this.cancelPendingFrame();
    this.dispatchFrameNow(lastOnly);
  }

  dispose(): void {
    this.cancelPendingFrame();
    this.frameListeners.clear();
    this.structuralListeners.clear();
  }

  private scheduleFrame(lastBarMutatedOnly: boolean): void {
    if (!lastBarMutatedOnly) {
      this.pendingLastBarMutatedOnly = false;
    }
    if (this.pendingRafId !== null) {
      return;
    }
    this.pendingLastBarMutatedOnly = lastBarMutatedOnly;
    this.pendingRafId = this.scheduler.request(() => {
      const mutatedOnly = this.pendingLastBarMutatedOnly;
      this.pendingRafId = null;
      this.pendingLastBarMutatedOnly = true;
      this.dispatchFrameNow(mutatedOnly);
    });
  }

  private cancelPendingFrame(): void {
    if (this.pendingRafId !== null) {
      this.scheduler.cancel(this.pendingRafId);
      this.pendingRafId = null;
    }
    this.pendingLastBarMutatedOnly = true;
  }

  private dispatchFrameNow(lastBarMutatedOnly: boolean): void {
    this.framesDispatched += 1;
    const snapshot: LiveSeriesFrameSnapshot = {
      candles: this.candles,
      version: this.version,
      lastBarMutatedOnly,
      latestCandle: this.getLatestCandle(),
      lastTickTimeSec: this.lastTickTimeSec,
    };
    this.frameListeners.forEach((cb) => {
      try {
        cb(snapshot);
      } catch {
        // never break other listeners
      }
    });
  }

  private notifyStructural(reason: 'replace' | 'prepend' | 'rollover'): void {
    this.structuralNotifications += 1;
    this.structuralListeners.forEach((cb) => {
      try {
        cb(this.candles, reason);
      } catch {
        // never break other listeners
      }
    });
  }
}
