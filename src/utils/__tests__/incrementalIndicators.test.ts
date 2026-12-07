import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle, IndicatorConfig } from '../../types/market';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateHeikinAshi,
  calculateMACD,
  calculateRSI,
  calculateSMA,
} from '../indicators';
import { IncrementalIndicatorEngine } from '../incrementalIndicators';

const ALL_ENABLED_INDICATORS: IndicatorConfig[] = [
  { id: 'volume', label: 'Vol', shortName: 'Vol', category: 'Overlay', enabled: true, color: '#089981', params: {} },
  { id: 'ema20', label: 'EMA 20', shortName: 'EMA 20', category: 'Overlay', enabled: true, color: '#F0B90B', params: { period: 20 } },
  { id: 'ema50', label: 'EMA 50', shortName: 'EMA 50', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 50 } },
  { id: 'sma200', label: 'SMA 100', shortName: 'SMA 100', category: 'Overlay', enabled: true, color: '#AB47BC', params: { period: 100 } },
  { id: 'bb', label: 'BB', shortName: 'BB', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 20, mult: 2 } },
  { id: 'rsi', label: 'RSI', shortName: 'RSI', category: 'Oscillator', enabled: true, color: '#AB47BC', params: { period: 14 } },
  { id: 'macd', label: 'MACD', shortName: 'MACD', category: 'Oscillator', enabled: true, color: '#2962FF', params: { fast: 12, slow: 26, signal: 9 } },
];

function generateCandles(count: number): Candle[] {
  const out: Candle[] = [];
  let price = 150;
  for (let i = 0; i < count; i++) {
    const delta = Math.sin(i * 0.27) * 2.1 + Math.cos(i * 0.11) * 0.9;
    const open = price;
    const close = Math.max(10, price + delta);
    const high = Math.max(open, close) + 0.7;
    const low = Math.min(open, close) - 0.7;
    out.push({ time: 1700000000 + i * 60, open, high, low, close, volume: 100 + i });
    price = close;
  }
  return out;
}

function assertSeriesClose(
  actual: (number | null)[] | null,
  expected: (number | null)[],
  label: string
) {
  assert.ok(actual, `Expected ${label} series to be non-null`);
  assert.equal(actual.length, expected.length, `${label} length mismatch`);
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] === null) {
      assert.equal(actual[i], null, `${label}[${i}] should be null`);
    } else {
      assert.ok(actual[i] !== null, `${label}[${i}] should not be null`);
      const diff = Math.abs((actual[i] as number) - (expected[i] as number));
      assert.ok(diff < 1e-8, `${label}[${i}] mismatch: actual=${actual[i]}, expected=${expected[i]}`);
    }
  }
}

describe('incrementalIndicators (B6 last-bar & rollover incremental updates)', () => {
  it('matches full indicator calculation exactly across 25 last-bar mutations and 2 rollovers', () => {
    const engine = new IncrementalIndicatorEngine();
    const candles = generateCandles(160);

    // Initial full compute
    engine.compute(candles, 'candles', ALL_ENABLED_INDICATORS);
    assert.equal(engine.getStats().fullRecomputes, 1);
    assert.equal(engine.getStats().incrementalUpdates, 0);

    // Mutate only the final forming bar 25 times
    for (let step = 0; step < 25; step++) {
      const last = candles[candles.length - 1];
      last.close = last.open + Math.sin(step * 0.6) * 4.5;
      last.high = Math.max(last.high, last.close);
      last.low = Math.min(last.low, last.close);

      const { indicatorSeries } = engine.compute(candles, 'candles', ALL_ENABLED_INDICATORS);
      const closes = candles.map((c) => c.close);

      assertSeriesClose(indicatorSeries.ema20, calculateEMA(closes, 20), `ema20@${step}`);
      assertSeriesClose(indicatorSeries.ema50, calculateEMA(closes, 50), `ema50@${step}`);
      assertSeriesClose(indicatorSeries.sma200, calculateSMA(closes, 100), `sma200@${step}`);
      const bbFull = calculateBollingerBands(closes, 20, 2);
      assertSeriesClose(indicatorSeries.bb?.upper ?? null, bbFull.upper, `bb.upper@${step}`);
      assertSeriesClose(indicatorSeries.bb?.middle ?? null, bbFull.middle, `bb.middle@${step}`);
      assertSeriesClose(indicatorSeries.bb?.lower ?? null, bbFull.lower, `bb.lower@${step}`);
      assertSeriesClose(indicatorSeries.rsi, calculateRSI(closes, 14), `rsi@${step}`);
      const macdFull = calculateMACD(closes, 12, 26, 9);
      assertSeriesClose(indicatorSeries.macd?.macd ?? null, macdFull.macd, `macd@${step}`);
      assertSeriesClose(indicatorSeries.macd?.signal ?? null, macdFull.signal, `macd.signal@${step}`);
      assertSeriesClose(indicatorSeries.macd?.histogram ?? null, macdFull.histogram, `macd.hist@${step}`);
    }

    assert.equal(engine.getStats().fullRecomputes, 1);
    assert.equal(engine.getStats().incrementalUpdates, 25);

    // Append 2 new rolled-over bars and mutate the newest forming bar
    for (let r = 1; r <= 2; r++) {
      const prev = candles[candles.length - 1];
      candles.push({
        time: prev.time + 60,
        open: prev.close,
        high: prev.close + 1.4,
        low: prev.close - 0.8,
        close: prev.close + (r === 1 ? 1.1 : -0.6),
        volume: 55,
      });
      const { indicatorSeries } = engine.compute(candles, 'candles', ALL_ENABLED_INDICATORS);
      const closes = candles.map((c) => c.close);
      assertSeriesClose(indicatorSeries.ema20, calculateEMA(closes, 20), `rollover-ema20@${r}`);
      assertSeriesClose(indicatorSeries.rsi, calculateRSI(closes, 14), `rollover-rsi@${r}`);
      assertSeriesClose(indicatorSeries.macd?.signal ?? null, calculateMACD(closes, 12, 26, 9).signal, `rollover-macd@${r}`);
    }

    // Mutate the new forming bar after rollover
    candles[candles.length - 1].close += 2.25;
    const { indicatorSeries } = engine.compute(candles, 'candles', ALL_ENABLED_INDICATORS);
    const closes = candles.map((c) => c.close);
    assertSeriesClose(indicatorSeries.rsi, calculateRSI(closes, 14), 'post-rollover-rsi');
    assertSeriesClose(indicatorSeries.macd?.histogram ?? null, calculateMACD(closes, 12, 26, 9).histogram, 'post-rollover-macd');
    assert.equal(engine.getStats().fullRecomputes, 1);
    assert.equal(engine.getStats().incrementalUpdates, 28);
  });

  it('updates Heikin-Ashi display candles and indicators incrementally on last-bar ticks', () => {
    const engine = new IncrementalIndicatorEngine();
    const candles = generateCandles(80);
    engine.compute(candles, 'heikin_ashi', ALL_ENABLED_INDICATORS);

    candles[candles.length - 1].close += 3.2;
    candles[candles.length - 1].high = Math.max(candles[candles.length - 1].high, candles[candles.length - 1].close);

    const { displayCandles, indicatorSeries } = engine.compute(
      candles,
      'heikin_ashi',
      ALL_ENABLED_INDICATORS
    );
    const expectedHa = calculateHeikinAshi(candles);
    assert.equal(engine.getStats().fullRecomputes, 1);
    assert.equal(engine.getStats().incrementalUpdates, 1);

    const lastIdx = expectedHa.length - 1;
    assert.ok(Math.abs(displayCandles[lastIdx].open - expectedHa[lastIdx].open) < 1e-9);
    assert.ok(Math.abs(displayCandles[lastIdx].close - expectedHa[lastIdx].close) < 1e-9);
    assertSeriesClose(
      indicatorSeries.ema20,
      calculateEMA(expectedHa.map((c) => c.close), 20),
      'ha-ema20'
    );
  });
});
