import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRectangleHandleDrag,
  computeProportionalZoomVisibleBars,
  formatMeasurementDuration,
  getDrawingLabelText,
  getRectangleHandles,
  MIN_VISIBLE_BARS,
  normalizeMagnetMode,
  snapEndpointAngleWithShift,
  snapPriceWithMagnet,
} from '../chartZoom';
import { computePositionCandleReach } from '../positionMetrics';
import { getToolCapabilities } from '../../data/drawingTemplatesCatalog';

test('proportional zoom steps smoothly in and out without jumping to 20 or 100', () => {
  // Zoom in repeatedly from 85 bars: 85 -> 70 -> 57 -> 47 -> 39 ...
  let cur = 85;
  const inSteps: number[] = [];
  for (let i = 0; i < 6; i++) {
    const next = computeProportionalZoomVisibleBars(cur, 'in', 500);
    assert.ok(next < cur, `expected zoom in to shrink from ${cur}, got ${next}`);
    assert.ok(
      cur - next <= Math.ceil(cur * 0.22),
      `zoom in jumped too far from ${cur} to ${next}`
    );
    inSteps.push(next);
    cur = next;
  }
  assert.deepEqual(inSteps, [70, 57, 47, 39, 32, 26]);
  // Never jumps straight to hardcoded 20 on first click
  assert.notEqual(inSteps[0], 20);

  // Zoom out repeatedly from 60 bars: 60 -> 73 -> 89 -> 109 ...
  cur = 60;
  const outSteps: number[] = [];
  for (let i = 0; i < 4; i++) {
    const next = computeProportionalZoomVisibleBars(cur, 'out', 500);
    assert.ok(next > cur, `expected zoom out to grow from ${cur}, got ${next}`);
    outSteps.push(next);
    cur = next;
  }
  assert.deepEqual(outSteps, [73, 89, 109, 133]);
  // Never jumps directly to hardcoded 100 on first click
  assert.notEqual(outSteps[0], 100);
});

test('proportional zoom respects MIN_VISIBLE_BARS and maxBars without stalling', () => {
  assert.equal(computeProportionalZoomVisibleBars(14, 'in', 500), MIN_VISIBLE_BARS);
  assert.equal(computeProportionalZoomVisibleBars(13, 'in', 500), MIN_VISIBLE_BARS);
  assert.equal(computeProportionalZoomVisibleBars(12, 'in', 500), MIN_VISIBLE_BARS);
  assert.equal(computeProportionalZoomVisibleBars(12, 'out', 500), 15);
  assert.equal(computeProportionalZoomVisibleBars(480, 'out', 500), 500);
  assert.equal(computeProportionalZoomVisibleBars(500, 'out', 500), 500);
});

test('magnet mode supports off, weak, strong, and boolean backward compatibility', () => {
  assert.equal(normalizeMagnetMode(false), 'off');
  assert.equal(normalizeMagnetMode(true), 'weak');
  assert.equal(normalizeMagnetMode('strong'), 'strong');

  const candle = { open: 100, high: 110, low: 90, close: 105 };
  // Simple linear priceToY: price 110 -> y=100, price 100 -> y=200, price 90 -> y=300 (10px per 1 price unit)
  const priceToY = (p: number) => 200 - (p - 100) * 10;

  // Off mode: never snaps
  const offRes = snapPriceWithMagnet('off', 105, 109.5, candle, priceToY);
  assert.equal(offRes.snapped, false);
  assert.equal(offRes.price, 109.5);

  // Weak mode: within 28px of high (y=100) snaps to 110
  const weakNear = snapPriceWithMagnet('weak', 115, 108.5, candle, priceToY, 28);
  assert.equal(weakNear.snapped, true);
  assert.equal(weakNear.price, 110);

  // Weak mode: far away (y=20, 80px away from high y=100) does NOT snap
  const weakFar = snapPriceWithMagnet('weak', 20, 118, candle, priceToY, 28);
  assert.equal(weakFar.snapped, false);
  assert.equal(weakFar.price, 118);

  // Strong mode: far away STILL snaps to nearest OHLC (high=110)
  const strongFar = snapPriceWithMagnet('strong', 20, 118, candle, priceToY, 28);
  assert.equal(strongFar.snapped, true);
  assert.equal(strongFar.price, 110);
});

test('Shift-key angle constraint snaps trendlines to 0, 45, and 90 degrees', () => {
  // Nearly horizontal -> exact 0°
  const horiz = snapEndpointAngleWithShift(100, 200, 220, 208);
  assert.equal(horiz.angleDeg, 0);
  assert.equal(horiz.y, 200);
  assert.equal(horiz.x, 220);

  // Nearly vertical down -> exact 90°
  const vert = snapEndpointAngleWithShift(100, 200, 106, 320);
  assert.equal(vert.angleDeg, 90);
  assert.equal(vert.x, 100);
  assert.equal(vert.y, 320);

  // Nearly vertical up -> exact 270°
  const vertUp = snapEndpointAngleWithShift(100, 200, 95, 80);
  assert.equal(vertUp.angleDeg, 270);
  assert.equal(vertUp.x, 100);
  assert.equal(vertUp.y, 80);

  // Nearly horizontal left -> exact 180°
  const horizLeft = snapEndpointAngleWithShift(200, 200, 80, 194);
  assert.equal(horizLeft.angleDeg, 180);
  assert.equal(horizLeft.x, 80);
  assert.equal(horizLeft.y, 200);

  // Nearly 45° diagonal -> exact 45° (|dx| === |dy|)
  const diag = snapEndpointAngleWithShift(100, 200, 200, 290);
  assert.equal(diag.angleDeg, 45);
  assert.ok(Math.abs((diag.x - 100) - (diag.y - 200)) < 1e-6);
});

test('rectangle produces 8 handles (4 corners + 4 midpoints) and resizes cleanly', () => {
  const handles = getRectangleHandles(100, 200, 300, 400);
  assert.equal(handles.length, 8);
  assert.deepEqual(
    handles.map((h) => h.handle),
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
  );

  const p0 = { index: 20, price: 150 };
  const p1 = { index: 40, price: 100 };

  // Dragging top edge midpoint ('n') changes ONLY top price, keeping left/right/bottom intact
  const [n0, n1] = applyRectangleHandleDrag('n', p0, p1, { index: 33, price: 175 });
  assert.deepEqual(n0, { index: 20, price: 175 });
  assert.deepEqual(n1, { index: 40, price: 100 });

  // Dragging right edge midpoint ('e') changes ONLY right index
  const [e0, e1] = applyRectangleHandleDrag('e', p0, p1, { index: 55, price: 120 });
  assert.deepEqual(e0, { index: 20, price: 150 });
  assert.deepEqual(e1, { index: 55, price: 100 });

  // Dragging bottom-left corner ('sw') updates left index and bottom price
  const [sw0, sw1] = applyRectangleHandleDrag('sw', p0, p1, { index: 12, price: 88 });
  assert.deepEqual(sw0, { index: 12, price: 150 });
  assert.deepEqual(sw1, { index: 40, price: 88 });
});

test('drawing labelText never falls back to auto-generated name and supports text on lines/rectangles/channels', () => {
  assert.equal(getDrawingLabelText({ text: '', labelText: '' }), '');
  assert.equal(getDrawingLabelText({ text: undefined, labelText: undefined }), '');
  assert.equal(getDrawingLabelText({ text: 'Breakout zone' }), 'Breakout zone');
  assert.equal(
    getDrawingLabelText({ text: 'Old', labelText: 'Supply Demand' }),
    'Supply Demand'
  );
  // Clearing labelText back to empty returns ''
  assert.equal(getDrawingLabelText({ text: '', labelText: '' }), '');

  assert.equal(getToolCapabilities('trendline', 'lines').hasText, true);
  assert.equal(getToolCapabilities('horizontal', 'lines').hasText, true);
  assert.equal(getToolCapabilities('ray', 'lines').hasText, true);
  assert.equal(getToolCapabilities('rectangle', 'shapes').hasText, true);
  assert.equal(getToolCapabilities('rectangle', 'shapes').hasExtend, true);
  assert.equal(getToolCapabilities('parallel_channel', 'channels').hasText, true);
});

test('computePositionCandleReach tracks furthest profit/loss candle reach and stops at TP or SL', () => {
  const candles = [
    { high: 101, low: 99, close: 100 },   // idx 0: entry
    { high: 104, low: 98.5, close: 103 }, // idx 1: dipped to 98.5, rallied to 104
    { high: 107, low: 102, close: 106 },  // idx 2: furthest favorable 107
    { high: 112, low: 105, close: 111 },  // idx 3: hits TP=110
    { high: 115, low: 90, close: 92 },    // idx 4: AFTER exit (must be ignored!)
  ];

  // Long position that hits TP at idx 3 -> clamps profit at 110 and ignores idx 4 crash
  const longHit = computePositionCandleReach(
    true,
    { entryPrice: 100, takeProfit: 110, stopLoss: 95, startIndex: 0, endIndex: 4 },
    candles
  );
  assert.equal(longHit.outcome, 'target');
  assert.equal(longHit.exitIndex, 3);
  assert.equal(longHit.exitPrice, 110);
  assert.equal(longHit.hasProfitReach, true);
  assert.equal(longHit.reachedProfitPrice, 110);
  assert.equal(longHit.hasLossReach, true);
  assert.equal(longHit.reachedLossPrice, 98.5);

  // Open Long position ending at idx 2 before TP is reached
  const longOpen = computePositionCandleReach(
    true,
    { entryPrice: 100, takeProfit: 110, stopLoss: 95, startIndex: 0, endIndex: 2 },
    candles
  );
  assert.equal(longOpen.outcome, 'open');
  assert.equal(longOpen.exitIndex, 2);
  assert.equal(longOpen.exitPrice, 106);
  assert.equal(longOpen.reachedProfitPrice, 107);
  assert.equal(longOpen.reachedLossPrice, 98.5);

  // Short position: entry 100, TP 90, SL 105 -> hits SL at idx 2 (high=107 >= 105)
  const shortStop = computePositionCandleReach(
    false,
    { entryPrice: 100, takeProfit: 90, stopLoss: 105, startIndex: 0, endIndex: 4 },
    candles
  );
  assert.equal(shortStop.entered, true);
  assert.equal(shortStop.entryIndex, 0);
  assert.equal(shortStop.outcome, 'stop');
  assert.equal(shortStop.exitIndex, 2);
  assert.equal(shortStop.exitPrice, 105);
  assert.equal(shortStop.hasProfitReach, true);
  assert.equal(shortStop.reachedProfitPrice, 98.5);
  assert.equal(shortStop.hasLossReach, true);
  assert.equal(shortStop.reachedLossPrice, 105);

  // Delayed entry touch: left edge is idx 0, but price stays above entry=96 until idx 4
  const delayedLong = computePositionCandleReach(
    true,
    { entryPrice: 96, takeProfit: 110, stopLoss: 90, startIndex: 0, endIndex: 4 },
    candles
  );
  assert.equal(delayedLong.entered, true);
  assert.equal(delayedLong.entryIndex, 4);
  assert.equal(delayedLong.outcome, 'stop'); // idx 4 low=90 hits SL=90

  // Never touched entry: entry=80 is below all candle lows -> entered=false (no diagonal, no dark shade)
  const untouchedLong = computePositionCandleReach(
    true,
    { entryPrice: 80, takeProfit: 95, stopLoss: 75, startIndex: 0, endIndex: 4 },
    candles
  );
  assert.equal(untouchedLong.entered, false);
  assert.equal(untouchedLong.entryIndex, -1);
  assert.equal(untouchedLong.outcome, 'pending');

  // Untouched short: entry=120 is above all candle highs -> entered=false
  const untouchedShort = computePositionCandleReach(
    false,
    { entryPrice: 120, takeProfit: 105, stopLoss: 125, startIndex: 0, endIndex: 4 },
    candles
  );
  assert.equal(untouchedShort.entered, false);
  assert.equal(untouchedShort.outcome, 'pending');
});

test('formatMeasurementDuration formats bars and elapsed time like TradingView', () => {
  // 28 bars on 15m -> 7h 00m
  assert.equal(formatMeasurementDuration(undefined, undefined, 28, '15m'), '7h 00m');
  // 5 bars on 5m -> 25m
  assert.equal(formatMeasurementDuration(undefined, undefined, 5, '5m'), '25m');
  // Real timestamps spanning 1 day 4 hours
  assert.equal(formatMeasurementDuration(1_700_000_000, 1_700_000_000 + 28 * 3600, 28, '1h'), '1d 4h');
});
