import type { MarketCategory } from '../types/market';

export type UnifiedStatusTone =
  | 'live'
  | 'polled'
  | 'extended'
  | 'delayed'
  | 'simulated'
  | 'neutral'
  | 'unavailable';

export interface UnifiedMarketStatus {
  label: string;
  tone: UnifiedStatusTone;
  isClosed: boolean;
  isStaleOrCached: boolean;
  lastUpdateFormatted: string | null;
  tooltip: string;
}

export interface MarketFreshnessDisplay {
  showNeutralLabel: boolean;
  label: string;
  lastUpdateFormatted: string | null;
  reason: 'market_closed' | 'cached' | 'live';
}

export function formatLastUpdateLabel(
  timestampSec: number | null | undefined,
  timeZone?: string,
  nowMs = Date.now()
): string | null {
  if (typeof timestampSec !== 'number' || !Number.isFinite(timestampSec) || timestampSec <= 0) {
    return null;
  }
  const date = new Date(timestampSec * 1000);
  if (Number.isNaN(date.getTime())) return null;

  const sameDay = new Date(nowMs).toDateString() === date.toDateString();

  try {
    if (sameDay) {
      return new Intl.DateTimeFormat('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        ...(timeZone ? { timeZone } : {}),
      }).format(date);
    }
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

function resolveLiveQuoteTimestampSec(input: {
  liveTickTimeSec?: number | null;
  lastUpdatedAtIso?: string | null;
  quoteAgeSeconds?: number | null;
  nowMs: number;
}): number | null {
  if (
    typeof input.liveTickTimeSec === 'number' &&
    Number.isFinite(input.liveTickTimeSec) &&
    input.liveTickTimeSec > 0
  ) {
    return Math.floor(input.liveTickTimeSec);
  }
  if (input.lastUpdatedAtIso) {
    const parsedMs = Date.parse(input.lastUpdatedAtIso);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.floor(parsedMs / 1000);
    }
  }
  if (
    typeof input.quoteAgeSeconds === 'number' &&
    Number.isFinite(input.quoteAgeSeconds) &&
    input.quoteAgeSeconds >= 0
  ) {
    return Math.floor(input.nowMs / 1000 - input.quoteAgeSeconds);
  }
  return null;
}

/**
 * Produces ONE consistent market status badge for the chart legend.
 *
 * Strictly derives closed/stale state from the instrument's exchange session
 * (`instrumentStatus`) and live quote/tick age (`liveTickTimeSec` / `lastUpdatedAtIso` /
 * `quoteAgeSeconds`) + provider health (`dataState`) — NEVER from a forming candle's
 * open timestamp (which would falsely mark an active 1h/4h/1D bar as "Market closed").
 */
export function resolveUnifiedMarketStatus(input: {
  instrumentStatus?: 'Open' | 'Closed' | 'Extended' | '24/7' | string;
  category?: MarketCategory | string;
  dataState?: string;
  candlesStale?: boolean;
  liveTickTimeSec?: number | null;
  lastUpdatedAtIso?: string | null;
  quoteAgeSeconds?: number | null;
  latestCandleTimeSec?: number | null;
  timeZone?: string;
  nowMs?: number;
}): UnifiedMarketStatus {
  const nowMs = input.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  const liveQuoteSec = resolveLiveQuoteTimestampSec({
    liveTickTimeSec: input.liveTickTimeSec,
    lastUpdatedAtIso: input.lastUpdatedAtIso,
    quoteAgeSeconds: input.quoteAgeSeconds,
    nowMs,
  });

  // Display timestamp prefers the latest real quote/tick; falls back to latest candle ONLY for display when closed
  const displayTimeSec = liveQuoteSec ?? input.latestCandleTimeSec ?? null;
  const lastUpdateFormatted = formatLastUpdateLabel(displayTimeSec, input.timeZone, nowMs);

  const liveQuoteAgeSec =
    liveQuoteSec !== null
      ? Math.max(0, nowSec - liveQuoteSec)
      : typeof input.quoteAgeSeconds === 'number' && Number.isFinite(input.quoteAgeSeconds)
      ? Math.max(0, input.quoteAgeSeconds)
      : null;

  const isClosed = input.instrumentStatus === 'Closed' || input.dataState === 'CLOSED';
  const isExtended = input.instrumentStatus === 'Extended';
  const is247 = input.instrumentStatus === '24/7' || input.category === 'Crypto';
  const hasFreshLiveQuote = liveQuoteAgeSec !== null && liveQuoteAgeSec <= 300;
  const quoteIsStale = liveQuoteAgeSec !== null && liveQuoteAgeSec > 300;

  if (isClosed) {
    return {
      label: lastUpdateFormatted
        ? `Market closed · last update ${lastUpdateFormatted}`
        : 'Market closed',
      tone: 'neutral',
      isClosed: true,
      isStaleOrCached: true,
      lastUpdateFormatted,
      tooltip: 'Exchange session is currently closed; showing last session bars.',
    };
  }

  if (input.dataState === 'NO_DATA') {
    return {
      label: 'No data',
      tone: 'unavailable',
      isClosed: false,
      isStaleOrCached: true,
      lastUpdateFormatted: null,
      tooltip: 'No live market data is currently available for this instrument.',
    };
  }

  if (input.dataState === 'UNAVAILABLE') {
    return {
      label: 'Unavailable',
      tone: 'unavailable',
      isClosed: false,
      isStaleOrCached: true,
      lastUpdateFormatted,
      tooltip: 'Market data provider is currently unavailable.',
    };
  }

  if (input.dataState === 'SIMULATED') {
    return {
      label: is247 ? '24/7 · SIMULATED' : 'Simulated',
      tone: 'simulated',
      isClosed: false,
      isStaleOrCached: false,
      lastUpdateFormatted,
      tooltip: 'Simulated market feed.',
    };
  }

  // Explicitly mark stopped live feeds as STALE with their last real update timestamp
  if (input.dataState === 'STALE') {
    return {
      label: lastUpdateFormatted
        ? `Stale · last update ${lastUpdateFormatted}`
        : 'Stale',
      tone: 'neutral',
      isClosed: false,
      isStaleOrCached: true,
      lastUpdateFormatted,
      tooltip: 'Live feed has paused; showing the last real price and timestamp.',
    };
  }

  // Only show cached/stale when the live quote itself is NOT fresh (never contradict fresh live quotes!)
  if (
    !hasFreshLiveQuote &&
    (quoteIsStale || Boolean(input.candlesStale))
  ) {
    return {
      label: lastUpdateFormatted
        ? `Cached · last update ${lastUpdateFormatted}`
        : 'Cached',
      tone: 'neutral',
      isClosed: false,
      isStaleOrCached: true,
      lastUpdateFormatted,
      tooltip: 'Showing cached session bars while waiting for fresh live quote updates.',
    };
  }

  if (input.dataState === 'DELAYED') {
    return {
      label: isExtended ? 'Extended · DELAYED' : 'Delayed',
      tone: 'delayed',
      isClosed: false,
      isStaleOrCached: false,
      lastUpdateFormatted,
      tooltip: 'Live quote stream is delayed or reconnecting.',
    };
  }

  if (isExtended) {
    return {
      label: input.dataState === 'LIVE' ? 'Extended · LIVE' : 'Extended',
      tone: 'extended',
      isClosed: false,
      isStaleOrCached: false,
      lastUpdateFormatted,
      tooltip: 'Extended-hours trading session.',
    };
  }

  if (is247) {
    return {
      label: input.dataState === 'POLLED' ? '24/7 · POLLED' : '24/7 · LIVE',
      tone: input.dataState === 'POLLED' ? 'polled' : 'live',
      isClosed: false,
      isStaleOrCached: false,
      lastUpdateFormatted,
      tooltip: '24/7 real-time market feed.',
    };
  }

  return {
    label: input.dataState === 'POLLED' ? 'Open · POLLED' : 'Open · LIVE',
    tone: input.dataState === 'POLLED' ? 'polled' : 'live',
    isClosed: false,
    isStaleOrCached: false,
    lastUpdateFormatted,
    tooltip: 'Market session is open with active quotes.',
  };
}

/**
 * Backward-compatible freshness summary backed strictly by {@link resolveUnifiedMarketStatus}.
 */
export function resolveMarketFreshness(input: {
  instrumentStatus?: 'Open' | 'Closed' | 'Extended' | '24/7' | string;
  category?: MarketCategory | string;
  dataState?: string;
  candlesStale?: boolean;
  liveTickTimeSec?: number | null;
  latestCandleTimeSec?: number | null;
  lastUpdatedAtIso?: string | null;
  quoteAgeSeconds?: number | null;
  timeZone?: string;
  nowMs?: number;
}): MarketFreshnessDisplay {
  const unified = resolveUnifiedMarketStatus(input);
  if (unified.isClosed) {
    return {
      showNeutralLabel: true,
      label: unified.label,
      lastUpdateFormatted: unified.lastUpdateFormatted,
      reason: 'market_closed',
    };
  }
  if (unified.tone === 'neutral') {
    return {
      showNeutralLabel: true,
      label: unified.label,
      lastUpdateFormatted: unified.lastUpdateFormatted,
      reason: 'cached',
    };
  }
  return {
    showNeutralLabel: false,
    label: unified.label,
    lastUpdateFormatted: unified.lastUpdateFormatted,
    reason: 'live',
  };
}
