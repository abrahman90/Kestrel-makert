import type { Candle, EconomicEvent, Timeframe } from '../types/market';
import type { MatchedSymbolNewsItem } from './newsSymbolMatcher';
import { getTimeframeDurationSeconds } from './candleTimer';

const CURRENCY_ALIASES: Record<string, string> = {
  EUR: 'EUR',
  EU: 'EUR',
  EURO: 'EUR',
  EMU: 'EUR',
  DE: 'EUR',
  GERMANY: 'EUR',
  EUROZONE: 'EUR',
  GBP: 'GBP',
  UK: 'GBP',
  GB: 'GBP',
  BRITAIN: 'GBP',
  USD: 'USD',
  US: 'USD',
  USA: 'USD',
  JPY: 'JPY',
  JP: 'JPY',
  JAPAN: 'JPY',
  CHF: 'CHF',
  CH: 'CHF',
  CAD: 'CAD',
  CA: 'CAD',
  AUD: 'AUD',
  AU: 'AUD',
  NZD: 'NZD',
  NZ: 'NZD',
  ZAR: 'ZAR',
  ZA: 'ZAR',
  CNY: 'CNY',
  CNH: 'CNY',
  CN: 'CNY',
  MXN: 'MXN',
  TRY: 'TRY',
  SEK: 'SEK',
  NOK: 'NOK',
  SGD: 'SGD',
  HKD: 'HKD',
  XAU: 'XAU',
  GOLD: 'XAU',
  XAG: 'XAG',
  SILVER: 'XAG',
};

const IMPACT_RANK: Record<string, number> = {
  High: 3,
  Medium: 2,
  Low: 1,
};

export interface ChartTimelineEventMarker {
  id: string;
  /** 'current_price' = purple thunder icon anchored at the latest live candle; 'economic' = upcoming news event with vertical dashed line */
  kind: 'current_price' | 'economic';
  /** Horizontal pixel coordinate for the bottom icon badge */
  x: number;
  /** Exact horizontal pixel coordinate for the vertical dashed event line (matches scheduled timestamp) */
  lineX: number;
  /** Whether to draw a full-height dashed vertical line on the chart canvas */
  drawVerticalLine: boolean;
  barIndex: number;
  timestampSec: number;
  isFuture: boolean;
  hasEconomic: boolean;
  currencyCode: string | null;
  highestImpact: EconomicEvent['impact'] | null;
  items: MatchedSymbolNewsItem[];
}

export function normalizeEventCurrencyCode(raw?: string | null): string | null {
  if (!raw) return null;
  const key = raw.trim().toUpperCase();
  if (!key) return null;
  return CURRENCY_ALIASES[key] ?? null;
}

/**
 * Resolves the specific currency/country logo code for an event:
 * - Euro events -> 'EUR' (shown on EUR/USD, EUR/GBP, EUR/JPY, EUR/CAD, DAX, etc.)
 * - Pound events -> 'GBP' (shown on GBP/USD, GBP/JPY, EUR/GBP, GBP/CAD, FTSE, etc.)
 * - Dollar events -> 'USD' (shown on EUR/USD, GBP/USD, USD/ZAR, XAU/USD, BTC/USD, SPX, etc.)
 */
export function resolveEventCurrencyCode(
  item: MatchedSymbolNewsItem,
  instrumentSymbol?: string
): string | null {
  if (item.economicEvent?.currency) {
    const byCurrency = normalizeEventCurrencyCode(item.economicEvent.currency);
    if (byCurrency) return byCurrency;
  }
  if (item.economicEvent?.country) {
    const byCountry = normalizeEventCurrencyCode(item.economicEvent.country);
    if (byCountry) return byCountry;
  }
  for (const key of item.matchedKeys || []) {
    const mapped = normalizeEventCurrencyCode(key);
    if (mapped) return mapped;
  }
  if (instrumentSymbol && instrumentSymbol.includes('/')) {
    const [base] = instrumentSymbol.split('/');
    const mapped = normalizeEventCurrencyCode(base);
    if (mapped) return mapped;
  }
  return null;
}

export function formatEventDateTime(
  timestampSec: number,
  timeZone: string,
  nowMs = Date.now()
): { shortTime: string; fullDateTime: string; relative: string } {
  if (!Number.isFinite(timestampSec) || timestampSec <= 0) {
    return { shortTime: '--:--', fullDateTime: 'Scheduled', relative: '' };
  }
  const date = new Date(timestampSec * 1000);
  if (Number.isNaN(date.getTime())) {
    return { shortTime: '--:--', fullDateTime: 'Scheduled', relative: '' };
  }

  let shortTime: string;
  let fullDateTime: string;
  try {
    shortTime = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    }).format(date);
    const dayStr = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      timeZone,
    }).format(date);
    fullDateTime = `${dayStr.replace(/ (\d{2})$/, " '$1")} · ${shortTime}`;
  } catch {
    shortTime = date.toISOString().slice(11, 16);
    fullDateTime = date.toISOString().slice(5, 16).replace('T', ' ') + ' UTC';
  }

  const diffSec = Math.round(timestampSec - nowMs / 1000);
  let relative: string;
  if (Math.abs(diffSec) < 60) {
    relative = 'Now';
  } else if (diffSec > 0) {
    const mins = Math.round(diffSec / 60);
    if (mins < 60) relative = `in ${mins}m`;
    else if (mins < 1440) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      relative = m > 0 ? `in ${h}h ${m}m` : `in ${h}h`;
    } else {
      relative = `in ${Math.round(mins / 1440)}d`;
    }
  } else {
    const mins = Math.round(Math.abs(diffSec) / 60);
    if (mins < 60) relative = `${mins}m ago`;
    else if (mins < 1440) relative = `${Math.floor(mins / 60)}h ago`;
    else relative = `${Math.floor(mins / 1440)}d ago`;
  }

  return { shortTime, fullDateTime, relative };
}

/**
 * TradingView-style Chart Timeline Markers:
 * 1. Purple Thunder/Flash icon (`kind: 'current_price'`) anchored at the latest live candle
 *    showing current market price & latest news updates.
 * 2. Upcoming Economic Event icons (`kind: 'economic'`) placed at their exact future X-axis
 *    timestamps with vertical dashed lines. Once live price/time reaches or passes an event's
 *    vertical line (`timestampSec <= Math.max(lastCandle.time, nowSec)`), the event icon and
 *    its vertical line automatically disappear.
 */
export function buildChartEventMarkers(params: {
  items: MatchedSymbolNewsItem[];
  candles: Candle[];
  timeframe: Timeframe;
  instrumentSymbol: string;
  plotWidth: number;
  actualCount: number;
  viewStart: number;
  startIndex: number;
  endIndex: number;
  showEconomic: boolean;
  economicOnlyFuture: boolean;
  showNews: boolean;
  nowSec?: number;
}): ChartTimelineEventMarker[] {
  const {
    items,
    candles,
    timeframe,
    instrumentSymbol,
    plotWidth,
    actualCount,
    viewStart,
    showEconomic,
    economicOnlyFuture,
    showNews,
    nowSec = Math.floor(Date.now() / 1000),
  } = params;

  if (candles.length === 0 || plotWidth < 80) {
    return [];
  }

  const tfSec = Math.max(60, getTimeframeDurationSeconds(timeframe));
  const lastIdx = candles.length - 1;
  const firstTime = candles[0].time;
  const lastTime = candles[lastIdx].time;
  const slotW = plotWidth / Math.max(1, actualCount);
  const toX = (idx: number) => (idx - viewStart + 0.5) * slotW;

  const findClosestBarIdx = (tsSec: number): number => {
    if (tsSec >= lastTime) return lastIdx;
    if (tsSec <= firstTime) return 0;
    let lo = 0;
    let hi = lastIdx;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time < tsSec) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(candles[lo - 1].time - tsSec) < Math.abs(candles[lo].time - tsSec)) {
      return lo - 1;
    }
    return lo;
  };

  const markers: ChartTimelineEventMarker[] = [];

  // 1. Purple Thunder/Flash marker anchored at the current live candle (current price)
  const currentBarX = toX(lastIdx);
  const newsItems = (items || []).filter((item) => item.kind === 'news').slice(0, 8);
  if (showNews && currentBarX >= 14 && currentBarX <= plotWidth - 14) {
    markers.push({
      id: `current-price-flash-${instrumentSymbol}`,
      kind: 'current_price',
      x: currentBarX,
      lineX: currentBarX,
      drawVerticalLine: false,
      barIndex: lastIdx,
      timestampSec: lastTime,
      isFuture: false,
      hasEconomic: false,
      currencyCode: null,
      highestImpact: null,
      items: newsItems,
    });
  }

  // 2. Upcoming Economic Events with exact future timestamps + vertical dashed lines.
  // When price/time passes an event's vertical line (timestampSec <= currentBoundarySec),
  // it is removed so both the vertical line and the news flag icon disappear automatically.
  if (showEconomic && items && items.length > 0) {
    const currentBoundarySec = Math.max(lastTime, nowSec);
    const economicItems = items.filter((item) => {
      if (item.kind !== 'economic') return false;
      if (economicOnlyFuture) {
        return item.timestampSec > currentBoundarySec;
      }
      return item.timestampSec >= firstTime - tfSec && item.timestampSec <= lastTime + 86400 * 14;
    });

    // Sort chronologically so earliest upcoming events anchor clusters deterministically
    economicItems.sort((a, b) => a.timestampSec - b.timestampSec);

    const econClusters: ChartTimelineEventMarker[] = [];

    for (const item of economicItems) {
      const isFuture = item.timestampSec > lastTime;
      let barIdx: number;
      let exactX: number;
      if (isFuture) {
        const exactFutureIdx = lastIdx + (item.timestampSec - lastTime) / tfSec;
        barIdx = Math.round(exactFutureIdx);
        exactX = toX(exactFutureIdx);
      } else {
        barIdx = findClosestBarIdx(item.timestampSec);
        exactX = toX(barIdx);
      }

      if (exactX < 14 || exactX > plotWidth - 14) continue;

      const ccy = resolveEventCurrencyCode(item, instrumentSymbol);
      const impact = item.impact ?? item.economicEvent?.impact ?? null;

      // Cluster economic events sharing the same horizontal slot (~26px)
      const existing = econClusters.find((c) => Math.abs(c.lineX - exactX) < 26);
      if (existing) {
        existing.items.push(item);
        if (!existing.currencyCode && ccy) {
          existing.currencyCode = ccy;
        }
        if (
          impact &&
          (!existing.highestImpact ||
            (IMPACT_RANK[impact] ?? 0) > (IMPACT_RANK[existing.highestImpact] ?? 0))
        ) {
          existing.highestImpact = impact;
        }
      } else {
        // Avoid overlapping the purple current-price thunder icon if an event is right next to it
        let badgeX = exactX;
        if (
          showNews &&
          currentBarX >= 14 &&
          currentBarX <= plotWidth - 14 &&
          Math.abs(exactX - currentBarX) < 26
        ) {
          badgeX = Math.min(plotWidth - 14, currentBarX + 26);
        }

        econClusters.push({
          id: `ev-${item.id}`,
          kind: 'economic',
          x: badgeX,
          lineX: exactX,
          drawVerticalLine: true,
          barIndex: barIdx,
          timestampSec: item.timestampSec,
          isFuture,
          hasEconomic: true,
          currencyCode: ccy,
          highestImpact: impact,
          items: [item],
        });
      }
    }

    // Sort items within each economic cluster by highest impact first, then earliest time
    for (const cluster of econClusters) {
      cluster.items.sort((a, b) => {
        const ra = IMPACT_RANK[a.impact ?? ''] ?? 0;
        const rb = IMPACT_RANK[b.impact ?? ''] ?? 0;
        if (ra !== rb) return rb - ra;
        return a.timestampSec - b.timestampSec;
      });
    }

    markers.push(...econClusters);
  }

  return markers;
}
