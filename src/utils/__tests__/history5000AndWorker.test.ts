import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle, IndicatorConfig } from '../../types/market';
import {
  ChartCandleCache,
  DEFAULT_MAX_CACHE_ENTRIES,
  DEFAULT_MAX_CANDLES_PER_ENTRY,
  HistoryEndState,
  mergeLatestWindowWithCached,
} from '../chartCandleCache';
import { ChartHistoryPrefetcher, HistoryPageResponse } from '../chartHistoryPrefetcher';
import { mergePrependedCandles } from '../candleHistory';
import { IncrementalIndicatorEngine } from '../incrementalIndicators';
import {
  createIndicatorComputeClient,
  MinimalWorkerLike,
} from '../indicatorWorkerClient';
import type { IndicatorWorkerRequest } from '../indicatorWorker';

function makeCandles(count: number, startSec = 1_700_000_000, stepSec = 60): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const base = 50_000 + Math.sin(i * 0.05) * 400 + i * 0.25;
    out.push({
      time: startSec + i * stepSec,
      open: base,
      high: base + 15,
      low: base - 15,
      close: base + 4,
      volume: 100 + (i % 50),
    });
  }
  return out;
}

const ALL_INDICATORS: IndicatorConfig[] = [
  { id: 'volume', label: 'Volume', shortName: 'Vol', category: 'Overlay', enabled: true, color: '#089981', params: {} },
  { id: 'ema20', label: 'EMA 20', shortName: 'EMA 20', category: 'Overlay', enabled: true, color: '#F0B90B', params: { period: 20 } },
  { id: 'ema50', label: 'EMA 50', shortName: 'EMA 50', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 50 } },
  { id: 'sma200', label: 'SMA 100', shortName: 'SMA 100', category: 'Overlay', enabled: true, color: '#AB47BC', params: { period: 100 } },
  { id: 'bb', label: 'BB', shortName: 'BB', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 20, mult: 2 } },
  { id: 'rsi', label: 'RSI', shortName: 'RSI', category: 'Oscillator', enabled: true, color: '#AB47BC', params: { period: 14 } },
  { id: 'macd', label: 'MACD', shortName: 'MACD', category: 'Oscillator', enabled: true, color: '#2962FF', params: { fast: 12, slow: 26, signal: 9 } },
];

describe('5000-bar history prefetch, plan limit, bounded cache, and Web Worker fallback', () => {
  it('starts background prefetch only after first paint and sequentially loads pages 2..10 to 5000 then marks plan_limit', async () => {
    const totalServerBars = 5500;
    const allBars = makeCandles(totalServerBars);
    // First load stays 500 bars
    let currentSeries = allBars.slice(totalServerBars - 500);
    const states: HistoryEndState[] = [];
    const fetchedCursors: number[] = [];
    const scheduledIdleCallbacks: Array<() => void> = [];

    const prefetcher = new ChartHistoryPrefetcher({
      symbol: 'BTC/USD',
      timeframe: '1m',
      maxHistoryBars: 5000,
      pageSize: 500,
      getCurrentCandles: () => currentSeries,
      fetchPage: async ({ before, limit }) => {
        fetchedCursors.push(before);
        const idx = allBars.findIndex((c) => c.time === before);
        const cutoffIdx = totalServerBars - 5000;
        if (idx <= cutoffIdx) {
          return { candles: [], historyLimitReached: true, historyLimitBars: 5000 };
        }
        const start = Math.max(cutoffIdx, idx - limit);
        const page = allBars.slice(start, idx);
        return {
          candles: page,
          historyLimitReached: start <= cutoffIdx,
          historyLimitBars: 5000,
        };
      },
      onPagePrepended: (older) => {
        const merged = mergePrependedCandles(older, currentSeries);
        currentSeries = merged.candles;
        return merged.prependedCount;
      },
      onStateChange: ({ endState }) => {
        states.push(endState);
      },
      scheduleIdle: (cb) => {
        scheduledIdleCallbacks.push(cb);
        return () => {
          const i = scheduledIdleCallbacks.indexOf(cb);
          if (i >= 0) scheduledIdleCallbacks.splice(i, 1);
        };
      },
    });

    // Before first paint, nothing has been fetched or scheduled
    assert.equal(currentSeries.length, 500);
    assert.equal(fetchedCursors.length, 0);
    assert.equal(scheduledIdleCallbacks.length, 0);

    // After first paint, kick off background prefetch and drain idle queue sequentially
    prefetcher.startBackgroundPrefetch();
    assert.equal(scheduledIdleCallbacks.length, 1);

    let safety = 0;
    while (scheduledIdleCallbacks.length > 0 && safety < 20) {
      safety++;
      const cb = scheduledIdleCallbacks.shift()!;
      cb();
      await new Promise((r) => setTimeout(r, 0));
    }

    assert.equal(currentSeries.length, 5000);
    assert.equal(fetchedCursors.length, 9); // pages 2..10 (9 * 500 = 4500 added to initial 500)
    assert.equal(prefetcher.getEndState(), 'plan_limit');
    assert.equal(prefetcher.getPageTimings().length, 9);
    assert.equal(states[states.length - 1], 'plan_limit');
  });

  it('distinguishes empty exhausted provider page ("No more history available") from plan limit and supports PENDING backfill resume', async () => {
    let currentSeries = makeCandles(500, 1_700_000_000);
    let callCount = 0;

    const prefetcher = new ChartHistoryPrefetcher({
      symbol: 'XAU/USD',
      timeframe: '1h',
      maxHistoryBars: 5000,
      pageSize: 500,
      getCurrentCandles: () => currentSeries,
      fetchPage: async (): Promise<HistoryPageResponse> => {
        callCount++;
        if (callCount === 1) {
          // Server reports backfill PENDING
          return { candles: [], rawBackfillStatus: 'PENDING', historyLimitReached: false, historyLimitBars: 5000 };
        }
        if (callCount === 2) {
          // Backfill landed 200 older bars
          return {
            candles: makeCandles(200, 1_700_000_000 - 200 * 60),
            rawBackfillStatus: 'NONE',
            historyLimitReached: false,
            historyLimitBars: 5000,
          };
        }
        // Provider truly has no more history
        return { candles: [], rawBackfillStatus: 'NONE', historyLimitReached: false, historyLimitBars: 5000 };
      },
      onPagePrepended: (older) => {
        const merged = mergePrependedCandles(older, currentSeries);
        currentSeries = merged.candles;
        return merged.prependedCount;
      },
      onStateChange: () => {},
    });

    await prefetcher.requestNextPageNow('scroll');
    assert.equal(prefetcher.getEndState(), 'backfill_pending');

    // WebSocket candles_refreshed arrives -> resumes automatically
    prefetcher.notifyServerBackfillRefreshed();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(currentSeries.length, 700);
    assert.equal(prefetcher.getEndState(), 'more');

    // Next scroll reaches true provider exhaustion -> distinct 'exhausted' state
    await prefetcher.requestNextPageNow('scroll');
    assert.equal(prefetcher.getEndState(), 'exhausted');
  });

  it('dedupes concurrent scroll requests and aborts in-flight requests cleanly on symbol switch', async () => {
    const series = makeCandles(500);
    let fetchCalls = 0;
    let aborted = false;
    const pendingResolvers: Array<() => void> = [];

    const prefetcher = new ChartHistoryPrefetcher({
      symbol: 'ETH/USD',
      timeframe: '5m',
      maxHistoryBars: 5000,
      getCurrentCandles: () => series,
      fetchPage: ({ signal }) => {
        fetchCalls++;
        signal.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise<HistoryPageResponse>((resolve) => {
          pendingResolvers.push(() =>
            resolve({ candles: makeCandles(500, series[0].time - 500 * 60) })
          );
        });
      },
      onPagePrepended: () => 500,
      onStateChange: () => {},
    });

    // Two concurrent scroll requests -> deduped to 1 fetch
    const p1 = prefetcher.requestNextPageNow('scroll');
    const p2 = prefetcher.requestNextPageNow('scroll');
    assert.equal(fetchCalls, 1);

    // Symbol switch disposes prefetcher -> aborts AbortSignal immediately
    prefetcher.dispose();
    assert.equal(aborted, true);
    for (const r of pendingResolvers) r();
    await Promise.all([p1, p2]);
  });

  it('bounds cache memory to 8 entries x 5000 bars and preserves prefetched older pages on tail refresh', () => {
    const cache = new ChartCandleCache();
    assert.equal(cache.getMaxEntries(), DEFAULT_MAX_CACHE_ENTRIES);
    assert.equal(cache.getMaxCandlesPerEntry(), DEFAULT_MAX_CANDLES_PER_ENTRY);
    assert.equal(cache.getMaxEntries(), 8);
    assert.equal(cache.getMaxCandlesPerEntry(), 5000);

    // Insert 12 symbols of 5000 bars each -> bounded to 8 entries = 40,000 bars max
    for (let i = 0; i < 12; i++) {
      cache.set(`SYM${i}/USD`, '1m', makeCandles(5000));
    }
    assert.equal(cache.size(), 8);
    assert.equal(cache.totalCachedBars(), 40_000);

    // Tail refresh of latest 500 bars preserves the 4500 older cached bars
    const full5000 = makeCandles(5000);
    const freshTail = makeCandles(500, full5000[4500].time);
    const merged = mergeLatestWindowWithCached(freshTail, full5000, 5000);
    assert.equal(merged.length, 5000);
    assert.equal(merged[0].time, full5000[0].time);
    assert.equal(merged[4999].time, freshTail[499].time);
  });

  it('computes indicators via Web Worker for >1000 bars and falls back seamlessly to main thread when Worker is unavailable or errors', async () => {
    const candles5000 = makeCandles(5000);

    // 1. Main-thread fallback when Worker is unavailable (Node/SSR/older browser)
    const fallbackClient = createIndicatorComputeClient({ workerFactory: () => null });
    const fallbackOut = await fallbackClient.computeAsync(candles5000, 'candles', ALL_INDICATORS);
    assert.equal(fallbackOut.usedWorker, false);
    assert.equal(fallbackOut.displayCandles.length, 5000);
    assert.equal(fallbackOut.indicatorSeries.ema20?.length, 5000);
    assert.equal(fallbackOut.indicatorSeries.rsi?.length, 5000);
    assert.equal(fallbackOut.indicatorSeries.macd?.macd.length, 5000);

    // 2. Simulated Web Worker path + snapshot adoption for O(1) subsequent live ticks
    const mockWorker: MinimalWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(msg: IndicatorWorkerRequest) {
        const eng = new IncrementalIndicatorEngine();
        const res = eng.compute(msg.candles, msg.chartStyle, msg.indicators);
        queueMicrotask(() => {
          this.onmessage?.({
            data: {
              requestId: msg.requestId,
              displayCandles: res.displayCandles,
              indicatorSeries: res.indicatorSeries,
              snapshot: eng.exportSnapshot(),
              durationMs: 1.5,
            },
          });
        });
      },
      terminate() {},
    };
    const workerClient = createIndicatorComputeClient({ workerFactory: () => mockWorker });
    const workerOut = await workerClient.computeAsync(candles5000, 'candles', ALL_INDICATORS);
    assert.equal(workerOut.usedWorker, true);
    assert.deepEqual(workerOut.indicatorSeries.ema20?.slice(-5), fallbackOut.indicatorSeries.ema20?.slice(-5));
    assert.ok(workerOut.snapshot);

    // Adopting worker snapshot lets main-thread engine run O(1) incremental live tick with 0 full recomputes
    const mainEngine = new IncrementalIndicatorEngine();
    mainEngine.adoptSnapshot(workerOut.snapshot!);
    const ticked = candles5000.slice();
    ticked[4999] = { ...ticked[4999], close: ticked[4999].close + 10, high: ticked[4999].high + 10 };
    mainEngine.compute(ticked, 'candles', ALL_INDICATORS);
    assert.equal(mainEngine.getStats().fullRecomputes, 0);
    assert.equal(mainEngine.getStats().incrementalUpdates, 1);

    // 3. Runtime worker error triggers seamless main-thread fallback
    const failingWorker: MinimalWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        queueMicrotask(() => this.onerror?.(new Error('worker crashed')));
      },
      terminate() {},
    };
    const resilientClient = createIndicatorComputeClient({ workerFactory: () => failingWorker });
    const recovered = await resilientClient.computeAsync(candles5000, 'candles', ALL_INDICATORS);
    assert.equal(recovered.usedWorker, false);
    assert.equal(recovered.indicatorSeries.rsi?.length, 5000);
  });
});
