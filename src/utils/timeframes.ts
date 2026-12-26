import { Timeframe } from '../types/market';

export interface TimeframeOption {
  value: Timeframe;
  label: string;
  shortLabel: string;
  group: 'Minutes' | 'Hours' | 'Days';
}

export const SUPPORTED_TIMEFRAMES: Timeframe[] = [
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '45m',
  '1h',
  '2h',
  '3h',
  '4h',
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '12M',
];

export function isSupportedTimeframe(value: unknown): value is Timeframe {
  return typeof value === 'string' && SUPPORTED_TIMEFRAMES.includes(value as Timeframe);
}

export const DEFAULT_FAVORITE_TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '2h', '4h', '1D'];

export const TIMEFRAME_GROUPS: Array<{
  label: TimeframeOption['group'];
  items: TimeframeOption[];
}> = [
  {
    label: 'Minutes',
    items: [
      { value: '1m', label: '1 minute', shortLabel: '1m', group: 'Minutes' },
      { value: '2m', label: '2 minutes', shortLabel: '2m', group: 'Minutes' },
      { value: '3m', label: '3 minutes', shortLabel: '3m', group: 'Minutes' },
      { value: '5m', label: '5 minutes', shortLabel: '5m', group: 'Minutes' },
      { value: '10m', label: '10 minutes', shortLabel: '10m', group: 'Minutes' },
      { value: '15m', label: '15 minutes', shortLabel: '15m', group: 'Minutes' },
      { value: '30m', label: '30 minutes', shortLabel: '30m', group: 'Minutes' },
      { value: '45m', label: '45 minutes', shortLabel: '45m', group: 'Minutes' },
    ],
  },
  {
    label: 'Hours',
    items: [
      { value: '1h', label: '1 hour', shortLabel: '1h', group: 'Hours' },
      { value: '2h', label: '2 hours', shortLabel: '2h', group: 'Hours' },
      { value: '3h', label: '3 hours', shortLabel: '3h', group: 'Hours' },
      { value: '4h', label: '4 hours', shortLabel: '4h', group: 'Hours' },
    ],
  },
  {
    label: 'Days',
    items: [
      { value: '1D', label: '1 day', shortLabel: '1D', group: 'Days' },
      { value: '1W', label: '1 week', shortLabel: '1W', group: 'Days' },
      { value: '1M', label: '1 month', shortLabel: '1M', group: 'Days' },
      { value: '3M', label: '3 months', shortLabel: '3M', group: 'Days' },
      { value: '6M', label: '6 months', shortLabel: '6M', group: 'Days' },
      { value: '12M', label: '12 months', shortLabel: '12M', group: 'Days' },
    ],
  },
];

export function getTimeframeOption(tf: Timeframe): TimeframeOption {
  for (const g of TIMEFRAME_GROUPS) {
    const found = g.items.find((i) => i.value === tf);
    if (found) return found;
  }
  return TIMEFRAME_GROUPS[1].items[0];
}

export function normalizeFavoriteTimeframes(raw: unknown): Timeframe[] {
  if (!Array.isArray(raw)) return [...DEFAULT_FAVORITE_TIMEFRAMES];
  const validSet = new Set<string>(SUPPORTED_TIMEFRAMES);
  const picked = new Set<Timeframe>();
  for (const item of raw) {
    if (typeof item === 'string' && validSet.has(item)) {
      picked.add(item as Timeframe);
    }
  }
  return SUPPORTED_TIMEFRAMES.filter((tf) => picked.has(tf));
}

/**
 * Parses quick keyboard interval input (e.g., "2", "15", "45", "2h", "120", "180", "240", "1d", "1w", "1M", "3M", "6M", "12M", "1y")
 * into one of the supported Timeframe values, or returns null if unsupported.
 */
export function parseQuickTimeframeInput(raw: string): Timeframe | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Exact match first (preserves '1m' vs '1M', '3m' vs '3M')
  if ((SUPPORTED_TIMEFRAMES as string[]).includes(trimmed)) {
    return trimmed as Timeframe;
  }

  // Uppercase 'M' distinguishes months ("1M", "3M", "6M", "12M") from lowercase minutes ("1m", "3m")
  const monthExactMap: Record<string, Timeframe> = {
    '1M': '1M',
    '3M': '3M',
    '6M': '6M',
    '12M': '12M',
  };
  if (monthExactMap[trimmed]) return monthExactMap[trimmed];

  const lower = trimmed.toLowerCase();
  const map: Record<string, Timeframe> = {
    '1': '1m',
    '1m': '1m',
    '2': '2m',
    '2m': '2m',
    '3': '3m',
    '3m': '3m',
    '5': '5m',
    '5m': '5m',
    '10': '10m',
    '10m': '10m',
    '15': '15m',
    '15m': '15m',
    '30': '30m',
    '30m': '30m',
    '45': '45m',
    '45m': '45m',
    '60': '1h',
    '1h': '1h',
    '120': '2h',
    '2h': '2h',
    '180': '3h',
    '3h': '3h',
    '240': '4h',
    '4h': '4h',
    d: '1D',
    '1d': '1D',
    w: '1W',
    '1w': '1W',
    mo: '1M',
    '1mo': '1M',
    '3mo': '3M',
    '6mo': '6M',
    '12mo': '12M',
    '1y': '12M',
    y: '12M',
  };

  return map[lower] ?? null;
}
