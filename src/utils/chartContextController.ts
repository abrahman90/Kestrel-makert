import type { Candle, Timeframe } from '../types/market';
import type { CandlesResponseWithMeta } from '../api/kestrelApi';
import type { ChartContext, ChartLiveSeriesStore, LiveSeriesTickInput } from './chartLiveSeriesStore';

export interface RawLiveFeedTick {
  symbol: string;
  price: number;
  bid?: number;
  ask?: number;
  time: number;
  receivedTime?: number;
  provider?: string;
  tickType?: string;
}

export interface ChartContextLogger {
  debug: (message: string, details?: Record<string, unknown>) => void;
}

const DEFAULT_LOGGER: ChartContextLogger = {
  debug: (message, details) => {
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
      if (details) {
        console.debug(message, details);
      } else {
        console.debug(message);
      }
    }
  },
};

export interface ChartContextControllerOptions {
  store: ChartLiveSeriesStore;
  fetchHistory: (
    ctx: ChartContext,
    signal: AbortSignal
  ) => Promise<CandlesResponseWithMeta>;
  subscribeTicks: (
    symbol: string,
    listener: (tick: RawLiveFeedTick) => void
  ) => () => void;
  subscribeBackfillRefresh?: (
    symbol: string,
    timeframe: Timeframe,
    listener: (meta: { count: number; dataSource?: string }) => void
  ) => () => void;
  resolveInitialSeries?: (
    ctx: ChartContext,
    res: CandlesResponseWithMeta
  ) => {
    candles: Candle[];
    quoteHint?: { bid?: number; ask?: number };
  };
  onSwitchStarted?: (ctx: ChartContext) => void;
  onHistoryApplied?: (
    ctx: ChartContext,
    candles: Candle[],
    res: CandlesResponseWithMeta
  ) => void;
  onHistoryError?: (ctx: ChartContext, err: unknown) => void;
  onLiveTickApplied?: (ctx: ChartContext, tick: RawLiveFeedTick) => void;
  onBackfillRefreshed?: (
    ctx: ChartContext,
    meta: { count: number; dataSource?: string }
  ) => void;
  onStopExtraResources?: () => void;
  logger?: ChartContextLogger;
}

/**
 * Coordinates symbol & timeframe switching in a single deterministic 9-step pipeline.
 *
 * Guarantees:
 * - Only ONE `{ symbol, timeframe, requestId }` context is active at any instant.
 * - While switching, `state === 'loading'` and all incoming ticks are dropped silently.
 * - Old live subscriptions, timers, rAFs, and AbortControllers are torn down BEFORE fetching.
 * - History is applied with ONE `setData()` call, seeding live-candle state from the last bar.
 * - Live feed starts ONLY after history has been applied and is verified to match `requestId`.
 * - At most ONE live tick subscription exists at any time.
 */
export class ChartContextController {
  private readonly opts: ChartContextControllerOptions;
  private readonly logger: ChartContextLogger;

  private activeAbortController: AbortController | null = null;
  private activeTickUnsub: (() => void) | null = null;
  private activeRefreshUnsub: (() => void) | null = null;
  private activeSubscriptionContext: ChartContext | null = null;
  private activeSubscriptionCount = 0;
  private maxConcurrentSubscriptionsObserved = 0;
  private readonly activeTimeouts = new Set<ReturnType<typeof setTimeout>>();
  private readonly activeIntervals = new Set<ReturnType<typeof setInterval>>();
  private readonly activeRafs = new Set<number>();
  private disposed = false;

  constructor(options: ChartContextControllerOptions) {
    this.opts = options;
    this.logger = options.logger ?? DEFAULT_LOGGER;
  }

  getActiveContext(): ChartContext | null {
    return this.opts.store.getContext();
  }

  getActiveSubscriptionCount(): number {
    return this.activeSubscriptionCount;
  }

  getMaxConcurrentSubscriptionsObserved(): number {
    return this.maxConcurrentSubscriptionsObserved;
  }

  registerTimeout(fn: () => void, delayMs: number): ReturnType<typeof setTimeout> {
    const id = setTimeout(() => {
      this.activeTimeouts.delete(id);
      if (!this.disposed) {
        fn();
      }
    }, delayMs);
    this.activeTimeouts.add(id);
    return id;
  }

  registerInterval(fn: () => void, intervalMs: number): ReturnType<typeof setInterval> {
    const id = setInterval(() => {
      if (!this.disposed) {
        fn();
      }
    }, intervalMs);
    this.activeIntervals.add(id);
    return id;
  }

  registerRaf(fn: () => void): number | null {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      fn();
      return null;
    }
    const id = window.requestAnimationFrame(() => {
      this.activeRafs.delete(id);
      if (!this.disposed) {
        fn();
      }
    });
    this.activeRafs.add(id);
    return id;
  }

  /**
   * Executes the exact 9-step context switch for (symbol, timeframe).
   */
  async switchContext(symbol: string, timeframe: Timeframe): Promise<ChartContext | null> {
    if (this.disposed || !symbol) {
      return null;
    }

    const store = this.opts.store;

    // Step 1: Set state = "loading". Ignore all incoming ticks while loading.
    store.pauseLive();

    // Step 2: Fully stop the old live feed, clear every timer/interval, cancel pending rAFs.
    this.stopLiveFeed();
    this.clearTimersAndRafs();
    this.opts.onStopExtraResources?.();

    // Step 3: Cancel the old history request (AbortController) and increment requestId.
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    const abortController = new AbortController();
    this.activeAbortController = abortController;

    // Step 4: Increment requestId, install new context, clear series & live-candle state.
    const ctx = store.beginSwitch(symbol, timeframe);
    this.opts.onSwitchStarted?.(ctx);

    // Step 5: Fetch history for the new symbol and timeframe.
    let res: CandlesResponseWithMeta;
    try {
      res = await this.opts.fetchHistory(ctx, abortController.signal);
    } catch (err: unknown) {
      // Step 6 (error path): discard if aborted or requestId changed while waiting.
      if (this.disposed || !store.matchesContext(ctx)) {
        return null;
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null;
      }
      if (
        typeof err === 'object' &&
        err !== null &&
        'name' in err &&
        (err as { name?: unknown }).name === 'AbortError'
      ) {
        return null;
      }
      this.opts.onHistoryError?.(ctx, err);
      return null;
    }

    // Step 6: If requestId changed while waiting, discard the response and stop.
    if (this.disposed || !store.matchesContext(ctx)) {
      return null;
    }

    const resolved = this.opts.resolveInitialSeries
      ? this.opts.resolveInitialSeries(ctx, res)
      : { candles: res.candles };

    // Step 7 & Step 8: Apply history with ONE setData() call & seed live-candle state from last bar.
    const applied = store.setData(resolved.candles, ctx, resolved.quoteHint);
    if (!applied || this.disposed || !store.matchesContext(ctx)) {
      return null;
    }
    this.opts.onHistoryApplied?.(ctx, store.getCandles(), res);

    // Step 9: Start the live feed for the new context and set state = "live".
    this.startLiveFeed(ctx);
    store.markLive(ctx);

    return ctx;
  }

  /**
   * Stops the active live feed, aborts in-flight requests, clears timers/rAFs, and marks disposed.
   */
  dispose(): void {
    this.disposed = true;
    this.opts.store.pauseLive();
    this.stopLiveFeed();
    this.clearTimersAndRafs();
    this.opts.onStopExtraResources?.();
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  private startLiveFeed(ctx: ChartContext): void {
    // Guarantee zero lingering subscriptions before creating the single active one
    this.stopLiveFeed();

    this.activeSubscriptionContext = ctx;
    this.activeSubscriptionCount += 1;
    if (this.activeSubscriptionCount > this.maxConcurrentSubscriptionsObserved) {
      this.maxConcurrentSubscriptionsObserved = this.activeSubscriptionCount;
    }

    this.logger.debug('[ChartLiveFeed] subscribe', {
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      requestId: ctx.requestId,
      activeSubscriptions: this.activeSubscriptionCount,
    });

    const store = this.opts.store;
    this.activeTickUnsub = this.opts.subscribeTicks(ctx.symbol, (rawTick) => {
      if (this.disposed || !store.matchesContext(ctx) || store.getState() !== 'live') {
        return;
      }
      const contextualTick: LiveSeriesTickInput = {
        symbol: rawTick.symbol || ctx.symbol,
        timeframe: ctx.timeframe,
        requestId: ctx.requestId,
        price: rawTick.price,
        bid: rawTick.bid,
        ask: rawTick.ask,
        time: rawTick.time,
        provider: rawTick.provider,
        tickType: rawTick.tickType,
      };
      const applied = store.applyTick(contextualTick);
      if (applied) {
        this.opts.onLiveTickApplied?.(ctx, rawTick);
      }
    });

    if (this.opts.subscribeBackfillRefresh) {
      this.activeRefreshUnsub = this.opts.subscribeBackfillRefresh(
        ctx.symbol,
        ctx.timeframe,
        (meta) => {
          if (this.disposed || !store.matchesContext(ctx)) {
            return;
          }
          this.opts.onBackfillRefreshed?.(ctx, meta);
        }
      );
    }
  }

  private stopLiveFeed(): void {
    if (this.activeTickUnsub) {
      const prevCtx = this.activeSubscriptionContext;
      const unsub = this.activeTickUnsub;
      this.activeTickUnsub = null;
      this.activeSubscriptionContext = null;
      this.activeSubscriptionCount = Math.max(0, this.activeSubscriptionCount - 1);
      unsub();
      this.logger.debug('[ChartLiveFeed] unsubscribe', {
        symbol: prevCtx?.symbol ?? null,
        timeframe: prevCtx?.timeframe ?? null,
        requestId: prevCtx?.requestId ?? null,
        activeSubscriptions: this.activeSubscriptionCount,
      });
    }
    if (this.activeRefreshUnsub) {
      const unsubRefresh = this.activeRefreshUnsub;
      this.activeRefreshUnsub = null;
      unsubRefresh();
    }
  }

  private clearTimersAndRafs(): void {
    this.activeTimeouts.forEach((id) => clearTimeout(id));
    this.activeTimeouts.clear();
    this.activeIntervals.forEach((id) => clearInterval(id));
    this.activeIntervals.clear();
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      this.activeRafs.forEach((id) => window.cancelAnimationFrame(id));
    }
    this.activeRafs.clear();
  }
}
