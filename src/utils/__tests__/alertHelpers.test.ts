import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeContextMenuPosition,
  computePriceFromCanvasY,
  getDefaultAlertCondition,
  roundPriceToDecimals,
} from '../alertHelpers';

describe('alertHelpers (context menu price calculation & alert condition defaults)', () => {
  it('computes accurate linear-scale prices from canvas Y coordinates', () => {
    // topPad = 20, mainPaneHeight = 400 -> plot spans y in [20, 420]
    // minPrice = 100, maxPrice = 200
    assert.equal(computePriceFromCanvasY(20, 20, 400, 100, 200, false), 200); // top edge
    assert.equal(computePriceFromCanvasY(420, 20, 400, 100, 200, false), 100); // bottom edge
    assert.equal(computePriceFromCanvasY(220, 20, 400, 100, 200, false), 150); // midpoint
    assert.equal(computePriceFromCanvasY(120, 20, 400, 100, 200, false), 175); // 75% up

    // Clamps out-of-bounds Y values to plot edges
    assert.equal(computePriceFromCanvasY(-50, 20, 400, 100, 200, false), 200);
    assert.equal(computePriceFromCanvasY(900, 20, 400, 100, 200, false), 100);
  });

  it('computes accurate log-scale prices from canvas Y coordinates', () => {
    // On log scale between 10 and 1000, midpoint y=220 is geometric mean = 100
    const midLog = computePriceFromCanvasY(220, 20, 400, 10, 1000, true);
    assert.ok(Math.abs(midLog - 100) < 1e-9, `Expected ~100, got ${midLog}`);

    const topLog = computePriceFromCanvasY(20, 20, 400, 10, 1000, true);
    assert.ok(Math.abs(topLog - 1000) < 1e-9);
  });

  it('rounds prices cleanly to instrument decimal precision', () => {
    assert.equal(roundPriceToDecimals(1.084567, 5), 1.08457);
    assert.equal(roundPriceToDecimals(64123.456, 2), 64123.46);
    assert.equal(roundPriceToDecimals(152.349, 0), 152);
  });

  it('selects Crossing Up when target price is at or above market price, Crossing Down when below', () => {
    assert.equal(getDefaultAlertCondition(105.25, 100.0), 'Crossing Up');
    assert.equal(getDefaultAlertCondition(100.0, 100.0), 'Crossing Up');
    assert.equal(getDefaultAlertCondition(99.95, 100.0), 'Crossing Down');
  });

  it('keeps context menu clamped inside the chart container bounds', () => {
    // Clicking near bottom-right corner of 800x500 container
    const pos = computeContextMenuPosition(780, 480, 800, 500, 268, 196);
    assert.equal(pos.left, 800 - 268 - 8);
    assert.equal(pos.top, 500 - 196 - 8);

    // Clicking near top-left edge
    const topLeft = computeContextMenuPosition(2, 1, 800, 500, 268, 196);
    assert.equal(topLeft.left, 8);
    assert.equal(topLeft.top, 8);
  });
});
