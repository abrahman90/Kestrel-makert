import type { Candle } from '../types/market';

export const DEFAULT_VISIBLE_CANDLES = 120;
export const DEFAULT_RIGHT_OFFSET_BARS = 8;
export const DEFAULT_SCALE_MARGIN_TOP = 0.08;
export const DEFAULT_SCALE_MARGIN_BOTTOM = 0.08;

export interface VisiblePriceScaleInput {
  candles: Candle[];
  viewStart: number;
  viewEnd: number;
  fallbackPrice: number;
  decimals?: number;
  logScale?: boolean;
  priceScaleZoom?: number;
  priceScaleOffset?: number;
  marginTop?: number;
  marginBottom?: number;
}

export interface VisiblePriceScaleResult {
  minPrice: number;
  maxPrice: number;
  dataMin: number;
  dataMax: number;
  visibleStartIndex: number;
  visibleEndIndex: number;
  topMarginRatio: number;
  bottomMarginRatio: number;
}

export interface CandleGeometry {
  slotWidth: number;
  bodyWidth: number;
  bodyToSlotRatio: number;
}

/**
 * Computes TradingView-style vertical auto-scale strictly from the candles currently
 * visible on screen (no hidden series, drawings, or overlays forcing a wider range,
 * and no inflated 0.4% span floor that squashes Forex pairs into 1/3 of the height).
 *
 * With `marginTop = 0.08` and `marginBottom = 0.08`, visible candles occupy ~84% of
 * the plot height with 8% breathing room top and bottom.
 */
export function computeVisiblePriceScale(input: VisiblePriceScaleInput): VisiblePriceScaleResult {
  const {
    candles,
    viewStart,
    viewEnd,
    fallbackPrice,
    decimals = 4,
    logScale = false,
    priceScaleZoom = 1,
    priceScaleOffset = 0,
    marginTop = DEFAULT_SCALE_MARGIN_TOP,
    marginBottom = DEFAULT_SCALE_MARGIN_BOTTOM,
  } = input;

  const totalBars = candles.length;
  // Prefer strictly visible candles whose centers lie inside the viewport [viewStart, viewEnd]
  let visStart = Math.max(0, Math.ceil(viewStart - 0.5));
  let visEnd = Math.min(totalBars - 1, Math.floor(viewEnd - 0.5));

  // Fallback when zoomed very tightly (< 1 candle center in view)
  if (totalBars > 0 && visStart > visEnd) {
    visStart = Math.max(0, Math.floor(viewStart));
    visEnd = Math.min(totalBars - 1, Math.ceil(viewEnd) - 1);
  }

  let dataMin = Infinity;
  let dataMax = -Infinity;
  if (totalBars > 0 && visStart <= visEnd) {
    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      if (!c) continue;
      if (Number.isFinite(c.low) && c.low < dataMin) dataMin = c.low;
      if (Number.isFinite(c.high) && c.high > dataMax) dataMax = c.high;
    }
  }

  const safeFallback =
    Number.isFinite(fallbackPrice) && fallbackPrice > 0
      ? fallbackPrice
      : totalBars > 0 && Number.isFinite(candles[totalBars - 1].close) && candles[totalBars - 1].close > 0
      ? candles[totalBars - 1].close
      : 1;

  const tickSize = Math.pow(10, -Math.max(0, Math.min(8, Math.round(decimals))));

  if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) {
    const half = Math.max(tickSize * 10, safeFallback * 0.0005, 1e-6);
    dataMin = safeFallback - half;
    dataMax = safeFallback + half;
  }

  const rawSpan = dataMax - dataMin;
  const clampedTop = Math.max(0.02, Math.min(0.25, marginTop));
  const clampedBottom = Math.max(0.02, Math.min(0.25, marginBottom));
  const contentFraction = Math.max(0.5, 1 - clampedTop - clampedBottom);

  let autoMin: number;
  let autoMax: number;

  if (rawSpan > 0) {
    // Exact TradingView margin formula:
    // candles fill `contentFraction` (84%) of the pane height; top = 8%, bottom = 8%.
    const totalSpan = rawSpan / contentFraction;
    const padBottom = totalSpan * clampedBottom;
    const padTop = totalSpan * clampedTop;
    autoMin = dataMin - padBottom;
    autoMax = dataMax + padTop;
  } else {
    // Truly flat visible window (all O=H=L=C): use a minimal precision-scaled band
    const minBand = Math.max(tickSize * 10, Math.abs(dataMin) * 0.0004, 1e-6);
    autoMin = dataMin - minBand / 2;
    autoMax = dataMax + minBand / 2;
  }

  if (logScale && autoMin <= 0) {
    autoMin = Math.max(1e-6, dataMin * 0.995);
    autoMax = Math.max(autoMin + tickSize, autoMax);
  }

  let minPrice = autoMin;
  let maxPrice = autoMax;

  if (priceScaleZoom !== 1 || priceScaleOffset !== 0) {
    const autoSpan = autoMax - autoMin;
    const mid = (autoMin + autoMax) / 2 + priceScaleOffset * autoSpan;
    const halfSpan = (autoSpan / 2) * priceScaleZoom;
    minPrice = logScale ? Math.max(1e-6, mid - halfSpan) : mid - halfSpan;
    maxPrice = Math.max(minPrice + Math.max(tickSize * 0.1, 1e-7), mid + halfSpan);
  }

  const finalSpan = Math.max(1e-9, maxPrice - minPrice);
  const topMarginRatio = Math.max(0, (maxPrice - dataMax) / finalSpan);
  const bottomMarginRatio = Math.max(0, (dataMin - minPrice) / finalSpan);

  return {
    minPrice,
    maxPrice,
    dataMin,
    dataMax,
    visibleStartIndex: visStart,
    visibleEndIndex: visEnd,
    topMarginRatio,
    bottomMarginRatio,
  };
}

/**
 * Computes TradingView-like candle slot spacing and body width (~76% of spacing).
 */
export function computeCandleGeometry(plotWidth: number, visibleCount: number): CandleGeometry {
  const safeCount = Math.max(1, visibleCount);
  const slotWidth = Math.max(1, plotWidth / safeCount);
  const rawBody = slotWidth * 0.76;
  const bodyWidth = Math.max(2, Math.min(20, rawBody));
  return {
    slotWidth,
    bodyWidth,
    bodyToSlotRatio: bodyWidth / slotWidth,
  };
}

/**
 * Returns true if any candle in the series carries positive volume/tick-volume.
 * When false (e.g. FX historical series without provider volume), the legend hides "Vol 0".
 */
export function seriesHasVolume(candles: Candle[]): boolean {
  for (let i = candles.length - 1; i >= 0; i--) {
    const v = candles[i]?.volume;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Computes the fraction of candles in the trailing window that are completely flat (O === H === L === C).
 */
export function computeFlatCandleRatio(candles: Candle[], tailWindow = 100): number {
  if (!candles || candles.length === 0) return 0;
  const start = Math.max(0, candles.length - Math.max(1, tailWindow));
  const count = candles.length - start;
  let flat = 0;
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    if (c && c.open === c.high && c.high === c.low && c.low === c.close) {
      flat += 1;
    }
  }
  return flat / count;
}
