import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle, Timeframe } from '../../types/market';
import {
  computeCandleGeometry,
  computeFlatCandleRatio,
  computeVisiblePriceScale,
  DEFAULT_RIGHT_OFFSET_BARS,
  DEFAULT_VISIBLE_CANDLES,
  seriesHasVolume,
} from '../chartPriceScale';
import { getTimeframeDurationSeconds } from '../candleTimer';
import { ChartLiveSeriesStore } from '../chartLiveSeriesStore';

const FX_PAIRS: Array<{ symbol: string; base: number; decimals: number; pip: number }> = [
  { symbol: 'EUR/USD', base: 1.07451, decimals: 5, pip: 0.0001 },
  { symbol: 'GBP/JPY', base: 194.25, decimals: 3, pip: 0.01 },
  { symbol: 'USD/ZAR', base: 18.1425, decimals: 5, pip: 0.0001 },
];

const TEST_TIMEFRAMES: Timeframe[] = ['1D', '4h', '1h', '15m', '5m'];

function generateRealisticFxSeries(
  base: number,
  pip: number,
  decimals: number,
  timeframe: Timeframe,
  count = 300
): Candle[] {
  const tfSec = getTimeframeDurationSeconds(timeframe);
  const scaleFactor = Math.sqrt(tfSec / 300); // realistic volatility scaling by TF
  const round = (n: number) => Number(n.toFixed(decimals));
  const start = Math.floor(1765728000 / tfSec) * tfSec - count * tfSec;
  const bars: Candle[] = [];
  let cursor = base;

  for (let i = 0; i < count; i++) {
    // Deliberately inject a huge historical spike 200 bars earlier (outside the default 120-bar viewport)
    const historicSpike = i < 40 ? pip * 250 : 0;
    const step = Math.sin(i * 0.41) * pip * 1.8 * scaleFactor;
    const open = round(cursor + historicSpike);
    const close = round(cursor + step + historicSpike);
    const wickUp = pip * (0.6 + (i % 4) * 0.3) * scaleFactor;
    const wickDown = pip * (0.5 + ((i + 1) % 3) * 0.3) * scaleFactor;
    const high = round(Math.max(open, close) + wickUp);
    const low = round(Math.min(open, close) - wickDown);
    bars.push({
      time: start + i * tfSec,
      open,
      high,
      low,
      close,
      volume: 0, // Forex historical bars often carry 0 exchange volume
    });
    cursor = cursor + step;
  }
  return bars;
}

describe('chartPriceScale — TradingView auto-fit, candle geometry & data quality', () => {
  it('auto-fits EUR/USD, GBP/JPY, and USD/ZAR across 1D/4h/1h/15m/5m with ~8% margins, ignoring off-screen spikes, and <2% flat candles', () => {
    const errors: unknown[][] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => errors.push(args);

    try {
      assert.ok(DEFAULT_VISIBLE_CANDLES >= 100 && DEFAULT_VISIBLE_CANDLES <= 150);
      assert.ok(DEFAULT_RIGHT_OFFSET_BARS >= 5 && DEFAULT_RIGHT_OFFSET_BARS <= 10);

      for (const pair of FX_PAIRS) {
        for (const tf of TEST_TIMEFRAMES) {
          const candles = generateRealisticFxSeries(pair.base, pair.pip, pair.decimals, tf, 300);
          assert.ok(
            computeFlatCandleRatio(candles, 120) < 0.02,
            `${pair.symbol} ${tf} must have <2% flat candles`
          );

          const viewEnd = candles.length + DEFAULT_RIGHT_OFFSET_BARS;
          const viewStart = viewEnd - DEFAULT_VISIBLE_CANDLES;
          const scale = computeVisiblePriceScale({
            candles,
            viewStart,
            viewEnd,
            fallbackPrice: pair.base,
            decimals: pair.decimals,
          });

          // Visible candles fill ~84% of the chart height (top ~8%, bottom ~8%)
          const visibleFillRatio = (scale.dataMax - scale.dataMin) / (scale.maxPrice - scale.minPrice);
          assert.ok(
            visibleFillRatio >= 0.80 && visibleFillRatio <= 0.88,
            `${pair.symbol} ${tf} visible fill ratio ${visibleFillRatio.toFixed(3)} should be ~0.84`
          );
          assert.ok(
            Math.abs(scale.topMarginRatio - 0.08) < 0.005,
            `${pair.symbol} ${tf} top margin ${scale.topMarginRatio} should be ~0.08`
          );
          assert.ok(
            Math.abs(scale.bottomMarginRatio - 0.08) < 0.005,
            `${pair.symbol} ${tf} bottom margin ${scale.bottomMarginRatio} should be ~0.08`
          );

          // Off-screen historical spike (+250 pips at bars 0..39) MUST NOT widen the visible scale
          const offScreenHigh = candles[10].high;
          assert.ok(
            scale.maxPrice < offScreenHigh,
            `${pair.symbol} ${tf} visible scale max ${scale.maxPrice} must ignore off-screen spike ${offScreenHigh}`
          );
        }
      }

      // Candle spacing & body width on standard desktop chart width (~1000px / 120 bars = 8.33px)
      const geom = computeCandleGeometry(1000, DEFAULT_VISIBLE_CANDLES);
      assert.ok(geom.slotWidth >= 6 && geom.slotWidth <= 10);
      assert.ok(geom.bodyToSlotRatio >= 0.70 && geom.bodyToSlotRatio <= 0.80);

      // Manual price-axis drag widens/shifts scale; reset restores exact 8% margins
      const eurCandles = generateRealisticFxSeries(1.07451, 0.0001, 5, '15m', 200);
      const viewEnd = eurCandles.length + DEFAULT_RIGHT_OFFSET_BARS;
      const viewStart = viewEnd - DEFAULT_VISIBLE_CANDLES;
      const manual = computeVisiblePriceScale({
        candles: eurCandles,
        viewStart,
        viewEnd,
        fallbackPrice: 1.07451,
        decimals: 5,
        priceScaleZoom: 1.8,
        priceScaleOffset: 0.1,
      });
      const reset = computeVisiblePriceScale({
        candles: eurCandles,
        viewStart,
        viewEnd,
        fallbackPrice: 1.07451,
        decimals: 5,
        priceScaleZoom: 1,
        priceScaleOffset: 0,
      });
      assert.ok(manual.maxPrice - manual.minPrice > (reset.maxPrice - reset.minPrice) * 1.5);
      assert.ok(Math.abs(reset.topMarginRatio - 0.08) < 0.005);

      assert.equal(errors.length, 0);
    } finally {
      console.error = origError;
    }
  });

  it('hides Volume when series has zero volume and counts tick volume on live BID-anchored FX ticks', () => {
    const eurCandles = generateRealisticFxSeries(1.07451, 0.0001, 5, '15m', 50);
    assert.equal(seriesHasVolume(eurCandles), false);

    const store = new ChartLiveSeriesStore();
    const ctx = store.beginSwitch('EUR/USD', '15m');
    const lastBar = eurCandles[eurCandles.length - 1];
    store.setData(eurCandles, ctx, { bid: lastBar.close, ask: lastBar.close + 0.00002 });
    store.markLive(ctx);

    // Apply two BID-priced live Forex ticks with 0 exchange volume -> tick volume increments
    const bid1 = Number((lastBar.close + 0.00008).toFixed(5));
    const ask1 = Number((bid1 + 0.00002).toFixed(5));
    store.applyTick({
      symbol: 'EUR/USD',
      timeframe: '15m',
      requestId: ctx.requestId,
      price: bid1,
      bid: bid1,
      ask: ask1,
      time: lastBar.time + 20,
      tickType: 'TRADE',
    });
    const bid2 = Number((lastBar.close - 0.00005).toFixed(5));
    const ask2 = Number((bid2 + 0.00002).toFixed(5));
    store.applyTick({
      symbol: 'EUR/USD',
      timeframe: '15m',
      requestId: ctx.requestId,
      price: bid2,
      bid: bid2,
      ask: ask2,
      time: lastBar.time + 45,
      tickType: 'TRADE',
    });

    const latest = store.getLatestCandle()!;
    assert.equal(latest.open, lastBar.open);
    assert.equal(latest.close, bid2);
    assert.equal(latest.volume, 2);
    assert.equal(seriesHasVolume(store.getCandles()), true);

    // Consistent BID pricing: Sell (bid) === candle close, Buy (ask) === close + spread
    const q = store.getQuoteSnapshot();
    assert.equal(q.price, bid2);
    assert.equal(q.bid, bid2);
    assert.ok(q.ask !== null && Math.abs(q.ask - ask2) < 1e-9);
    store.dispose();
  });
});
