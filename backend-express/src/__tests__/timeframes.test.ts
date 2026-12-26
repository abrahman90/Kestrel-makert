import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CandleDto,
  getBucketStartSeconds,
  TIMEFRAME_SECONDS,
  Timeframe,
  VALID_TIMEFRAMES,
} from '../services/eventBus.js';
import { resampleCandles } from '../services/marketData/ohlcEngine.js';

test('VALID_TIMEFRAMES exposes all 18 supported time intervals with positive durations', () => {
  assert.deepEqual(VALID_TIMEFRAMES, [
    '1m',
    '2m',
    '3m',
    '5m',
    '10m',
    '15m',
    '30m',
    '45m',
    '1h',
    '2h',
    '3h',
    '4h',
    '1D',
    '1W',
    '1M',
    '3M',
    '6M',
    '12M',
  ]);
  for (const tf of VALID_TIMEFRAMES) {
    assert.ok(TIMEFRAME_SECONDS[tf] >= 60, `Expected TIMEFRAME_SECONDS[${tf}] >= 60`);
  }
});

test('getBucketStartSeconds aligns intraday, weekly, monthly, quarterly, 6M, and 12M buckets accurately', () => {
  // 2026-05-14T13:47:30Z (Thursday)
  const ts = Math.floor(Date.UTC(2026, 4, 14, 13, 47, 30) / 1000);

  assert.equal(getBucketStartSeconds(ts, '2m'), Math.floor(Date.UTC(2026, 4, 14, 13, 46, 0) / 1000));
  assert.equal(getBucketStartSeconds(ts, '3m'), Math.floor(Date.UTC(2026, 4, 14, 13, 45, 0) / 1000));
  assert.equal(getBucketStartSeconds(ts, '10m'), Math.floor(Date.UTC(2026, 4, 14, 13, 40, 0) / 1000));
  assert.equal(getBucketStartSeconds(ts, '45m'), Math.floor(ts / 2700) * 2700);
  assert.equal(getBucketStartSeconds(ts, '2h'), Math.floor(Date.UTC(2026, 4, 14, 12, 0, 0) / 1000));
  assert.equal(getBucketStartSeconds(ts, '3h'), Math.floor(Date.UTC(2026, 4, 14, 12, 0, 0) / 1000));
  // Monday 2026-05-11 00:00:00 UTC
  assert.equal(getBucketStartSeconds(ts, '1W'), Math.floor(Date.UTC(2026, 4, 11, 0, 0, 0) / 1000));
  // Month: May 1 2026
  assert.equal(getBucketStartSeconds(ts, '1M'), Math.floor(Date.UTC(2026, 4, 1, 0, 0, 0) / 1000));
  // Quarter (Q2): April 1 2026
  assert.equal(getBucketStartSeconds(ts, '3M'), Math.floor(Date.UTC(2026, 3, 1, 0, 0, 0) / 1000));
  // Half-year (H1): Jan 1 2026
  assert.equal(getBucketStartSeconds(ts, '6M'), Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000));
  // Year: Jan 1 2026
  assert.equal(getBucketStartSeconds(ts, '12M'), Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000));

  // Second half of year (2026-08-10) -> H2 starts July 1
  const tsAug = Math.floor(Date.UTC(2026, 7, 10, 9, 0, 0) / 1000);
  assert.equal(getBucketStartSeconds(tsAug, '6M'), Math.floor(Date.UTC(2026, 6, 1, 0, 0, 0) / 1000));
});

test('resampleCandles aggregates real 1h bars into exact 2h and 3h OHLCV bars without inventing data', () => {
  const base = Math.floor(Date.UTC(2026, 4, 14, 12, 0, 0) / 1000);
  const hourly: CandleDto[] = [
    { time: base, open: 1.1, high: 1.12, low: 1.09, close: 1.11, volume: 100, dataSource: 'biquote' },
    { time: base + 3600, open: 1.11, high: 1.15, low: 1.1, close: 1.14, volume: 250, dataSource: 'biquote' },
    { time: base + 7200, open: 1.14, high: 1.16, low: 1.08, close: 1.095, volume: 180, dataSource: 'biquote' },
    { time: base + 10800, open: 1.095, high: 1.11, low: 1.09, close: 1.105, volume: 90, dataSource: 'biquote' },
  ];

  const twoHour = resampleCandles(hourly, '2h', 5);
  assert.equal(twoHour.length, 2);
  assert.deepEqual(twoHour[0], {
    time: base,
    open: 1.1,
    high: 1.15,
    low: 1.09,
    close: 1.14,
    volume: 350,
    dataSource: 'biquote',
  });
  assert.deepEqual(twoHour[1], {
    time: base + 7200,
    open: 1.14,
    high: 1.16,
    low: 1.08,
    close: 1.105,
    volume: 270,
    dataSource: 'biquote',
  });

  const threeHour = resampleCandles(hourly, '3h', 5);
  assert.equal(threeHour.length, 2);
  assert.equal(threeHour[0].open, 1.1);
  assert.equal(threeHour[0].high, 1.16);
  assert.equal(threeHour[0].low, 1.08);
  assert.equal(threeHour[0].close, 1.095);
  assert.equal(threeHour[0].volume, 530);
  assert.equal(threeHour[1].open, 1.095);
  assert.equal(threeHour[1].close, 1.105);
});

test('resampleCandles aggregates monthly bars into exact 3M, 6M, and 12M bars', () => {
  const months: CandleDto[] = [0, 1, 2, 3, 4, 5].map((m) => ({
    time: Math.floor(Date.UTC(2026, m, 1, 0, 0, 0) / 1000),
    open: 100 + m,
    high: 110 + m * 2,
    low: 95 - m,
    close: 102 + m,
    volume: 1000,
    dataSource: 'binance',
  }));

  const qBars = resampleCandles(months, '3M' as Timeframe, 2);
  assert.equal(qBars.length, 2);
  assert.equal(qBars[0].open, 100);
  assert.equal(qBars[0].high, 114);
  assert.equal(qBars[0].low, 93);
  assert.equal(qBars[0].close, 104);
  assert.equal(qBars[0].volume, 3000);

  const halfBars = resampleCandles(months, '6M' as Timeframe, 2);
  assert.equal(halfBars.length, 1);
  assert.equal(halfBars[0].open, 100);
  assert.equal(halfBars[0].close, 107);
  assert.equal(halfBars[0].volume, 6000);

  const yearBars = resampleCandles(months, '12M' as Timeframe, 2);
  assert.equal(yearBars.length, 1);
  assert.equal(yearBars[0].volume, 6000);
});
