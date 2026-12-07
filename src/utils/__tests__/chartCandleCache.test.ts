import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../../types/market';
import { ChartCandleCache } from '../chartCandleCache';

function makeCandles(count: number, startSec = 1700000000): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const base = 100 + i * 0.5;
    out.push({
      time: startSec + i * 60,
      open: base,
      high: base + 1,
      low: base - 1,
      close: base + 0.25,
      volume: 10 + i,
    });
  }
  return out;
}

describe('chartCandleCache (B3 in-memory LRU cache)', () => {
  it('stores and retrieves normalized (symbol, timeframe) entries with LRU eviction', () => {
    const cache = new ChartCandleCache({ maxEntries: 2, maxCandlesPerEntry: 500 });
    cache.set('gbp/jpy', '15m', makeCandles(50), { stale: false, dataSource: 'biquote' });
    cache.set('BTC/USD', '1m', makeCandles(80), { stale: false, dataSource: 'binance' });
    assert.equal(cache.size(), 2);

    // Touch GBP/JPY so BTC/USD becomes LRU
    const hit = cache.get('GBP/JPY', '15m');
    assert.ok(hit);
    assert.equal(hit.candles.length, 50);

    // Insert 3rd entry -> evicts BTC/USD, retains GBP/JPY and ETH/USD
    cache.set('ETH/USD', '5m', makeCandles(40));
    assert.equal(cache.size(), 2);
    assert.equal(cache.get('BTC/USD', '1m'), null);
    assert.ok(cache.get('GBP/JPY', '15m'));
    assert.ok(cache.get('ETH/USD', '5m'));
  });

  it('caps retained candles per entry and supports syncCandles and selective invalidation', () => {
    const cache = new ChartCandleCache({ maxEntries: 4, maxCandlesPerEntry: 120 });
    cache.set('NVDA', '1h', makeCandles(200));
    const entry = cache.get('NVDA', '1h');
    assert.ok(entry);
    assert.equal(entry.candles.length, 120);
    // Kept the most recent 120 bars
    assert.equal(entry.candles[0].time, 1700000000 + 80 * 60);

    cache.syncCandles('NVDA', '1h', makeCandles(150), false);
    const synced = cache.get('NVDA', '1h');
    assert.ok(synced);
    assert.equal(synced.candles.length, 120);
    assert.equal(synced.hasMoreHistory, false);

    cache.set('NVDA', '1D', makeCandles(30));
    cache.invalidate('NVDA', '1h');
    assert.equal(cache.get('NVDA', '1h'), null);
    assert.ok(cache.get('NVDA', '1D'));

    cache.invalidate('NVDA');
    assert.equal(cache.size(), 0);
  });
});
