import type { Candle, Timeframe } from '../types/market';
import { getCurrentBucketStartSeconds, getTimeframeDurationSeconds } from './candleTimer';

export interface ChartContext {
  symbol: string;
  timeframe: Timeframe;
  requestId: number;
}

export type ChartFeedState = 'loading' | 'live';

export interface LiveSeriesTickInput {
  symbol?: string;
  timeframe?: Timeframe;
  requestId?: number;
  price: number;
  bid?: number;
  ask?: number;
  volume?: number;
  time: number;
  provider?: string;
  tickType?: string;
}

export type FrameListener = (snapshot: LiveSeriesFrameSnapshot) => void;
export type StructuralListener = (
  candles: Candle[],
  reason: 'replace' | 'prepend' | 'rollover' | 'clear'
) => void;

export interface LiveSeriesFrameSnapshot {
  context: ChartContext | null;
  state: ChartFeedState;
  candles: Candle[];
  version: number;
  lastBarMutatedOnly: boolean;
  latestCandle: Candle | null;
  currentPrice: number | null;
  bid: number | null;
  ask: number | null;
  lastTickTimeSec: number | null;
}

export interface RafScheduler {
  request: (cb: () => void) => number;
  cancel: (id: number) => void;
}

const DEFAULT_MAX_RETAINED_BARS = 5000;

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
 * Single source of truth for the active chart's context, candle series, live forming bar,
 * and derived bid/ask quotes.
 *
 * Enforces strict `{ symbol, timeframe, requestId }` context isolation and a `'loading' | 'live'`
 * state gate:
 * - Ticks arriving while `'loading'` or belonging to any stale context are dropped silently.
 * - Live candle updates go through ONE place (`applyTick`) and coalesce canvas redraws into
 *   a single `requestAnimationFrame` callback with zero per-tick React state updates.
 * - The tail candle feeds the chart canvas, OHLC legend, Y-axis price label, Sell/Buy strip,
 *   and right sidebar price simultaneously.
 */
export class ChartLiveSeriesStore {
  private context: ChartContext | null = null;
  private nextRequestId = 0;
  private feedState: ChartFeedState = 'live';
  private candles: Candle[] = [];
  private version = 0;
  private lastTickTimeSec: number | null = null;
  private lastBidOffset = 0;
  private lastAskOffset = 0;
  private currentBid: number | null = null;
  private currentAsk: number | null = null;
  private pendingRafId: number | null = null;
  private pendingLastBarMutatedOnly = true;
  private readonly maxRetainedBars: number;
  private readonly scheduler: RafScheduler;
  private readonly frameListeners = new Set<FrameListener>();
  private readonly structuralListeners = new Set<StructuralListener>();

  // Telemetry / invariant counters
  private ticksApplied = 0;
  private ticksDropped = 0;
  private framesDispatched = 0;
  private structuralNotifications = 0;
  private setDataCallsForCurrentContext = 0;

  constructor(options?: { maxRetainedBars?: number; scheduler?: RafScheduler }) {
    this.maxRetainedBars = Math.max(500, options?.maxRetainedBars ?? DEFAULT_MAX_RETAINED_BARS);
    this.scheduler = options?.scheduler ?? createDefaultScheduler();
  }

  getContext(): ChartContext | null {
    return this.context;
  }

  getState(): ChartFeedState {
    return this.feedState;
  }

  matchesContext(
    candidate: Pick<ChartContext, 'symbol' | 'timeframe' | 'requestId'> | null | undefined
  ): boolean {
    if (!this.context || !candidate) return false;
    return (
      this.context.symbol === candidate.symbol &&
      this.context.timeframe === candidate.timeframe &&
      this.context.requestId === candidate.requestId
    );
  }

  /**
   * Begins a symbol/timeframe transition:
   * - Sets state = 'loading' (blocks all incoming ticks)
   * - Cancels pending rAF redraw
   * - Increments requestId and installs new { symbol, timeframe, requestId }
   * - Clears series, live-candle state, and quote cache
   */
  beginSwitch(symbol: string, timeframe: Timeframe): ChartContext {
    this.feedState = 'loading';
    this.cancelPendingFrame();
    this.nextRequestId += 1;
    const nextContext: ChartContext = {
      symbol,
      timeframe,
      requestId: this.nextRequestId,
    };
    this.context = nextContext;
    this.candles = [];
    this.lastTickTimeSec = null;
    this.lastBidOffset = 0;
    this.lastAskOffset = 0;
    this.currentBid = null;
    this.currentAsk = null;
    this.setDataCallsForCurrentContext = 0;
    this.version += 1;
    this.notifyStructural('clear');
    this.dispatchFrameNow(false);
    return nextContext;
  }

  /**
   * Applies fetched history with ONE authoritative setData() call and seeds the live-candle
   * state directly from the last historical bar. Silently drops stale contexts.
   */
  setData(
    nextCandles: Candle[],
    context?: ChartContext,
    quoteHint?: { bid?: number; ask?: number }
  ): boolean {
    if (context && !this.matchesContext(context)) {
      return false;
    }

    const copy =
      nextCandles.length > this.maxRetainedBars
        ? nextCandles.slice(nextCandles.length - this.maxRetainedBars).map((c) => ({ ...c }))
        : nextCandles.map((c) => ({ ...c }));

    this.candles = copy;
    this.version += 1;
    this.setDataCallsForCurrentContext += 1;

    const last = this.getLatestCandle();
    this.lastTickTimeSec = last ? last.time : null;
    this.updateQuoteOffsets(last?.close, quoteHint?.bid, quoteHint?.ask);
    this.syncQuotesFromLatestCandle();

    this.cancelPendingFrame();
    this.notifyStructural('replace');
    this.dispatchFrameNow(false);
    return true;
  }

  /**
   * Transitions the active context from 'loading' to 'live' so applyTick() accepts ticks.
   */
  markLive(context: ChartContext): boolean {
    if (!this.matchesContext(context)) {
      return false;
    }
    this.feedState = 'live';
    return true;
  }

  /**
   * Sets state back to 'loading' and cancels pending rAF without changing context.
   */
  pauseLive(): void {
    this.feedState = 'loading';
    this.cancelPendingFrame();
  }

  /**
   * Prepends older historical pages onto the active series while preserving the live tail
   * candle and without resetting feedState. Silently ignored if context changed.
   */
  prependHistory(mergedCandles: Candle[], context?: ChartContext): boolean {
    if (context && !this.matchesContext(context)) {
      return false;
    }
    const copy =
      mergedCandles.length > this.maxRetainedBars
        ? mergedCandles.slice(mergedCandles.length - this.maxRetainedBars).map((c) => ({ ...c }))
        : mergedCandles.map((c) => ({ ...c }));
    this.candles = copy;
    this.version += 1;
    this.syncQuotesFromLatestCandle();
    this.cancelPendingFrame();
    this.notifyStructural('prepend');
    this.dispatchFrameNow(false);
    return true;
  }

  getCandles(): Candle[] {
    return this.candles;
  }

  getLatestCandle(): Candle | null {
    return this.candles.length > 0 ? this.candles[this.candles.length - 1] : null;
  }

  getCurrentPrice(): number | null {
    const last = this.getLatestCandle();
    return last ? last.close : null;
  }

  getQuoteSnapshot(): { price: number | null; bid: number | null; ask: number | null } {
    return {
      price: this.getCurrentPrice(),
      bid: this.currentBid,
      ask: this.currentAsk,
    };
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
    ticksDropped: number;
    framesDispatched: number;
    structuralNotifications: number;
    setDataCallsForCurrentContext: number;
    state: ChartFeedState;
    requestId: number | null;
  } {
    return {
      barCount: this.candles.length,
      version: this.version,
      ticksApplied: this.ticksApplied,
      ticksDropped: this.ticksDropped,
      framesDispatched: this.framesDispatched,
      structuralNotifications: this.structuralNotifications,
      setDataCallsForCurrentContext: this.setDataCallsForCurrentContext,
      state: this.feedState,
      requestId: this.context?.requestId ?? null,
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

  /**
   * Backwards-compatible series setter used by replay/range overrides and existing tests.
   */
  replaceSeries(nextCandles: Candle[], reason: 'replace' | 'prepend' = 'replace'): void {
    if (reason === 'prepend') {
      this.prependHistory(nextCandles);
      return;
    }
    this.setData(nextCandles);
  }

  /**
   * Legacy helper retained for compatibility with unit tests; live chart feeds use `applyTick`
   * exclusively so there is never a second competing writer mutating the forming bar.
   */
  applyCandle(incoming: Candle, options?: { closed?: boolean }): boolean {
    if (this.context && this.feedState !== 'live') {
      return false;
    }
    if (!incoming || !Number.isFinite(incoming.time) || !Number.isFinite(incoming.close)) {
      return false;
    }

    const len = this.candles.length;
    if (len === 0) {
      this.candles = [{ ...incoming }];
      this.version += 1;
      this.lastTickTimeSec = incoming.time;
      this.syncQuotesFromLatestCandle();
      this.notifyStructural('rollover');
      this.scheduleFrame(false);
      return true;
    }

    const last = this.candles[len - 1];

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
      this.syncQuotesFromLatestCandle();
      this.scheduleFrame(true);
      return true;
    }

    if (incoming.time > last.time) {
      this.candles.push({ ...incoming });
      if (this.candles.length > this.maxRetainedBars) {
        this.candles.shift();
      }
      this.version += 1;
      this.lastTickTimeSec = Math.max(this.lastTickTimeSec ?? 0, incoming.time);
      this.syncQuotesFromLatestCandle();
      this.notifyStructural('rollover');
      this.scheduleFrame(false);
      return true;
    }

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
   * Single live-candle builder.
   *
   * Rules:
   * - Drops tick silently if state !== 'live' or tick context != active context.
   * - bucketTime = floor(tick.time / timeframeSeconds) * timeframeSeconds
   * - bucketTime == lastCandle.time: high = max(high, price), low = min(low, price), close = price. Never changes open.
   * - bucketTime > lastCandle.time: new candle with open = previous close, high = max(prevClose, price), low = min(prevClose, price), close = price.
   * - bucketTime < lastCandle.time: ignore.
   * - Coalesces redraws with requestAnimationFrame.
   */
  applyTick(tick: LiveSeriesTickInput, fallbackTimeframe?: Timeframe): boolean {
    if (this.context) {
      if (this.feedState !== 'live') {
        this.ticksDropped += 1;
        return false;
      }
      if (
        (tick.symbol !== undefined && tick.symbol !== this.context.symbol) ||
        (tick.timeframe !== undefined && tick.timeframe !== this.context.timeframe) ||
        (tick.requestId !== undefined && tick.requestId !== this.context.requestId)
      ) {
        this.ticksDropped += 1;
        return false;
      }
    }

    if (this.candles.length === 0) {
      this.ticksDropped += 1;
      return false;
    }

    if (tick.tickType && tick.tickType.toUpperCase() === 'QUOTE') {
      // Preserve live bid/ask spread offsets without altering candlestick OHLC
      const currentClose = this.getLatestCandle()?.close;
      if (this.updateQuoteOffsets(currentClose, tick.bid, tick.ask)) {
        this.syncQuotesFromLatestCandle();
        this.scheduleFrame(true);
      }
      return false;
    }

    if (!Number.isFinite(tick.price) || tick.price <= 0) {
      this.ticksDropped += 1;
      return false;
    }

    const activeTf = this.context?.timeframe ?? fallbackTimeframe;
    if (!activeTf) {
      this.ticksDropped += 1;
      return false;
    }
    const tfSec = getTimeframeDurationSeconds(activeTf);
    if (!Number.isFinite(tfSec) || tfSec <= 0) {
      this.ticksDropped += 1;
      return false;
    }

    const tickSec =
      typeof tick.time === 'number' && Number.isFinite(tick.time) && tick.time > 0
        ? Math.floor(tick.time)
        : 0;
    if (tickSec <= 0) {
      this.ticksDropped += 1;
      return false;
    }

    const len = this.candles.length;
    const last = this.candles[len - 1];
    const bucketTime = getCurrentBucketStartSeconds(activeTf, tickSec * 1000);

    // Ignore ticks belonging to older closed buckets
    if (bucketTime < last.time) {
      this.ticksDropped += 1;
      return false;
    }

    this.ticksApplied += 1;
    this.lastTickTimeSec = Math.max(this.lastTickTimeSec ?? 0, tickSec);
    this.updateQuoteOffsets(tick.price, tick.bid, tick.ask);
    const volIncrement =
      typeof tick.volume === 'number' && Number.isFinite(tick.volume) && tick.volume > 0
        ? tick.volume
        : 1;

    // Same bucket: mutate forming bar in place (never change open) + coalesce via rAF
    if (bucketTime === last.time) {
      const nextHigh = Math.max(last.high, tick.price);
      const nextLow = Math.min(last.low, tick.price);
      const changed =
        last.close !== tick.price ||
        last.high !== nextHigh ||
        last.low !== nextLow ||
        volIncrement > 0;
      if (!changed) {
        return false;
      }
      last.high = nextHigh;
      last.low = nextLow;
      last.close = tick.price;
      last.volume = (Number.isFinite(last.volume) ? last.volume : 0) + volIncrement;
      this.version += 1;
      this.syncQuotesFromLatestCandle();
      this.scheduleFrame(true);
      return true;
    }

    // Newer bucket: open = previous close, close = price, high/low envelope [open, price]
    const prevClose = last.close;
    const newBar: Candle = {
      time: bucketTime,
      open: prevClose,
      high: Math.max(prevClose, tick.price),
      low: Math.min(prevClose, tick.price),
      close: tick.price,
      volume: volIncrement,
      dataSource: tick.provider || last.dataSource,
    };
    this.candles.push(newBar);
    if (this.candles.length > this.maxRetainedBars) {
      this.candles.shift();
    }
    this.version += 1;
    this.syncQuotesFromLatestCandle();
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
    this.feedState = 'loading';
    this.cancelPendingFrame();
    this.frameListeners.clear();
    this.structuralListeners.clear();
  }

  private updateQuoteOffsets(anchorPrice: number | undefined, bid?: number, ask?: number): boolean {
    if (
      typeof bid === 'number' &&
      typeof ask === 'number' &&
      Number.isFinite(bid) &&
      Number.isFinite(ask) &&
      bid > 0 &&
      ask >= bid
    ) {
      const spread = ask - bid;
      let nextBidOffset: number;
      let nextAskOffset: number;
      if (
        typeof anchorPrice === 'number' &&
        Number.isFinite(anchorPrice) &&
        anchorPrice >= bid - 1e-9 &&
        anchorPrice <= ask + 1e-9
      ) {
        // Preserve exact pricing convention (e.g. BID-anchored Forex => bidOffset=0, askOffset=spread)
        nextBidOffset = Math.max(0, anchorPrice - bid);
        nextAskOffset = Math.max(0, ask - anchorPrice);
      } else {
        nextBidOffset = spread / 2;
        nextAskOffset = spread / 2;
      }
      if (
        Math.abs(nextBidOffset - this.lastBidOffset) > 1e-10 ||
        Math.abs(nextAskOffset - this.lastAskOffset) > 1e-10
      ) {
        this.lastBidOffset = nextBidOffset;
        this.lastAskOffset = nextAskOffset;
        return true;
      }
    }
    return false;
  }

  private syncQuotesFromLatestCandle(): void {
    const last = this.getLatestCandle();
    if (!last || !Number.isFinite(last.close) || last.close <= 0) {
      this.currentBid = null;
      this.currentAsk = null;
      return;
    }
    this.currentBid = Math.max(0, last.close - this.lastBidOffset);
    this.currentAsk = last.close + this.lastAskOffset;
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
    const latestCandle = this.getLatestCandle();
    const snapshot: LiveSeriesFrameSnapshot = {
      context: this.context,
      state: this.feedState,
      candles: this.candles,
      version: this.version,
      lastBarMutatedOnly,
      latestCandle,
      currentPrice: latestCandle ? latestCandle.close : null,
      bid: this.currentBid,
      ask: this.currentAsk,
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

  private notifyStructural(reason: 'replace' | 'prepend' | 'rollover' | 'clear'): void {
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
