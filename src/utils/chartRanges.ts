import { Candle, Timeframe } from '../types/market';

export type ChartRangePreset = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'All';

export const CHART_RANGE_PRESETS: ChartRangePreset[] = [
  '1D',
  '5D',
  '1M',
  '3M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'All',
];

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
  '2h': 7_200,
  '3h': 10_800,
  '4h': 14_400,
  '1D': 86_400,
  '1W': 604_800,
  '1M': 2_592_000,
  '3M': 7_776_000,
  '6M': 15_552_000,
  '12M': 31_536_000,
};

export function getTimeframeSeconds(timeframe: Timeframe): number {
  return TIMEFRAME_SECONDS[timeframe] ?? 3600;
}

/**
 * Returns the UTC epoch second corresponding to the start of the requested range preset,
 * or `null` for `'All'`.
 */
export function computeRangeFromEpoch(
  preset: ChartRangePreset,
  nowMs: number = Date.now()
): number | null {
  if (preset === 'All') return null;

  const now = new Date(nowMs);
  const nowSec = Math.floor(nowMs / 1000);
  const DAY = 86_400;

  switch (preset) {
    case '1D':
      return nowSec - DAY;
    case '5D':
      return nowSec - 5 * DAY;
    case '1M': {
      const d = new Date(nowMs);
      d.setUTCMonth(d.getUTCMonth() - 1);
      return Math.floor(d.getTime() / 1000);
    }
    case '3M': {
      const d = new Date(nowMs);
      d.setUTCMonth(d.getUTCMonth() - 3);
      return Math.floor(d.getTime() / 1000);
    }
    case '6M': {
      const d = new Date(nowMs);
      d.setUTCMonth(d.getUTCMonth() - 6);
      return Math.floor(d.getTime() / 1000);
    }
    case 'YTD': {
      const ytdStart = Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0);
      return Math.floor(ytdStart / 1000);
    }
    case '1Y': {
      const d = new Date(nowMs);
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      return Math.floor(d.getTime() / 1000);
    }
    case '5Y': {
      const d = new Date(nowMs);
      d.setUTCFullYear(d.getUTCFullYear() - 5);
      return Math.floor(d.getTime() / 1000);
    }
  }
}

export function estimateCandleLimitForRange(
  preset: ChartRangePreset,
  timeframe: Timeframe,
  nowMs: number = Date.now()
): number {
  if (preset === 'All') return 5000;
  const fromSec = computeRangeFromEpoch(preset, nowMs);
  if (fromSec === null) return 5000;
  const spanSec = Math.max(3600, Math.floor(nowMs / 1000) - fromSec);
  const tfSec = getTimeframeSeconds(timeframe);
  const needed = Math.ceil(spanSec / tfSec) + 40;
  return Math.max(120, Math.min(5000, needed));
}

/**
 * Checks whether stored candle history starts noticeably later than the requested range start.
 */
export function checkHistoryCoverage(
  preset: ChartRangePreset,
  requestedFromSec: number | null,
  candles: Candle[],
  timeframe: Timeframe
): { isShort: boolean; earliestTime: number | null } {
  if (candles.length === 0) {
    return { isShort: requestedFromSec !== null, earliestTime: null };
  }
  const earliestTime = candles[0].time;
  if (preset === 'All' || requestedFromSec === null) {
    return { isShort: false, earliestTime };
  }
  // Allow a weekend/holiday/timeframe tolerance before flagging stored history as shorter than requested
  const tfSec = getTimeframeSeconds(timeframe);
  const toleranceSec = Math.max(tfSec * 3, 3 * 86_400);
  const isShort = earliestTime > requestedFromSec + toleranceSec;
  return { isShort, earliestTime };
}
