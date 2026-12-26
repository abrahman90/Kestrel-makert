import { Instrument, PositionDrawingData, Timeframe } from '../types/market';

export const ALL_TIMEFRAME_OPTIONS: { id: Timeframe; label: string; shortLabel: string }[] = [
  { id: '1m', label: '1 minute', shortLabel: '1m' },
  { id: '2m', label: '2 minutes', shortLabel: '2m' },
  { id: '3m', label: '3 minutes', shortLabel: '3m' },
  { id: '5m', label: '5 minutes', shortLabel: '5m' },
  { id: '10m', label: '10 minutes', shortLabel: '10m' },
  { id: '15m', label: '15 minutes', shortLabel: '15m' },
  { id: '30m', label: '30 minutes', shortLabel: '30m' },
  { id: '45m', label: '45 minutes', shortLabel: '45m' },
  { id: '1h', label: '1 hour', shortLabel: '1h' },
  { id: '2h', label: '2 hours', shortLabel: '2h' },
  { id: '3h', label: '3 hours', shortLabel: '3h' },
  { id: '4h', label: '4 hours', shortLabel: '4h' },
  { id: '1D', label: 'Daily', shortLabel: '1D' },
  { id: '1W', label: 'Weekly', shortLabel: '1W' },
  { id: '1M', label: 'Monthly', shortLabel: '1M' },
  { id: '3M', label: '3 months', shortLabel: '3M' },
  { id: '6M', label: '6 months', shortLabel: '6M' },
  { id: '12M', label: '12 months', shortLabel: '12M' },
];

export interface InstrumentTickMeta {
  pipSize: number;
  pointSize: number;
  defaultPositionSize: number;
  pipLabel: string;
}

export function getInstrumentTickMeta(instrument: Instrument): InstrumentTickMeta {
  const sym = instrument.symbol.toUpperCase();
  const tick = Math.pow(10, -instrument.decimals);

  if (instrument.category === 'Forex') {
    if (sym.includes('JPY')) {
      return {
        pipSize: 0.01,
        pointSize: 0.001,
        defaultPositionSize: 10000,
        pipLabel: 'Pips',
      };
    }
    return {
      pipSize: 0.0001,
      pointSize: 0.00001,
      defaultPositionSize: 10000,
      pipLabel: 'Pips',
    };
  }

  if (instrument.category === 'Commodities') {
    if (sym.includes('XAU')) {
      return {
        pipSize: 0.1,
        pointSize: 0.01,
        defaultPositionSize: 10,
        pipLabel: 'Pips',
      };
    }
    if (sym.includes('XAG')) {
      return {
        pipSize: 0.01,
        pointSize: 0.001,
        defaultPositionSize: 100,
        pipLabel: 'Pips',
      };
    }
    return {
      pipSize: tick,
      pointSize: tick,
      defaultPositionSize: 100,
      pipLabel: 'Ticks',
    };
  }

  if (instrument.category === 'Indices') {
    return {
      pipSize: 1,
      pointSize: tick,
      defaultPositionSize: 10,
      pipLabel: 'Pts',
    };
  }

  if (instrument.category === 'Crypto') {
    if (instrument.price >= 1000) {
      return {
        pipSize: 1,
        pointSize: tick,
        defaultPositionSize: 1,
        pipLabel: 'Pips',
      };
    }
    if (instrument.price >= 10) {
      return {
        pipSize: 0.1,
        pointSize: tick,
        defaultPositionSize: 10,
        pipLabel: 'Pips',
      };
    }
    return {
      pipSize: Math.max(tick, 0.001),
      pointSize: tick,
      defaultPositionSize: 1000,
      pipLabel: 'Pips',
    };
  }

  // Stocks
  return {
    pipSize: 0.01,
    pointSize: tick,
    defaultPositionSize: 100,
    pipLabel: 'Pips',
  };
}

export interface PositionMetrics {
  isLong: boolean;
  riskDistance: number;
  rewardDistance: number;
  rrRatio: number;
  riskPips: number;
  rewardPips: number;
  riskPoints: number;
  rewardPoints: number;
  profitPct: number;
  lossPct: number;
  riskAmount: number;
  rewardAmount: number;
  isValid: boolean;
  validationMessage: string | null;
  pipLabel: string;
}

export function validatePositionLevels(
  isLong: boolean,
  entryPrice: number,
  takeProfit: number,
  stopLoss: number
): { isValid: boolean; validationMessage: string | null } {
  if (!Number.isFinite(entryPrice) || !Number.isFinite(takeProfit) || !Number.isFinite(stopLoss)) {
    return { isValid: false, validationMessage: 'All price fields must be valid numbers.' };
  }
  if (entryPrice <= 0 || takeProfit <= 0 || stopLoss <= 0) {
    return { isValid: false, validationMessage: 'Prices must be greater than zero.' };
  }
  if (isLong) {
    if (!(stopLoss < entryPrice && entryPrice < takeProfit)) {
      return {
        isValid: false,
        validationMessage: 'Invalid Long Position: Stop Loss must be below Entry Price, and Take Profit must be above Entry Price (SL < Entry < TP).',
      };
    }
  } else {
    if (!(takeProfit < entryPrice && entryPrice < stopLoss)) {
      return {
        isValid: false,
        validationMessage: 'Invalid Short Position: Take Profit must be below Entry Price, and Stop Loss must be above Entry Price (TP < Entry < SL).',
      };
    }
  }
  return { isValid: true, validationMessage: null };
}

export function computePositionMetrics(
  isLong: boolean,
  pos: PositionDrawingData,
  instrument: Instrument
): PositionMetrics {
  const meta = getInstrumentTickMeta(instrument);
  const riskDistance = Math.abs(pos.entryPrice - pos.stopLoss);
  const rewardDistance = Math.abs(pos.takeProfit - pos.entryPrice);
  const rrRatio = riskDistance > 0 ? rewardDistance / riskDistance : 0;

  const riskPips = riskDistance / meta.pipSize;
  const rewardPips = rewardDistance / meta.pipSize;
  const riskPoints = riskDistance / meta.pointSize;
  const rewardPoints = rewardDistance / meta.pointSize;

  const baseEntry = pos.entryPrice || 1;
  const profitPct = (rewardDistance / baseEntry) * 100;
  const lossPct = (riskDistance / baseEntry) * 100;

  const size = Math.max(0, pos.positionSize || 0);
  const riskAmount = riskDistance * size;
  const rewardAmount = rewardDistance * size;

  const validation = validatePositionLevels(isLong, pos.entryPrice, pos.takeProfit, pos.stopLoss);

  return {
    isLong,
    riskDistance,
    rewardDistance,
    rrRatio,
    riskPips,
    rewardPips,
    riskPoints,
    rewardPoints,
    profitPct,
    lossPct,
    riskAmount,
    rewardAmount,
    isValid: validation.isValid,
    validationMessage: validation.validationMessage,
    pipLabel: meta.pipLabel,
  };
}

export function formatMetricNumber(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1000) return val.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (val >= 10) return val.toFixed(1);
  return val.toFixed(2);
}

export interface PositionCandleLike {
  high: number;
  low: number;
  close: number;
}

export interface PositionCandleReach {
  /** True only when a candle at or after startIndex actually touched/crossed entryPrice */
  entered: boolean;
  /** Backwards-compatible alias for `entered` */
  hasCandles: boolean;
  startIndex: number;
  /** First candle index at or after startIndex that touched entryPrice (-1 when not entered) */
  entryIndex: number;
  /** Bar index where the active reached region ends (exit bar or latest candle within box) */
  exitIndex: number;
  /** Price at exit (takeProfit if target hit, stopLoss if stop hit, otherwise latest close) */
  exitPrice: number;
  /** Furthest favorable price reached between entry and exitIndex, clamped at takeProfit */
  reachedProfitPrice: number;
  /** Bar index that achieved the furthest favorable excursion */
  reachedProfitIndex: number;
  /** True if at least one candle moved into profit past entryPrice */
  hasProfitReach: boolean;
  /** Furthest adverse price reached between entry and exitIndex, clamped at stopLoss */
  reachedLossPrice: number;
  /** Bar index that achieved the furthest adverse excursion */
  reachedLossIndex: number;
  /** True if at least one candle dipped into loss past entryPrice */
  hasLossReach: boolean;
  outcome: 'pending' | 'open' | 'target' | 'stop';
}

/**
 * Compute TradingView-style dynamic candle reach for a Long or Short Position tool:
 * - Trade activates ONLY when a candle at or after `pos.startIndex` touches (or gaps across) `entryPrice`.
 * - If no candle within `[startIndex, endIndex]` touches `entryPrice`, `entered` is `false`
 *   (no diagonal line and no darker profit/loss shading).
 * - Once entered at `entryIndex`, scans forward until Take Profit or Stop Loss is first hit,
 *   or ends at the latest candle close within the box if neither is hit.
 */
export function computePositionCandleReach(
  isLong: boolean,
  pos: Pick<PositionDrawingData, 'entryPrice' | 'takeProfit' | 'stopLoss' | 'startIndex' | 'endIndex'>,
  candles: readonly PositionCandleLike[]
): PositionCandleReach {
  const rawEndIndex = Math.round(pos.endIndex);
  const startIdx = Math.max(0, Math.round(pos.startIndex));
  const rawEnd = Math.max(startIdx, rawEndIndex);

  const notEnteredResult: PositionCandleReach = {
    entered: false,
    hasCandles: false,
    startIndex: startIdx,
    entryIndex: -1,
    exitIndex: startIdx,
    exitPrice: pos.entryPrice,
    reachedProfitPrice: pos.entryPrice,
    reachedProfitIndex: startIdx,
    hasProfitReach: false,
    reachedLossPrice: pos.entryPrice,
    reachedLossIndex: startIdx,
    hasLossReach: false,
    outcome: 'pending',
  };

  if (candles.length === 0 || startIdx >= candles.length || rawEndIndex < 0) {
    return notEnteredResult;
  }

  const scanEnd = Math.min(candles.length - 1, rawEnd);

  // 1. Find the first candle at or after startIdx that touches (or gaps across) entryPrice
  let entryIdx = -1;
  for (let i = startIdx; i <= scanEnd; i++) {
    const c = candles[i];
    if (!c) continue;
    const touched = c.low <= pos.entryPrice && c.high >= pos.entryPrice;
    const prev = i > startIdx ? candles[i - 1] : undefined;
    const gappedAcross =
      prev !== undefined &&
      ((prev.close < pos.entryPrice && c.low > pos.entryPrice) ||
        (prev.close > pos.entryPrice && c.high < pos.entryPrice));
    if (touched || gappedAcross) {
      entryIdx = i;
      break;
    }
  }

  if (entryIdx < 0) {
    return notEnteredResult;
  }

  // 2. Walk from entryIdx through scanEnd to find first TP/SL hit or latest open close
  let reachedProfitPrice = pos.entryPrice;
  let reachedProfitIndex = entryIdx;
  let reachedLossPrice = pos.entryPrice;
  let reachedLossIndex = entryIdx;
  let exitIndex = scanEnd;
  let exitPrice = candles[scanEnd].close;
  let outcome: 'open' | 'target' | 'stop' = 'open';

  for (let i = entryIdx; i <= scanEnd; i++) {
    const c = candles[i];
    if (!c) continue;

    if (isLong) {
      const clampedHigh = Math.min(pos.takeProfit, c.high);
      if (clampedHigh > reachedProfitPrice) {
        reachedProfitPrice = clampedHigh;
        reachedProfitIndex = i;
      }
      const clampedLow = Math.max(pos.stopLoss, c.low);
      if (clampedLow < reachedLossPrice) {
        reachedLossPrice = clampedLow;
        reachedLossIndex = i;
      }
      const hitTarget = c.high >= pos.takeProfit;
      const hitStop = c.low <= pos.stopLoss;
      if (hitTarget || hitStop) {
        exitIndex = i;
        if (hitStop && !hitTarget) {
          outcome = 'stop';
          exitPrice = pos.stopLoss;
        } else if (hitTarget && !hitStop) {
          outcome = 'target';
          exitPrice = pos.takeProfit;
        } else {
          // Both touched on same bar: resolve by close side relative to entry
          outcome = c.close >= pos.entryPrice ? 'target' : 'stop';
          exitPrice = outcome === 'target' ? pos.takeProfit : pos.stopLoss;
        }
        break;
      }
    } else {
      const clampedLow = Math.max(pos.takeProfit, c.low);
      if (clampedLow < reachedProfitPrice) {
        reachedProfitPrice = clampedLow;
        reachedProfitIndex = i;
      }
      const clampedHigh = Math.min(pos.stopLoss, c.high);
      if (clampedHigh > reachedLossPrice) {
        reachedLossPrice = clampedHigh;
        reachedLossIndex = i;
      }
      const hitTarget = c.low <= pos.takeProfit;
      const hitStop = c.high >= pos.stopLoss;
      if (hitTarget || hitStop) {
        exitIndex = i;
        if (hitStop && !hitTarget) {
          outcome = 'stop';
          exitPrice = pos.stopLoss;
        } else if (hitTarget && !hitStop) {
          outcome = 'target';
          exitPrice = pos.takeProfit;
        } else {
          outcome = c.close <= pos.entryPrice ? 'target' : 'stop';
          exitPrice = outcome === 'target' ? pos.takeProfit : pos.stopLoss;
        }
        break;
      }
    }
  }

  return {
    entered: true,
    hasCandles: true,
    startIndex: startIdx,
    entryIndex: entryIdx,
    exitIndex,
    exitPrice,
    reachedProfitPrice,
    reachedProfitIndex,
    hasProfitReach: isLong
      ? reachedProfitPrice > pos.entryPrice
      : reachedProfitPrice < pos.entryPrice,
    reachedLossPrice,
    reachedLossIndex,
    hasLossReach: isLong
      ? reachedLossPrice < pos.entryPrice
      : reachedLossPrice > pos.entryPrice,
    outcome,
  };
}
