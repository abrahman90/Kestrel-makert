import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Candle } from '../../types/market';
import {
  applyLiveCandleUpdate,
  applyLiveTickToFormingCandle,
} from '../liveCandleUpdater';

describe('liveCandleUpdater (real-time candlestick updates without history loss or duplicates)', () => {
  const baseSeries: Candle[] = [
    { time: 1764849540, open: 1.301, high: 1.3025, low: 1.3005, close: 1.302, volume: 120 },
    { time: 1764849600, open: 1.303, high: 1.303, low: 1.303, close: 1.303, volume: 10 },
  ];

  it('updates forming candle OHLC incrementally without mutating historical candles or opening price', () => {
    // 1.3030 -> 1.3035 -> 1.3028 inside the same 1m bucket
    const step1 = applyLiveCandleUpdate(baseSeries, {
      time: 1764849600,
      open: 1.303,
      high: 1.3035,
      low: 1.303,
      close: 1.3035,
      volume: 25,
    });
    assert.equal(step1.length, 2);
    assert.deepEqual(step1[0], baseSeries[0]);
    assert.deepEqual(step1[1], {
      time: 1764849600,
      open: 1.303,
      high: 1.3035,
      low: 1.303,
      close: 1.3035,
      volume: 25,
    });

    const step2 = applyLiveCandleUpdate(step1, {
      time: 1764849600,
      open: 1.3034, // existing historical open stays fixed
      high: 1.3035,
      low: 1.3028,
      close: 1.3028,
      volume: 42,
    });
    assert.deepEqual(step2[1], {
      time: 1764849600,
      open: 1.303,
      high: 1.3035,
      low: 1.3028,
      close: 1.3028,
      volume: 42,
    });

    // Identical update returns exact same array reference (avoids unnecessary React re-renders)
    const noop = applyLiveCandleUpdate(step2, {
      time: 1764849600,
      open: 1.303,
      high: 1.3035,
      low: 1.3028,
      close: 1.3028,
      volume: 42,
    });
    assert.strictEqual(noop, step2);
  });

  it('appends a new candle on genuine interval rollover and applies late closed finalization without duplicates', () => {
    const rolled = applyLiveCandleUpdate(baseSeries, {
      time: 1764849660,
      open: 1.3042,
      high: 1.3042,
      low: 1.3042,
      close: 1.3042,
      volume: 5,
    });
    assert.equal(rolled.length, 3);
    assert.deepEqual(
      rolled.map((c) => c.time),
      [1764849540, 1764849600, 1764849660]
    );

    // Late finalized (closed=true) update for the preceding bar updates index 1 cleanly in place
    const finalizedPrev = applyLiveCandleUpdate(
      rolled,
      {
        time: 1764849600,
        open: 1.303,
        high: 1.3041,
        low: 1.3027,
        close: 1.3039,
        volume: 88,
      },
      { closed: true }
    );
    assert.equal(finalizedPrev.length, 3);
    assert.equal(finalizedPrev[1].close, 1.3039);
    assert.equal(finalizedPrev[1].high, 1.3041);
    assert.equal(finalizedPrev[1].low, 1.3027);
    assert.equal(finalizedPrev[2].time, 1764849660);

    // Older out-of-order non-closed bar is ignored (never overwrites history)
    const stale = applyLiveCandleUpdate(finalizedPrev, {
      time: 1764849540,
      open: 9.99,
      high: 9.99,
      low: 9.99,
      close: 9.99,
      volume: 999,
    });
    assert.strictEqual(stale, finalizedPrev);
    assert.equal(stale[0].close, 1.302);
  });

  it('updates forming candle from real trade/poll ticks across timeframes and ignores quote-only or stale ticks', () => {
    // 1. QUOTE-only (@bookTicker) tick must never mutate OHLC bars
    const afterQuote = applyLiveTickToFormingCandle(
      baseSeries,
      { price: 1.35, time: 1764849620, tickType: 'QUOTE' },
      '1m'
    );
    assert.strictEqual(afterQuote, baseSeries);

    // 2. Trade tick inside current 1m bucket updates high/close while keeping open fixed
    const afterTrade1 = applyLiveTickToFormingCandle(
      baseSeries,
      { price: 1.3035, time: 1764849620, tickType: 'TRADE' },
      '1m'
    );
    assert.equal(afterTrade1[1].open, 1.303);
    assert.equal(afterTrade1[1].high, 1.3035);
    assert.equal(afterTrade1[1].low, 1.303);
    assert.equal(afterTrade1[1].close, 1.3035);

    // 3. Lower tick updates low/close without changing open or high
    const afterTrade2 = applyLiveTickToFormingCandle(
      afterTrade1,
      { price: 1.3028, time: 1764849640, tickType: 'TRADE' },
      '1m'
    );
    assert.equal(afterTrade2[1].open, 1.303);
    assert.equal(afterTrade2[1].high, 1.3035);
    assert.equal(afterTrade2[1].low, 1.3028);
    assert.equal(afterTrade2[1].close, 1.3028);

    // 4. Stale tick belonging to an older closed bar is ignored (never fabricates a bar or corrupts history)
    const afterStale = applyLiveTickToFormingCandle(
      afterTrade2,
      { price: 1.29, time: 1764849550, tickType: 'POLL' },
      '1m'
    );
    assert.strictEqual(afterStale, afterTrade2);

    // 5. Genuine tick in next 1m interval opens a new candle from the actual incoming price
    const afterRollover = applyLiveTickToFormingCandle(
      afterTrade2,
      { price: 1.3044, time: 1764849675, tickType: 'POLL' },
      '1m'
    );
    assert.equal(afterRollover.length, 3);
    assert.deepEqual(afterRollover[2], {
      time: 1764849660,
      open: 1.3044,
      high: 1.3044,
      low: 1.3044,
      close: 1.3044,
      volume: 0,
    });
  });

  it('aligns higher timeframes (5m, 15m, 1h, 4h, 1D) accurately on tick rollover without artificial candles', () => {
    const h1Start = Math.floor(Date.UTC(2026, 11, 4, 12, 0, 0) / 1000);
    const h1Next = Math.floor(Date.UTC(2026, 11, 4, 13, 0, 0) / 1000);
    const d1Start = Math.floor(Date.UTC(2026, 11, 4, 0, 0, 0) / 1000);

    const h1Series: Candle[] = [
      { time: h1Start, open: 95000, high: 95100, low: 94900, close: 95050, volume: 40 },
    ];
    const h1SameHour = applyLiveTickToFormingCandle(
      h1Series,
      { price: 95400, time: h1Start + 1800, tickType: 'TRADE' },
      '1h'
    );
    assert.equal(h1SameHour.length, 1);
    assert.equal(h1SameHour[0].high, 95400);
    assert.equal(h1SameHour[0].close, 95400);

    const h1Rolled = applyLiveTickToFormingCandle(
      h1SameHour,
      { price: 95550, time: h1Next + 15, tickType: 'TRADE' },
      '1h'
    );
    assert.equal(h1Rolled.length, 2);
    assert.equal(h1Rolled[1].time, h1Next);
    assert.equal(h1Rolled[1].open, 95550);

    const d1Series: Candle[] = [
      { time: d1Start, open: 1.08, high: 1.085, low: 1.078, close: 1.082, volume: 100 },
    ];
    const d1Updated = applyLiveTickToFormingCandle(
      d1Series,
      { price: 1.089, time: h1Next + 15, tickType: 'POLL' },
      '1D'
    );
    assert.equal(d1Updated.length, 1);
    assert.equal(d1Updated[0].high, 1.089);
    assert.equal(d1Updated[0].close, 1.089);
  });
});
