import { AlertCondition } from '../types/market';

/**
 * Computes the default alert condition for a clicked chart price relative to the current market price:
 * - Above (or equal to) current price -> 'Crossing Up'
 * - Below current price -> 'Crossing Down'
 */
export function getDefaultAlertCondition(
  targetPrice: number,
  currentPrice: number
): AlertCondition {
  return targetPrice < currentPrice ? 'Crossing Down' : 'Crossing Up';
}

export function roundPriceToDecimals(price: number, decimals: number): number {
  const safeDecimals = Math.max(0, Math.min(8, Math.floor(decimals)));
  const factor = Math.pow(10, safeDecimals);
  return Math.round(price * factor) / factor;
}

/**
 * Converts a vertical canvas pixel coordinate into the corresponding chart price,
 * clamped to the main plot bounds, supporting both linear and logarithmic scales.
 */
export function computePriceFromCanvasY(
  y: number,
  topPad: number,
  mainPaneHeight: number,
  minPrice: number,
  maxPrice: number,
  logScale: boolean
): number {
  const clamped = Math.max(topPad, Math.min(topPad + mainPaneHeight, y));
  const ratio = (topPad + mainPaneHeight - clamped) / (mainPaneHeight || 1);
  if (logScale && minPrice > 0 && maxPrice > 0) {
    const logMin = Math.log(minPrice);
    const logMax = Math.log(maxPrice);
    return Math.exp(logMin + ratio * (logMax - logMin));
  }
  return minPrice + ratio * (maxPrice - minPrice);
}

export function computeContextMenuPosition(
  x: number,
  y: number,
  containerWidth: number,
  containerHeight: number,
  menuWidth = 268,
  menuHeight = 196
): { left: number; top: number } {
  const pad = 8;
  const maxLeft = Math.max(pad, containerWidth - menuWidth - pad);
  const maxTop = Math.max(pad, containerHeight - menuHeight - pad);
  return {
    left: Math.max(pad, Math.min(maxLeft, x)),
    top: Math.max(pad, Math.min(maxTop, y)),
  };
}
