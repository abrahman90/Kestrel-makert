import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Candle } from '../../types/market';
import {
  CHART_RANGE_PRESETS,
  checkHistoryCoverage,
  computeRangeFromEpoch,
  estimateCandleLimitForRange,
  getTimeframeSeconds,
} from '../chartRanges';

function makeCandle(time: number, price = 100): Candle {
  return { time, open: price, high: price + 1, low: price - 1, close: price, volume: 10 };
}

describe('chartRanges', () => {
  const fixedNowMs = Date.UTC(2026, 5, 15, 12, 0, 0); // 2026-06-15T12:00:00Z
  const fixedNowSec = Math.floor(fixedNowMs / 1000);

  it('computes exact UTC epoch start for every range preset', () => {
    assert.equal(CHART_RANGE_PRESETS.length, 9);
    assert.equal(computeRangeFromEpoch('1D', fixedNowMs), fixedNowSec - 86_400);
    assert.equal(computeRangeFromEpoch('5D', fixedNowMs), fixedNowSec - 5 * 86_400);
    assert.equal(
      computeRangeFromEpoch('1M', fixedNowMs),
      Math.floor(Date.UTC(2026, 4, 15, 12, 0, 0) / 1000)
    );
    assert.equal(
      computeRangeFromEpoch('3M', fixedNowMs),
      Math.floor(Date.UTC(2026, 2, 15, 12, 0, 0) / 1000)
    );
    assert.equal(
      computeRangeFromEpoch('6M', fixedNowMs),
      Math.floor(Date.UTC(2025, 11, 15, 12, 0, 0) / 1000)
    );
    assert.equal(
      computeRangeFromEpoch('YTD', fixedNowMs),
      Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000)
    );
    assert.equal(
      computeRangeFromEpoch('1Y', fixedNowMs),
      Math.floor(Date.UTC(2025, 5, 15, 12, 0, 0) / 1000)
    );
    assert.equal(
      computeRangeFromEpoch('5Y', fixedNowMs),
      Math.floor(Date.UTC(2021, 5, 15, 12, 0, 0) / 1000)
    );
    assert.equal(computeRangeFromEpoch('All', fixedNowMs), null);
  });

  it('bounds estimated candle fetch limits within [120, 5000]', () => {
    assert.equal(estimateCandleLimitForRange('All', '1h', fixedNowMs), 5000);
    assert.equal(estimateCandleLimitForRange('5Y', '1m', fixedNowMs), 5000);
    const limit1D1h = estimateCandleLimitForRange('1D', '1h', fixedNowMs);
    assert.equal(limit1D1h, 120); // floor clamp of 120
    const limit1M1h = estimateCandleLimitForRange('1M', '1h', fixedNowMs);
    assert.ok(limit1M1h > 700 && limit1M1h < 900);
    assert.equal(getTimeframeSeconds('4h'), 14_400);
  });

  it('detects when stored history is shorter than the requested range', () => {
    const req1Y = computeRangeFromEpoch('1Y', fixedNowMs)!;
    // History starts only 2 months before now -> short
    const shortStart = Math.floor(Date.UTC(2026, 3, 15, 0, 0, 0) / 1000);
    const shortResult = checkHistoryCoverage('1Y', req1Y, [makeCandle(shortStart)], '1D');
    assert.equal(shortResult.isShort, true);
    assert.equal(shortResult.earliestTime, shortStart);

    // History starts 1 day after req1Y (within weekend/holiday tolerance) -> NOT short
    const coveredResult = checkHistoryCoverage('1Y', req1Y, [makeCandle(req1Y + 86_400)], '1D');
    assert.equal(coveredResult.isShort, false);

    // 'All' is never considered short
    const allResult = checkHistoryCoverage('All', null, [makeCandle(shortStart)], '1D');
    assert.equal(allResult.isShort, false);
  });
});
