import { Candle, Timeframe } from '../types/market';
import { getCurrentBucketStartSeconds } from './candleTimer';

export interface LiveCandleUpdateOptions {
  closed?: boolean;
  maxBars?: number;
}

export interface LiveTickUpdateInput {
  price: number;
  time: number;
  tickType?: 'TRADE' | 'QUOTE' | 'POLL' | string;
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function isValidLiveCandle(candle: Candle | null | undefined): candle is Candle {
  if (!candle) return false;
  return (
    isFinitePositive(candle.time) &&
    isFinitePositive(candle.open) &&
    isFinitePositive(candle.high) &&
    isFinitePositive(candle.low) &&
    isFinitePositive(candle.close) &&
    isFiniteNonNegative(candle.volume)
  );
}

/**
 * Incrementally applies an incoming real-time WebSocket candle update to the existing
 * chart candle series without reloading historical candles, duplicating timestamps,
 * breaking chronological ordering, or overwriting historical OHLC values.
 */
export function applyLiveCandleUpdate(
  prev: Candle[],
  incoming: Candle,
  options?: LiveCandleUpdateOptions
): Candle[] {
  if (!isValidLiveCandle(incoming)) {
    return prev;
  }

  const maxBars = Math.max(10, options?.maxBars ?? 5000);
  const normalizedIncoming: Candle = {
    time: Math.floor(incoming.time),
    open: incoming.open,
    high: Math.max(incoming.open, incoming.high, incoming.low, incoming.close),
    low: Math.min(incoming.open, incoming.high, incoming.low, incoming.close),
    close: incoming.close,
    volume: incoming.volume,
  };

  if (prev.length === 0) {
    return [normalizedIncoming];
  }

  const last = prev[prev.length - 1];

  // 1. Update currently forming candle in place (preserving its historical open & extremes)
  if (normalizedIncoming.time === last.time) {
    const mergedOpen = isFinitePositive(last.open) ? last.open : normalizedIncoming.open;
    const mergedHigh = Math.max(last.high, normalizedIncoming.high, mergedOpen, normalizedIncoming.close);
    const mergedLow = Math.min(last.low, normalizedIncoming.low, mergedOpen, normalizedIncoming.close);
    const mergedClose = normalizedIncoming.close;
    const mergedVolume = Math.max(last.volume, normalizedIncoming.volume);

    if (
      mergedOpen === last.open &&
      mergedHigh === last.high &&
      mergedLow === last.low &&
      mergedClose === last.close &&
      mergedVolume === last.volume
    ) {
      return prev;
    }

    const updated: Candle = {
      ...last,
      open: mergedOpen,
      high: mergedHigh,
      low: mergedLow,
      close: mergedClose,
      volume: mergedVolume,
    };
    const next = prev.slice();
    next[next.length - 1] = updated;
    return next;
  }

  // 2. Append a new candle when a genuine later interval begins
  if (normalizedIncoming.time > last.time) {
    const base = prev.length >= maxBars ? prev.slice(prev.length - (maxBars - 1)) : prev;
    return [...base, normalizedIncoming];
  }

  // 3. Finalization message for the immediately preceding bar right after rollover
  if (options?.closed && prev.length >= 2) {
    const minCheckIdx = Math.max(0, prev.length - 3);
    for (let i = prev.length - 2; i >= minCheckIdx; i--) {
      if (prev[i].time === normalizedIncoming.time) {
        const target = prev[i];
        const mergedOpen = isFinitePositive(target.open) ? target.open : normalizedIncoming.open;
        const mergedHigh = Math.max(target.high, normalizedIncoming.high, mergedOpen, normalizedIncoming.close);
        const mergedLow = Math.min(target.low, normalizedIncoming.low, mergedOpen, normalizedIncoming.close);
        const mergedClose = normalizedIncoming.close;
        const mergedVolume = Math.max(target.volume, normalizedIncoming.volume);
        if (
          mergedOpen === target.open &&
          mergedHigh === target.high &&
          mergedLow === target.low &&
          mergedClose === target.close &&
          mergedVolume === target.volume
        ) {
          return prev;
        }
        const next = prev.slice();
        next[i] = {
          ...target,
          open: mergedOpen,
          high: mergedHigh,
          low: mergedLow,
          close: mergedClose,
          volume: mergedVolume,
        };
        return next;
      }
    }
  }

  // Out-of-order older timestamp -> never overwrite or duplicate historical candles
  return prev;
}

/**
 * Applies a genuine incoming trade/poll tick to the active forming candle using the tick's
 * own event timestamp (never wall-clock timers). Quote-only (@bookTicker) updates do not
 * modify candlestick OHLC bars.
 */
export function applyLiveTickToFormingCandle(
  prev: Candle[],
  tick: LiveTickUpdateInput,
  timeframe: Timeframe,
  maxBars = 5000
): Candle[] {
  if (prev.length === 0) return prev;
  if (tick.tickType === 'QUOTE') return prev;
  if (!isFinitePositive(tick.price) || !isFinitePositive(tick.time)) {
    return prev;
  }

  const bucketStartSec = getCurrentBucketStartSeconds(timeframe, tick.time * 1000);
  const last = prev[prev.length - 1];

  // Late/stale tick belonging to a closed historical bar -> preserve historical data untouched
  if (bucketStartSec < last.time) {
    return prev;
  }

  if (bucketStartSec === last.time) {
    const nextHigh = Math.max(last.high, tick.price);
    const nextLow = Math.min(last.low, tick.price);
    const nextClose = tick.price;
    if (nextHigh === last.high && nextLow === last.low && nextClose === last.close) {
      return prev;
    }
    const next = prev.slice();
    next[next.length - 1] = {
      ...last,
      high: nextHigh,
      low: nextLow,
      close: nextClose,
    };
    return next;
  }

  // Genuine new bucket from an actual incoming market price -> open fresh candle from that price
  const opened: Candle = {
    time: bucketStartSec,
    open: tick.price,
    high: tick.price,
    low: tick.price,
    close: tick.price,
    volume: 0,
  };
  const limit = Math.max(10, maxBars);
  const base = prev.length >= limit ? prev.slice(prev.length - (limit - 1)) : prev;
  return [...base, opened];
}
