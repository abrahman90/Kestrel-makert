import type { Candle, Timeframe } from '../types/market';
import type { HistoryEndState } from './chartCandleCache';

export interface HistoryPageResponse {
  candles: Candle[];
  historyLimitReached?: boolean;
  historyLimitBars?: number;
  rawBackfillStatus?: 'NONE' | 'PENDING' | 'PARTIAL' | 'REFRESHING' | 'UNAVAILABLE';
}

export interface PrefetchPageTiming {
  pageNumber: number;
  barsReceived: number;
  totalBarsAfter: number;
  durationMs: number;
  triggeredBy: 'background' | 'scroll' | 'refresh';
}

export interface ChartHistoryPrefetcherConfig {
  symbol: string;
  timeframe: Timeframe;
  maxHistoryBars: number;
  pageSize?: number;
  initialEndState?: HistoryEndState;
  getCurrentCandles: () => Candle[];
  fetchPage: (params: {
    symbol: string;
    timeframe: Timeframe;
    before: number;
    limit: number;
    signal: AbortSignal;
  }) => Promise<HistoryPageResponse>;
  onPagePrepended: (olderCandles: Candle[], nextState: HistoryEndState, limitBars: number) => number;
  onStateChange: (state: {
    loading: boolean;
    endState: HistoryEndState;
    limitBars: number;
  }) => void;
  scheduleIdle?: (cb: () => void) => () => void;
  nowMs?: () => number;
}

function defaultScheduleIdle(cb: () => void): () => void {
  if (typeof window !== 'undefined') {
    const win = window as unknown as {
      requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(cb, { timeout: 1200 });
      return () => {
        if (typeof win.cancelIdleCallback === 'function') {
          win.cancelIdleCallback(id);
        }
      };
    }
    const timer = window.setTimeout(cb, 120);
    return () => window.clearTimeout(timer);
  }
  const timer = setTimeout(cb, 20);
  return () => clearTimeout(timer);
}

/**
 * Coordinates sequential background prefetching (after first paint) and on-demand scroll-left
 * pagination for a single `(symbol, timeframe)` chart session:
 * - Dedupes in-flight `before` cursor requests
 * - Aborts cleanly on dispose (symbol/timeframe switch)
 * - Yields between background pages via `requestIdleCallback` so rendering/input stay smooth
 * - Distinguishes plan limit reached vs backend backfill pending vs provider exhausted
 */
export class ChartHistoryPrefetcher {
  private readonly symbol: string;
  private readonly timeframe: Timeframe;
  private maxHistoryBars: number;
  private readonly pageSize: number;
  private readonly getCurrentCandles: () => Candle[];
  private readonly fetchPage: ChartHistoryPrefetcherConfig['fetchPage'];
  private readonly onPagePrepended: ChartHistoryPrefetcherConfig['onPagePrepended'];
  private readonly onStateChange: ChartHistoryPrefetcherConfig['onStateChange'];
  private readonly scheduleIdle: (cb: () => void) => () => void;
  private readonly nowMs: () => number;

  private disposed = false;
  private backgroundStarted = false;
  private inFlightPromise: Promise<void> | null = null;
  private inFlightBefore: number | null = null;
  private abortController: AbortController | null = null;
  private cancelIdleSchedule: (() => void) | null = null;
  private endState: HistoryEndState;
  private pageCounter = 1; // page 1 is the initial 500-bar first load
  private readonly pageTimings: PrefetchPageTiming[] = [];

  constructor(config: ChartHistoryPrefetcherConfig) {
    this.symbol = config.symbol;
    this.timeframe = config.timeframe;
    this.maxHistoryBars = Math.max(500, config.maxHistoryBars);
    this.pageSize = Math.max(100, config.pageSize ?? 500);
    this.getCurrentCandles = config.getCurrentCandles;
    this.fetchPage = config.fetchPage;
    this.onPagePrepended = config.onPagePrepended;
    this.onStateChange = config.onStateChange;
    this.scheduleIdle = config.scheduleIdle ?? defaultScheduleIdle;
    this.nowMs = config.nowMs ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.endState = config.initialEndState ?? 'more';
  }

  getEndState(): HistoryEndState {
    return this.endState;
  }

  getMaxHistoryBars(): number {
    return this.maxHistoryBars;
  }

  getPageTimings(): PrefetchPageTiming[] {
    return this.pageTimings.slice();
  }

  /**
   * Starts low-priority sequential background prefetching after the first chart paint.
   */
  startBackgroundPrefetch(): void {
    if (this.disposed || this.backgroundStarted) return;
    this.backgroundStarted = true;
    const current = this.getCurrentCandles();
    if (current.length >= this.maxHistoryBars) {
      this.setTerminalState('plan_limit');
      return;
    }
    if (this.endState === 'plan_limit' || this.endState === 'exhausted') {
      return;
    }
    this.scheduleNextBackgroundStep();
  }

  /**
   * High-priority demand trigger (e.g. viewport within 150 bars of left edge).
   * Dedupes with any already in-flight request.
   */
  requestNextPageNow(trigger: 'scroll' | 'refresh' = 'scroll'): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.endState === 'plan_limit' || this.endState === 'exhausted') {
      return Promise.resolve();
    }
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }
    this.clearIdleTimer();
    return this.runSinglePageFetch(trigger);
  }

  /**
   * Called when `candles_refreshed` WebSocket event arrives for this `(symbol, timeframe)`.
   * Resumes fetching if the server previously indicated `PENDING`/`PARTIAL` backfill.
   */
  notifyServerBackfillRefreshed(): void {
    if (this.disposed) return;
    if (this.endState === 'backfill_pending') {
      this.endState = 'more';
      void this.requestNextPageNow('refresh');
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearIdleTimer();
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.inFlightPromise = null;
    this.inFlightBefore = null;
  }

  private clearIdleTimer(): void {
    if (this.cancelIdleSchedule) {
      this.cancelIdleSchedule();
      this.cancelIdleSchedule = null;
    }
  }

  private scheduleNextBackgroundStep(): void {
    if (this.disposed || this.inFlightPromise) return;
    if (this.endState !== 'more') return;
    const current = this.getCurrentCandles();
    if (current.length === 0) return;
    if (current.length >= this.maxHistoryBars) {
      this.setTerminalState('plan_limit');
      return;
    }
    this.clearIdleTimer();
    this.cancelIdleSchedule = this.scheduleIdle(() => {
      this.cancelIdleSchedule = null;
      if (this.disposed || this.endState !== 'more' || this.inFlightPromise) return;
      void this.runSinglePageFetch('background');
    });
  }

  private setTerminalState(next: HistoryEndState): void {
    this.endState = next;
    this.clearIdleTimer();
    this.onStateChange({
      loading: false,
      endState: next,
      limitBars: this.maxHistoryBars,
    });
  }

  private runSinglePageFetch(trigger: 'background' | 'scroll' | 'refresh'): Promise<void> {
    const current = this.getCurrentCandles();
    if (current.length === 0) {
      return Promise.resolve();
    }
    if (current.length >= this.maxHistoryBars) {
      this.setTerminalState('plan_limit');
      return Promise.resolve();
    }

    const earliestTime = current[0].time;
    if (!Number.isFinite(earliestTime) || earliestTime <= 0) {
      this.setTerminalState('exhausted');
      return Promise.resolve();
    }
    if (this.inFlightBefore === earliestTime && this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const remainingBudget = Math.max(1, this.maxHistoryBars - current.length);
    const requestLimit = Math.min(this.pageSize, remainingBudget);

    const controller = new AbortController();
    this.abortController = controller;
    this.inFlightBefore = earliestTime;
    const startedAt = this.nowMs();

    this.onStateChange({
      loading: true,
      endState: this.endState,
      limitBars: this.maxHistoryBars,
    });

    const promise = this.fetchPage({
      symbol: this.symbol,
      timeframe: this.timeframe,
      before: earliestTime,
      limit: requestLimit,
      signal: controller.signal,
    })
      .then((res) => {
        if (this.disposed || controller.signal.aborted) return;

        if (typeof res.historyLimitBars === 'number' && res.historyLimitBars > 0) {
          this.maxHistoryBars = res.historyLimitBars;
        }

        const serverBackfillPending =
          res.rawBackfillStatus === 'PENDING' ||
          res.rawBackfillStatus === 'PARTIAL' ||
          res.rawBackfillStatus === 'REFRESHING';

        const serverHitPlanLimit = Boolean(res.historyLimitReached);
        const rawCandles = Array.isArray(res.candles) ? res.candles : [];

        let nextEndState: HistoryEndState = 'more';
        let prependedCount = 0;

        if (rawCandles.length > 0) {
          const latestCountBefore = this.getCurrentCandles().length;
          const projectedTotal = latestCountBefore + rawCandles.length;
          if (serverHitPlanLimit || projectedTotal >= this.maxHistoryBars) {
            nextEndState = 'plan_limit';
          } else if (serverBackfillPending && rawCandles.length < requestLimit) {
            nextEndState = 'backfill_pending';
          } else if (rawCandles.length < Math.min(requestLimit, 50)) {
            nextEndState = 'exhausted';
          }
          prependedCount = this.onPagePrepended(rawCandles, nextEndState, this.maxHistoryBars);
          const totalAfter = this.getCurrentCandles().length;
          this.pageCounter += 1;
          this.pageTimings.push({
            pageNumber: this.pageCounter,
            barsReceived: prependedCount,
            totalBarsAfter: totalAfter,
            durationMs: Math.max(0, Math.round((this.nowMs() - startedAt) * 10) / 10),
            triggeredBy: trigger,
          });
          if (totalAfter >= this.maxHistoryBars) {
            nextEndState = 'plan_limit';
          } else if (prependedCount === 0 && !serverBackfillPending) {
            nextEndState = serverHitPlanLimit ? 'plan_limit' : 'exhausted';
          }
        } else {
          if (serverHitPlanLimit || this.getCurrentCandles().length >= this.maxHistoryBars) {
            nextEndState = 'plan_limit';
          } else if (serverBackfillPending) {
            nextEndState = 'backfill_pending';
          } else {
            nextEndState = 'exhausted';
          }
        }

        this.endState = nextEndState;
        this.onStateChange({
          loading: false,
          endState: nextEndState,
          limitBars: this.maxHistoryBars,
        });
      })
      .catch((err: unknown) => {
        if (this.disposed || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        // Stop tight retry loops on network failure while preserving already-loaded candles
        this.endState = 'exhausted';
        this.onStateChange({
          loading: false,
          endState: 'exhausted',
          limitBars: this.maxHistoryBars,
        });
      })
      .finally(() => {
        if (this.abortController === controller) {
          this.abortController = null;
        }
        this.inFlightPromise = null;
        this.inFlightBefore = null;
        if (!this.disposed && this.backgroundStarted && this.endState === 'more') {
          this.scheduleNextBackgroundStep();
        }
      });

    this.inFlightPromise = promise;
    return promise;
  }
}
