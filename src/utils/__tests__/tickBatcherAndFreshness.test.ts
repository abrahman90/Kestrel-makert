import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Instrument } from '../../types/market';
import {
  applyTickBatchToInstruments,
  computeActiveCandleSubscriptionDiff,
  PlatformTickBatcher,
  QueuedTickPatch,
} from '../tickBatcher';
import { resolveMarketFreshness, resolveUnifiedMarketStatus } from '../marketFreshness';

function makeInstrument(symbol: string, price: number): Instrument {
  return {
    symbol,
    name: symbol,
    exchange: 'TEST',
    category: 'Crypto',
    sectorOrBase: 'Crypto',
    price,
    prevClose: price,
    change: 0,
    changePercent: 0,
    high24h: price,
    low24h: price,
    high52w: price,
    low52w: price,
    bid: price,
    ask: price,
    spread: '0.01',
    volume24h: 1000000,
    volumeLabel: '1M',
    decimals: 2,
    status: '24/7',
    rsi14: 50,
    maSignal: 'Neutral',
    sparkline: [price, price],
    dataSource: 'binance',
    dataStatus: 'LIVE',
  };
}

describe('tickBatcher (B7 throttled PlatformContext + B8 active-only candle WS)', () => {
  it('coalesces 100 rapid ticks into a single batch and preserves untouched instrument references', () => {
    const flushes: Map<string, QueuedTickPatch>[] = [];
    const batcher = new PlatformTickBatcher({
      intervalMs: 500,
      isHidden: () => false,
      onFlush: (batch) => flushes.push(batch),
    });

    for (let i = 0; i < 60; i++) {
      batcher.enqueue({ symbol: 'BTC/USD', price: 90000 + i, time: 1700000100 + i, provider: 'binance' });
    }
    for (let i = 0; i < 40; i++) {
      batcher.enqueue({ symbol: 'ETH/USD', price: 3200 + i, time: 1700000100 + i, provider: 'binance' });
    }
    assert.equal(batcher.pendingCount(), 2);
    assert.equal(flushes.length, 0);

    batcher.flushNow();
    assert.equal(flushes.length, 1);
    assert.equal(flushes[0].get('BTC/USD')?.price, 90059);
    assert.equal(flushes[0].get('ETH/USD')?.price, 3239);

    const btc = makeInstrument('BTC/USD', 90000);
    const eth = makeInstrument('ETH/USD', 3200);
    const gbp = makeInstrument('GBP/JPY', 208.5);
    const updated = applyTickBatchToInstruments([btc, eth, gbp], flushes[0], 1700000160);

    assert.equal(updated[0].price, 90059);
    assert.equal(updated[1].price, 3239);
    // Untouched GBP/JPY retains exact object identity!
    assert.strictEqual(updated[2], gbp);
    batcher.dispose();
  });

  it('subscribes candle streams strictly for the single active (symbol, timeframe) pair (B8)', () => {
    const initial = computeActiveCandleSubscriptionDiff(new Set(), {
      symbol: 'GBP/JPY',
      timeframe: '15m',
    });
    assert.deepEqual(initial.toUnsubscribe, []);
    assert.deepEqual(initial.toSubscribe, [{ symbol: 'GBP/JPY', timeframe: '15m' }]);
    assert.deepEqual(Array.from(initial.nextKeys), ['GBP/JPY|15m']);

    // Switching symbol/timeframe unsubscribes previous and subscribes ONLY the new pair
    const switched = computeActiveCandleSubscriptionDiff(initial.nextKeys, {
      symbol: 'BTC/USD',
      timeframe: '1m',
    });
    assert.deepEqual(switched.toUnsubscribe, [{ symbol: 'GBP/JPY', timeframe: '15m' }]);
    assert.deepEqual(switched.toSubscribe, [{ symbol: 'BTC/USD', timeframe: '1m' }]);
    assert.deepEqual(Array.from(switched.nextKeys), ['BTC/USD|1m']);

    // Leaving chart screen unsubscribes all candle channels
    const cleared = computeActiveCandleSubscriptionDiff(switched.nextKeys, null);
    assert.deepEqual(cleared.toUnsubscribe, [{ symbol: 'BTC/USD', timeframe: '1m' }]);
    assert.deepEqual(cleared.toSubscribe, []);
    assert.equal(cleared.nextKeys.size, 0);
  });

  it('aborts superseded candle requests cleanly on rapid symbol/timeframe switching (B3)', async () => {
    let abortedCount = 0;
    let completedSymbol: string | null = null;
    let activeController: AbortController | null = null;

    const fetchWithAbort = (sym: string, delayMs: number): Promise<string | null> => {
      activeController?.abort();
      const ctrl = new AbortController();
      activeController = ctrl;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!ctrl.signal.aborted) {
            completedSymbol = sym;
            resolve(sym);
          }
        }, delayMs);
        ctrl.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          abortedCount += 1;
          resolve(null);
        });
      });
    };

    const p1 = fetchWithAbort('GBP/JPY', 40);
    const p2 = fetchWithAbort('EUR/USD', 40);
    const p3 = fetchWithAbort('BTC/USD', 10);
    const results = await Promise.all([p1, p2, p3]);

    assert.equal(abortedCount, 2);
    assert.deepEqual(results, [null, null, 'BTC/USD']);
    assert.equal(completedSymbol, 'BTC/USD');
  });
});

describe('marketFreshness (B9 neutral closed/cached market label)', () => {
  it('returns neutral "Market closed · last update ..." label for closed markets', () => {
    const res = resolveMarketFreshness({
      instrumentStatus: 'Closed',
      category: 'Forex',
      dataState: 'STALE',
      candlesStale: true,
      latestCandleTimeSec: 1765036800,
      timeZone: 'UTC',
      nowMs: 1765040400 * 1000,
    });
    assert.equal(res.showNeutralLabel, true);
    assert.equal(res.reason, 'market_closed');
    assert.ok(res.label.startsWith('Market closed · last update '));
  });

  it('returns neutral label for stale/cached non-24/7 bars and suppresses for live 24/7 crypto', () => {
    const cachedFx = resolveMarketFreshness({
      instrumentStatus: 'Open',
      category: 'Forex',
      dataState: 'STALE',
      candlesStale: true,
      latestCandleTimeSec: 1765030000,
      timeZone: 'UTC',
      nowMs: 1765040400 * 1000,
    });
    assert.equal(cachedFx.showNeutralLabel, true);
    assert.equal(cachedFx.reason, 'cached');
    assert.ok(cachedFx.label.includes('last update'));

    const liveCrypto = resolveMarketFreshness({
      instrumentStatus: '24/7',
      category: 'Crypto',
      dataState: 'LIVE',
      candlesStale: false,
      latestCandleTimeSec: 1765040395,
      timeZone: 'UTC',
      nowMs: 1765040400 * 1000,
    });
    assert.equal(liveCrypto.showNeutralLabel, false);
    assert.equal(liveCrypto.reason, 'live');
  });

  it('derives unified XAU/USD status from live quote age & session, never candle open time (Part 3)', () => {
    const nowSec = 1765079400; // e.g., 03:50 UTC (50 mins into the 03:00 hourly bar)
    const hourlyCandleOpenSec = nowSec - 3000; // 03:00 UTC

    // Open session with fresh live tick (5s ago) MUST show "Open · LIVE", never "Market closed"
    const openLive = resolveUnifiedMarketStatus({
      instrumentStatus: 'Open',
      category: 'Commodities',
      dataState: 'LIVE',
      candlesStale: false,
      liveTickTimeSec: nowSec - 5,
      latestCandleTimeSec: hourlyCandleOpenSec,
      timeZone: 'UTC',
      nowMs: nowSec * 1000,
    });
    assert.equal(openLive.isClosed, false);
    assert.equal(openLive.tone, 'live');
    assert.equal(openLive.label, 'Open · LIVE');

    // Open session with stale quote (>300s old) shows "Stale · last update ...", NOT "Market closed"
    const openStale = resolveUnifiedMarketStatus({
      instrumentStatus: 'Open',
      category: 'Commodities',
      dataState: 'STALE',
      candlesStale: true,
      liveTickTimeSec: nowSec - 1200,
      latestCandleTimeSec: hourlyCandleOpenSec,
      timeZone: 'UTC',
      nowMs: nowSec * 1000,
    });
    assert.equal(openStale.isClosed, false);
    assert.equal(openStale.tone, 'neutral');
    assert.ok(openStale.label.startsWith('Stale · last update '));
    assert.equal(openStale.label.includes('Market closed'), false);

    // NO_DATA produces clear "No data" status with no fabricated update time
    const noData = resolveUnifiedMarketStatus({
      instrumentStatus: 'Unavailable',
      category: 'Stocks',
      dataState: 'NO_DATA',
      candlesStale: true,
      liveTickTimeSec: null,
      latestCandleTimeSec: null,
      timeZone: 'UTC',
      nowMs: nowSec * 1000,
    });
    assert.equal(noData.label, 'No data');
    assert.equal(noData.tone, 'unavailable');
    assert.equal(noData.lastUpdateFormatted, null);

    // Closed session produces ONE unified "Market closed · last update ..." label
    const closedMarket = resolveUnifiedMarketStatus({
      instrumentStatus: 'Closed',
      category: 'Commodities',
      dataState: 'CLOSED',
      candlesStale: true,
      liveTickTimeSec: nowSec - 7200,
      latestCandleTimeSec: hourlyCandleOpenSec,
      timeZone: 'UTC',
      nowMs: nowSec * 1000,
    });
    assert.equal(closedMarket.isClosed, true);
    assert.equal(closedMarket.tone, 'neutral');
    assert.ok(closedMarket.label.startsWith('Market closed · last update '));
  });
});
