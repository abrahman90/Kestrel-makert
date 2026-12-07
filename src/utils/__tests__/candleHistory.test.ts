import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Candle } from '../../types/market';
import { clampRightOffset, mergePrependedCandles } from '../candleHistory';

function bar(time: number, close = 100): Candle {
  return { time, open: close - 0.5, high: close + 1, low: close - 1, close, volume: 50 };
}

describe('candleHistory (lazy-history prepend without view jump)', () => {
  it('prepends strictly older candles, deduplicates overlap, and preserves visible bar anchor', () => {
    const existing: Candle[] = [bar(1000, 10), bar(1060, 11), bar(1120, 12), bar(1180, 13)];
    // Suppose the user's viewport is anchored at rightOffset = 1 (showing bar(1120) as rightmost visible bar)
    const oldRightOffset = 1;
    const anchoredRightmostBar = existing[existing.length - 1 - oldRightOffset];
    assert.equal(anchoredRightmostBar.time, 1120);

    // Backend returns an older page containing 3 brand-new bars (unsorted) + 1 overlapping bar (1000) + 1 duplicate (880)
    const olderPage: Candle[] = [
      bar(940, 9),
      bar(820, 7),
      bar(880, 8),
      bar(880, 8),
      bar(1000, 10),
    ];

    const { candles, prependedCount } = mergePrependedCandles(olderPage, existing);

    assert.equal(prependedCount, 3);
    assert.deepEqual(
      candles.map((c) => c.time),
      [820, 880, 940, 1000, 1060, 1120, 1180]
    );

    // Because rightOffset is measured from the right end of `candles`, prepending on the left
    // keeps `candles[candles.length - 1 - rightOffset]` pointing to the EXACT same bar (no view jump!)
    const newRightmostBar = candles[candles.length - 1 - oldRightOffset];
    assert.equal(newRightmostBar.time, anchoredRightmostBar.time);

    // And an absolute left-index viewport (startIdx) shifted by +prependedCount stays anchored to the same bar
    const oldStartIdx = 0; // bar(1000)
    assert.equal(candles[oldStartIdx + prependedCount].time, existing[oldStartIdx].time);
  });

  it('returns original array reference when there are no strictly older candles', () => {
    const existing: Candle[] = [bar(1000), bar(1060)];
    const { candles, prependedCount } = mergePrependedCandles([bar(1000), bar(1120)], existing);
    assert.equal(prependedCount, 0);
    assert.strictEqual(candles, existing);
  });

  it('clamps rightOffset to allow right whitespace while preventing panning off-data', () => {
    // 500 bars, 100 visible, 12 right whitespace bars
    const tooFarRight = clampRightOffset(-500, 500, 100, 12);
    assert.equal(tooFarRight, -70); // -max(12, floor(100 * 0.7))

    const tooFarLeft = clampRightOffset(999, 500, 100, 12);
    assert.equal(tooFarLeft, 404); // 500 - 100 + 4

    const inRange = clampRightOffset(42, 500, 100, 12);
    assert.equal(inRange, 42);
  });
});
