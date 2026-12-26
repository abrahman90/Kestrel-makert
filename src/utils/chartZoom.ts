import type { ChartDrawing, MagnetMode, Timeframe } from '../types/market';

export const MIN_VISIBLE_BARS = 12;
export const ZOOM_IN_FACTOR = 0.82;
export const ZOOM_OUT_FACTOR = 1.22;

/**
 * Compute the next visible bar count for a single proportional zoom step.
 * Scales smoothly from the live viewport bar count without ever jumping to
 * hardcoded values like 20 or 100.
 */
export function computeProportionalZoomVisibleBars(
  currentVisibleBars: number,
  direction: 'in' | 'out',
  maxBars: number,
  minBars: number = MIN_VISIBLE_BARS
): number {
  const safeMin = Math.max(4, Math.round(minBars));
  const safeMax = Math.max(safeMin, Math.round(maxBars));
  const cur = Number.isFinite(currentVisibleBars) && currentVisibleBars > 0
    ? currentVisibleBars
    : 85;

  if (direction === 'in') {
    if (cur <= safeMin) return safeMin;
    let next = Math.round(cur * ZOOM_IN_FACTOR);
    if (next >= Math.round(cur)) {
      next = Math.round(cur) - 1;
    }
    return Math.max(safeMin, Math.min(safeMax, next));
  }

  if (cur >= safeMax) return safeMax;
  let next = Math.round(cur * ZOOM_OUT_FACTOR);
  if (next <= Math.round(cur)) {
    next = Math.round(cur) + 1;
  }
  return Math.max(safeMin, Math.min(safeMax, next));
}

/**
 * Normalize legacy boolean magnetMode or string MagnetMode into 'off' | 'weak' | 'strong'.
 */
export function normalizeMagnetMode(mode: boolean | MagnetMode | undefined): MagnetMode {
  if (typeof mode === 'boolean') return mode ? 'weak' : 'off';
  if (mode === 'weak' || mode === 'strong') return mode;
  return 'off';
}

export interface CandleOhlcLike {
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Snap a cursor price to the nearest candle OHLC vertex according to Magnet Mode.
 * - 'off': never snaps.
 * - 'weak': snaps only when nearest OHLC level is within weakThresholdPx vertically.
 * - 'strong': always snaps to the closest OHLC level of the bar.
 */
export function snapPriceWithMagnet(
  mode: boolean | MagnetMode | undefined,
  cursorY: number,
  rawPrice: number,
  candle: CandleOhlcLike | undefined,
  priceToY: (price: number) => number,
  weakThresholdPx = 28
): { price: number; snapped: boolean } {
  const resolved = normalizeMagnetMode(mode);
  if (resolved === 'off' || !candle) {
    return { price: rawPrice, snapped: false };
  }

  const candidates = [candle.high, candle.low, candle.open, candle.close];
  let bestPrice = rawPrice;
  let bestDist = Infinity;
  for (const candPrice of candidates) {
    const dist = Math.abs(priceToY(candPrice) - cursorY);
    if (dist < bestDist) {
      bestDist = dist;
      bestPrice = candPrice;
    }
  }

  if (resolved === 'strong' || bestDist <= weakThresholdPx) {
    return { price: bestPrice, snapped: true };
  }
  return { price: rawPrice, snapped: false };
}

/**
 * Snap endpoint (x1, y1) relative to origin (x0, y0) to the nearest 45-degree
 * multiple (0°, 45°, 90°, 135°, 180°, etc.) in canvas pixel space when Shift is held.
 */
export function snapEndpointAngleWithShift(
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { x: number; y: number; angleDeg: number } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return { x: x1, y: y1, angleDeg: 0 };
  }
  const rawAngle = Math.atan2(dy, dx);
  const step = Math.PI / 4; // 45 degrees
  const snappedIdx = Math.round(rawAngle / step);
  const snappedRad = snappedIdx * step;
  const snappedDeg = ((snappedIdx * 45) % 360 + 360) % 360;

  // For exact horizontal (0°/180° -> snappedIdx % 4 === 0) or vertical (90°/270° -> |snappedIdx % 4| === 2)
  const mod4 = ((snappedIdx % 4) + 4) % 4;
  if (mod4 === 0) {
    return { x: x1, y: y0, angleDeg: snappedDeg };
  }
  if (mod4 === 2) {
    return { x: x0, y: y1, angleDeg: snappedDeg };
  }

  // Exact 45° diagonal preserving distance from origin
  return {
    x: x0 + Math.cos(snappedRad) * dist,
    y: y0 + Math.sin(snappedRad) * dist,
    angleDeg: snappedDeg,
  };
}

export type RectangleHandleKind = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface RectangleHandlePoint {
  handle: RectangleHandleKind;
  x: number;
  y: number;
  cursor: string;
  label: string;
}

/**
 * Compute all 8 interactive TradingView resize handles (4 corners + 4 edge midpoints)
 * for an axis-aligned rectangle defined by two diagonal points.
 */
export function getRectangleHandles(
  x0: number,
  y0: number,
  x1: number,
  y1: number
): RectangleHandlePoint[] {
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1);
  const maxY = Math.max(y0, y1);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  return [
    { handle: 'nw', x: minX, y: minY, cursor: 'nwse-resize', label: 'Top-Left' },
    { handle: 'n', x: midX, y: minY, cursor: 'ns-resize', label: 'Top Edge' },
    { handle: 'ne', x: maxX, y: minY, cursor: 'nesw-resize', label: 'Top-Right' },
    { handle: 'e', x: maxX, y: midY, cursor: 'ew-resize', label: 'Right Edge' },
    { handle: 'se', x: maxX, y: maxY, cursor: 'nwse-resize', label: 'Bottom-Right' },
    { handle: 's', x: midX, y: maxY, cursor: 'ns-resize', label: 'Bottom Edge' },
    { handle: 'sw', x: minX, y: maxY, cursor: 'nesw-resize', label: 'Bottom-Left' },
    { handle: 'w', x: minX, y: midY, cursor: 'ew-resize', label: 'Left Edge' },
  ];
}

/**
 * Apply a drag of one of a rectangle's 8 handles (4 corners + 4 midpoints)
 * in chart coordinate space (index = horizontal, price = vertical where higher price is "north"/top).
 */
export function applyRectangleHandleDrag(
  handle: RectangleHandleKind,
  origP0: { index: number; price: number },
  origP1: { index: number; price: number },
  dragPt: { index: number; price: number }
): [{ index: number; price: number }, { index: number; price: number }] {
  let leftIdx = Math.min(origP0.index, origP1.index);
  let rightIdx = Math.max(origP0.index, origP1.index);
  let topPrice = Math.max(origP0.price, origP1.price);
  let bottomPrice = Math.min(origP0.price, origP1.price);

  if (handle === 'nw' || handle === 'w' || handle === 'sw') {
    leftIdx = dragPt.index;
  }
  if (handle === 'ne' || handle === 'e' || handle === 'se') {
    rightIdx = dragPt.index;
  }
  if (handle === 'nw' || handle === 'n' || handle === 'ne') {
    topPrice = Math.max(0.0001, dragPt.price);
  }
  if (handle === 'sw' || handle === 's' || handle === 'se') {
    bottomPrice = Math.max(0.0001, dragPt.price);
  }

  return [
    { index: leftIdx, price: topPrice },
    { index: rightIdx, price: bottomPrice },
  ];
}

/**
 * Resolve the user-authored canvas label text for a drawing.
 * Intentionally NEVER falls back to internal Object Tree `name` (e.g. "Trendline #1").
 */
export function getDrawingLabelText(
  drawing: Pick<Partial<ChartDrawing>, 'labelText' | 'text'>
): string {
  const raw = drawing.labelText !== undefined ? drawing.labelText : drawing.text;
  return (raw ?? '').trim();
}

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '2m': 120,
  '3m': 180,
  '5m': 300,
  '10m': 600,
  '15m': 900,
  '30m': 1800,
  '45m': 2700,
  '1h': 3600,
  '2h': 7200,
  '3h': 10800,
  '4h': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
  '3M': 7776000,
  '6M': 15552000,
  '12M': 31536000,
};

/**
 * Format elapsed bar duration in TradingView style (e.g. "7h 00m", "25m", "3d 4h").
 */
export function formatMeasurementDuration(
  startTimeSec: number | undefined,
  endTimeSec: number | undefined,
  bars: number,
  timeframe: Timeframe
): string {
  const rawSec =
    typeof startTimeSec === 'number' &&
    typeof endTimeSec === 'number' &&
    Number.isFinite(startTimeSec) &&
    Number.isFinite(endTimeSec) &&
    Math.abs(endTimeSec - startTimeSec) > 0
      ? Math.abs(endTimeSec - startTimeSec)
      : Math.max(0, Math.round(bars)) * (TIMEFRAME_SECONDS[timeframe] ?? 900);

  const totalMinutes = Math.round(rawSec / 60);
  if (totalMinutes <= 0) return '0m';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;

  if (days > 0) {
    if (hours > 0) return `${days}d ${hours}h`;
    return `${days}d`;
  }
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m`;
}
