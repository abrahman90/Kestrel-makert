import type { Candle, ChartDrawing, PositionDrawingData, Timeframe } from '../types/market';
import { getTimeframeDurationSeconds } from './candleTimer';

export interface TimeAnchoredPoint {
  index: number;
  price: number;
  time?: number;
}

/**
 * Maps a canonical Unix timestamp (seconds) to a fractional bar index on the
 * CURRENT timeframe's candle array.
 *
 * - Exact timestamp match -> integer candle index
 * - Between two candles -> linear interpolation between adjacent bars (so a 1H
 *   position viewed on 15m or a 15m position viewed on 1H lands at the exact
 *   sub-bar horizontal position)
 * - After the latest candle -> projects smoothly into future whitespace using
 *   the current timeframe's bar duration
 * - Before the oldest loaded candle -> projects smoothly to the left (negative
 *   index) so off-screen drawings stay anchored and clip naturally
 */
export function timeToFractionalIndex(
  timeSec: number,
  candles: readonly Candle[],
  timeframe: Timeframe
): number {
  if (!Number.isFinite(timeSec) || candles.length === 0) return 0;

  const tfSec = Math.max(1, getTimeframeDurationSeconds(timeframe));
  const lastIdx = candles.length - 1;
  const firstTime = candles[0].time;
  const lastTime = candles[lastIdx].time;

  if (timeSec <= firstTime) {
    return (timeSec - firstTime) / tfSec;
  }
  if (timeSec >= lastTime) {
    return lastIdx + (timeSec - lastTime) / tfSec;
  }

  // Binary search for the first candle with time >= timeSec
  let lo = 0;
  let hi = lastIdx;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < timeSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  if (candles[lo].time === timeSec || lo === 0) {
    return lo;
  }

  const prevTime = candles[lo - 1].time;
  const nextTime = candles[lo].time;
  const span = nextTime - prevTime;
  if (span <= 0) return lo;

  const ratio = (timeSec - prevTime) / span;
  return lo - 1 + Math.max(0, Math.min(1, ratio));
}

/**
 * Inverse of `timeToFractionalIndex`: converts a (possibly fractional or
 * future-whitespace) bar index on the current candle series into a canonical
 * Unix timestamp in seconds.
 */
export function indexToTimeSec(
  index: number,
  candles: readonly Candle[],
  timeframe: Timeframe
): number {
  const tfSec = Math.max(1, getTimeframeDurationSeconds(timeframe));
  if (candles.length === 0 || !Number.isFinite(index)) {
    return Math.floor(Date.now() / 1000);
  }

  const lastIdx = candles.length - 1;
  if (index <= 0) {
    return Math.round(candles[0].time + index * tfSec);
  }
  if (index >= lastIdx) {
    return Math.round(candles[lastIdx].time + (index - lastIdx) * tfSec);
  }

  const floorIdx = Math.floor(index);
  const ceilIdx = Math.min(lastIdx, floorIdx + 1);
  const frac = index - floorIdx;
  if (frac <= 0 || floorIdx === ceilIdx) {
    return Math.round(candles[floorIdx].time);
  }
  const t0 = candles[floorIdx].time;
  const t1 = candles[ceilIdx].time;
  return Math.round(t0 + (t1 - t0) * frac);
}

/**
 * Resolves a drawing point's horizontal coordinate as a fractional index on the
 * current timeframe's candles, ALWAYS preferring its canonical `time` timestamp
 * over any stale `index`.
 */
export function resolvePointFractionalIndex(
  pt: TimeAnchoredPoint,
  candles: readonly Candle[],
  timeframe: Timeframe
): number {
  if (
    typeof pt.time === 'number' &&
    Number.isFinite(pt.time) &&
    pt.time > 0 &&
    candles.length > 0
  ) {
    return timeToFractionalIndex(pt.time, candles, timeframe);
  }
  return pt.index;
}

/**
 * Resolves a PositionDrawingData's live `startIndex` and `endIndex` from its
 * canonical `startTime` and `endTime` Unix timestamps against the CURRENT
 * timeframe's candles. Prices (entryPrice, takeProfit, stopLoss) are never
 * mutated.
 */
export function resolvePositionForCandles(
  pos: PositionDrawingData,
  points: readonly TimeAnchoredPoint[],
  candles: readonly Candle[],
  timeframe: Timeframe
): PositionDrawingData {
  if (candles.length === 0) return pos;

  const hasValidStartTime =
    typeof pos.startTime === 'number' && Number.isFinite(pos.startTime) && pos.startTime > 0;
  const hasValidEndTime =
    typeof pos.endTime === 'number' && Number.isFinite(pos.endTime) && pos.endTime > 0;

  const p0Time =
    points[0] && typeof points[0].time === 'number' && Number.isFinite(points[0].time) && points[0].time > 0
      ? points[0].time
      : undefined;
  const p1Time =
    points[1] && typeof points[1].time === 'number' && Number.isFinite(points[1].time) && points[1].time > 0
      ? points[1].time
      : undefined;

  const startTime = hasValidStartTime
    ? (pos.startTime as number)
    : p0Time ?? indexToTimeSec(pos.startIndex, candles, timeframe);

  const rawEndTime = hasValidEndTime
    ? (pos.endTime as number)
    : p1Time ?? indexToTimeSec(pos.endIndex, candles, timeframe);

  const tfSec = Math.max(1, getTimeframeDurationSeconds(timeframe));
  const endTime = rawEndTime > startTime ? rawEndTime : startTime + tfSec * 4;

  const startIndex = timeToFractionalIndex(startTime, candles, timeframe);
  const endIndex = timeToFractionalIndex(endTime, candles, timeframe);

  return {
    ...pos,
    startTime,
    endTime,
    startIndex,
    endIndex,
  };
}

/**
 * Stamps missing canonical Unix timestamps (`time`, `startTime`, `endTime`) on
 * a drawing using the current candles without overwriting any valid timestamps
 * that are already present.
 */
export function ensureDrawingTimestamps(
  drawing: ChartDrawing,
  candles: readonly Candle[],
  timeframe: Timeframe
): ChartDrawing {
  if (candles.length === 0) return drawing;

  const nextPoints = drawing.points.map((p) => {
    if (typeof p.time === 'number' && Number.isFinite(p.time) && p.time > 0) {
      return p;
    }
    return {
      ...p,
      time: indexToTimeSec(p.index, candles, timeframe),
    };
  });

  if (!drawing.positionData) {
    return { ...drawing, points: nextPoints };
  }

  const pos = drawing.positionData;
  const startTime =
    typeof pos.startTime === 'number' && Number.isFinite(pos.startTime) && pos.startTime > 0
      ? pos.startTime
      : nextPoints[0]?.time ?? indexToTimeSec(pos.startIndex, candles, timeframe);
  const endTime =
    typeof pos.endTime === 'number' && Number.isFinite(pos.endTime) && pos.endTime > 0
      ? pos.endTime
      : nextPoints[1]?.time ?? indexToTimeSec(pos.endIndex, candles, timeframe);

  return {
    ...drawing,
    points: nextPoints,
    positionData: {
      ...pos,
      startTime,
      endTime,
    },
  };
}
