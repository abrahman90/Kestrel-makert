import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle, Timeframe } from '../../types/market';
import type { CandlesResponseWithMeta } from '../../api/kestrelApi';
import { ChartLiveSeriesStore, LiveSeriesFrameSnapshot } from '../chartLiveSeriesStore';
import { ChartContextController, RawLiveFeedTick } from '../chartContextController';
import { getTimeframeDurationSeconds } from '../candleTimer';

function createManualRaf() {
  let nextId = 1;
  const queue = new Map<number, () => void>();
  return {
    scheduler: {
      request(cb: () => void): number {
        const id = nextId++;
        queue.set(id, cb);
        return id;
      },
      cancel(id: number): void {
        queue.delete(id);
      },
    },
    pendingCount: () => queue.size,
    flushFrame() {
      const callbacks = Array.from(queue.values());
      queue.clear();
      for (const cb of callbacks) cb();
    },
  };
}

const SYMBOLS: Array<{ symbol: string; basePrice: number; halfSpread: number }> = [
  { symbol: 'EUR/CAD', basePrice: 1.512, halfSpread: 0.0001 },
  { symbol: 'GBP/JPY', basePrice: 194.25, halfSpread: 0.015 },
  { symbol: 'USD/ZAR', basePrice: 18.14, halfSpread: 0.005 },
  { symbol: 'BTC/USD', basePrice: 95200.0, halfSpread: 0.5 },
  { symbol: 'XAU/USD', basePrice: 2685.4, halfSpread: 0.15 },
];

const TIMEFRAME_LADDER: Timeframe[] = ['1D', '4h', '1h', '30m', '15m', '5m'];
const BASE_TIME_SEC = 1765728000; // aligned epoch timestamp

function buildHistorySeries(basePrice: number, timeframe: Timeframe, count = 40): Candle[] {
  const tfSec = getTimeframeDurationSeconds(timeframe);
  const alignedNow = Math.floor(BASE_TIME_SEC / tfSec) * tfSec;
  const bars: Candle[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const t = alignedNow - i * tfSec;
    const wave = Math.sin(i * 0.25) * basePrice * 0.0005;
    const open = basePrice + wave;
    const close = basePrice + wave * 0.8;
    const high = Math.max(open, close) + basePrice * 0.0002;
    const low = Math.min(open, close) - basePrice * 0.0002;
    bars.push({ time: t, open, high, low, close, volume: 100 + i });
  }
  return bars;
}

describe('ChartContextController — rapid multi-symbol & timeframe switching (no candle spike)', () => {
  it('handles 5 symbols x 20 rapid switches (1D->4h->1h->30m->15m->5m) with zero spikes, <=1 subscription, single setData, and matching legend/axis/sidebar prices', async () => {
    const raf = createManualRaf();
    const store = new ChartLiveSeriesStore({ scheduler: raf.scheduler });

    const consoleErrors: unknown[][] = [];
    const consoleWarns: unknown[][] = [];
    const origError = console.error;
    const origWarn = console.warn;
    console.error = (...args: unknown[]) => consoleErrors.push(args);
    console.warn = (...args: unknown[]) => consoleWarns.push(args);

    try {
      const listenersBySymbol = new Map<string, Set<(tick: RawLiveFeedTick) => void>>();
      const subEvents: Array<{ type: string; details?: Record<string, unknown> }> = [];
      let totalActiveListeners = 0;
      let peakActiveListeners = 0;

      const emitTick = (tick: RawLiveFeedTick) => {
        const set = listenersBySymbol.get(tick.symbol);
        if (!set) return;
        for (const cb of Array.from(set)) {
          cb(tick);
        }
      };

      const pendingFetches: Array<{
        symbol: string;
        timeframe: Timeframe;
        requestId: number;
        aborted: boolean;
        resolve: (res: CandlesResponseWithMeta) => void;
        reject: (err: unknown) => void;
      }> = [];

      const frames: LiveSeriesFrameSnapshot[] = [];
      store.subscribeFrame((snap) => {
        frames.push(snap);
        // Single source of truth invariant on every frame that has a candle:
        // Chart last close === Legend close === Y-Axis price === Sell/Buy midpoint === Sidebar price
        if (snap.latestCandle) {
          assert.equal(snap.currentPrice, snap.latestCandle.close);
          if (snap.bid !== null && snap.ask !== null) {
            const midpoint = (snap.bid + snap.ask) / 2;
            assert.ok(
              Math.abs(midpoint - snap.latestCandle.close) < 1e-6,
              `Sell/Buy midpoint (${midpoint}) must equal last candle close (${snap.latestCandle.close})`
            );
          }
        }
      });

      const controller = new ChartContextController({
        store,
        logger: {
          debug: (msg, details) => subEvents.push({ type: msg, details }),
        },
        fetchHistory: (ctx, signal) =>
          new Promise<CandlesResponseWithMeta>((resolve, reject) => {
            const entry = {
              symbol: ctx.symbol,
              timeframe: ctx.timeframe,
              requestId: ctx.requestId,
              aborted: false,
              resolve,
              reject,
            };
            signal.addEventListener('abort', () => {
              entry.aborted = true;
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
            pendingFetches.push(entry);
          }),
        subscribeTicks: (symbol, listener) => {
          let set = listenersBySymbol.get(symbol);
          if (!set) {
            set = new Set();
            listenersBySymbol.set(symbol, set);
          }
          set.add(listener);
          totalActiveListeners += 1;
          peakActiveListeners = Math.max(peakActiveListeners, totalActiveListeners);
          return () => {
            const cur = listenersBySymbol.get(symbol);
            if (cur && cur.delete(listener)) {
              totalActiveListeners -= 1;
              if (cur.size === 0) listenersBySymbol.delete(symbol);
            }
          };
        },
        resolveInitialSeries: (ctx, res) => {
          const meta = SYMBOLS.find((s) => s.symbol === ctx.symbol)!;
          return {
            candles: res.candles,
            quoteHint: {
              bid: meta.basePrice - meta.halfSpread,
              ask: meta.basePrice + meta.halfSpread,
            },
          };
        },
      });

      // Run 20 rapid switching cycles across all 5 symbols & all 6 timeframes (120 switches)
      for (let cycle = 0; cycle < 20; cycle++) {
        const symCfg = SYMBOLS[cycle % SYMBOLS.length];
        const otherSym = SYMBOLS[(cycle + 1) % SYMBOLS.length];

        // Fire rapid switches through 1D -> 4h -> 1h -> 30m -> 15m -> 5m without waiting between the first 5
        const switchPromises: Array<Promise<unknown>> = [];
        for (let t = 0; t < TIMEFRAME_LADDER.length; t++) {
          const tf = TIMEFRAME_LADDER[t];
          switchPromises.push(controller.switchContext(symCfg.symbol, tf));

          // Immediately after starting switch: state MUST be 'loading', series empty, 0 active live subscriptions
          assert.equal(store.getState(), 'loading');
          assert.equal(store.getCandles().length, 0);
          assert.equal(controller.getActiveSubscriptionCount(), 0);
          assert.equal(totalActiveListeners, 0);

          // Inject an extreme spike tick while loading — MUST be ignored!
          emitTick({
            symbol: symCfg.symbol,
            price: symCfg.basePrice * 1.5,
            time: BASE_TIME_SEC + 10,
            tickType: 'TRADE',
          });
          assert.equal(store.getCandles().length, 0);
        }

        // Resolve the LATEST fetch (5m) and also try resolving an earlier stale fetch out of order
        const latestPending = pendingFetches[pendingFetches.length - 1];
        const stalePending = pendingFetches[pendingFetches.length - 3];
        assert.ok(latestPending && !latestPending.aborted);
        assert.ok(stalePending && stalePending.aborted);

        const expectedHistory = buildHistorySeries(symCfg.basePrice, latestPending.timeframe, 40);
        const expectedLastBar = expectedHistory[expectedHistory.length - 1];

        latestPending.resolve({
          candles: expectedHistory,
          cacheHeader: 'HIT',
          backfillStatus: 'NONE',
          stale: false,
        });

        await Promise.all(switchPromises);

        // Verify strictly ONE setData() call for the winning context, state === 'live', exactly 1 subscription
        assert.equal(store.getState(), 'live');
        assert.equal(store.getStats().setDataCallsForCurrentContext, 1);
        assert.equal(controller.getActiveSubscriptionCount(), 1);
        assert.equal(totalActiveListeners, 1);
        assert.equal(controller.getMaxConcurrentSubscriptionsObserved(), 1);
        assert.equal(peakActiveListeners, 1);

        // Inject a stale-context tick directly into store.applyTick (wrong requestId / wrong symbol / wrong tf) -> dropped!
        const activeCtx = store.getContext()!;
        assert.equal(
          store.applyTick({
            symbol: symCfg.symbol,
            timeframe: activeCtx.timeframe,
            requestId: activeCtx.requestId - 1,
            price: symCfg.basePrice * 2.0,
            time: BASE_TIME_SEC + 15,
            tickType: 'TRADE',
          }),
          false
        );
        assert.equal(
          store.applyTick({
            symbol: otherSym.symbol,
            timeframe: activeCtx.timeframe,
            requestId: activeCtx.requestId,
            price: otherSym.basePrice,
            time: BASE_TIME_SEC + 15,
            tickType: 'TRADE',
          }),
          false
        );

        // Inject realistic live ticks for the active context inside the forming 5m bucket
        const tick1Price = expectedLastBar.close + symCfg.basePrice * 0.0001;
        const tick2Price = expectedLastBar.close - symCfg.basePrice * 0.00008;
        emitTick({
          symbol: symCfg.symbol,
          price: tick1Price,
          bid: tick1Price - symCfg.halfSpread,
          ask: tick1Price + symCfg.halfSpread,
          time: expectedLastBar.time + 15,
          tickType: 'TRADE',
        });
        emitTick({
          symbol: symCfg.symbol,
          price: tick2Price,
          bid: tick2Price - symCfg.halfSpread,
          ask: tick2Price + symCfg.halfSpread,
          time: expectedLastBar.time + 30,
          tickType: 'TRADE',
        });

        // Coalesced into ONE rAF frame
        assert.equal(raf.pendingCount(), 1);
        raf.flushFrame();

        // Verify ZERO spike: open unchanged, high/low strictly bounded, close == tick2Price
        const liveLast = store.getLatestCandle()!;
        assert.equal(liveLast.open, expectedLastBar.open);
        assert.equal(liveLast.close, tick2Price);
        assert.equal(liveLast.high, Math.max(expectedLastBar.high, tick1Price, tick2Price));
        assert.equal(liveLast.low, Math.min(expectedLastBar.low, tick1Price, tick2Price));

        // Verify single source of truth: legend, axis, Sell/Buy midpoint, and sidebar all match tick2Price
        const quote = store.getQuoteSnapshot();
        assert.equal(quote.price, tick2Price);
        assert.ok(quote.bid !== null && quote.ask !== null);
        assert.ok(Math.abs((quote.bid + quote.ask) / 2 - tick2Price) < 1e-6);

        // Verify rollover creates new candle with open = previous close
        const tfSec = getTimeframeDurationSeconds(activeCtx.timeframe);
        const rolloverPrice = tick2Price + symCfg.basePrice * 0.00012;
        emitTick({
          symbol: symCfg.symbol,
          price: rolloverPrice,
          bid: rolloverPrice - symCfg.halfSpread,
          ask: rolloverPrice + symCfg.halfSpread,
          time: expectedLastBar.time + tfSec + 5,
          tickType: 'TRADE',
        });
        raf.flushFrame();
        const rolledBar = store.getLatestCandle()!;
        assert.equal(rolledBar.open, tick2Price);
        assert.equal(rolledBar.close, rolloverPrice);
        assert.equal(rolledBar.high, Math.max(tick2Price, rolloverPrice));
        assert.equal(rolledBar.low, Math.min(tick2Price, rolloverPrice));
      }

      controller.dispose();
      store.dispose();

      // Verify clean teardown: 0 remaining subscriptions, paired subscribe/unsubscribe logs, 0 errors/warnings
      assert.equal(controller.getActiveSubscriptionCount(), 0);
      assert.equal(totalActiveListeners, 0);
      const subCount = subEvents.filter((e) => e.type === '[ChartLiveFeed] subscribe').length;
      const unsubCount = subEvents.filter((e) => e.type === '[ChartLiveFeed] unsubscribe').length;
      assert.equal(subCount, 20);
      assert.equal(unsubCount, 20);
      assert.equal(consoleErrors.length, 0);
      assert.equal(consoleWarns.length, 0);
    } finally {
      console.error = origError;
      console.warn = origWarn;
    }
  });
});
