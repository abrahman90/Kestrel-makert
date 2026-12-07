import { Timeframe } from '../types/market';

export interface TimeframeOption {
  value: Timeframe;
  label: string;
  shortLabel: string;
  group: 'Minutes' | 'Hours' | 'Days' | 'Weeks' | 'Months';
}

export const SUPPORTED_TIMEFRAMES: Timeframe[] = [
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1D',
  '1W',
  '1M',
];

export function isSupportedTimeframe(value: unknown): value is Timeframe {
  return typeof value === 'string' && SUPPORTED_TIMEFRAMES.includes(value as Timeframe);
}

export const DEFAULT_FAVORITE_TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1D'];

export const TIMEFRAME_GROUPS: Array<{
  label: TimeframeOption['group'];
  items: TimeframeOption[];
}> = [
  {
    label: 'Minutes',
    items: [
      { value: '1m', label: '1 minute', shortLabel: '1m', group: 'Minutes' },
      { value: '5m', label: '5 minutes', shortLabel: '5m', group: 'Minutes' },
      { value: '15m', label: '15 minutes', shortLabel: '15m', group: 'Minutes' },
      { value: '30m', label: '30 minutes', shortLabel: '30m', group: 'Minutes' },
    ],
  },
  {
    label: 'Hours',
    items: [
      { value: '1h', label: '1 hour', shortLabel: '1h', group: 'Hours' },
      { value: '4h', label: '4 hours', shortLabel: '4h', group: 'Hours' },
    ],
  },
  {
    label: 'Days',
    items: [{ value: '1D', label: '1 day', shortLabel: '1D', group: 'Days' }],
  },
  {
    label: 'Weeks',
    items: [{ value: '1W', label: '1 week', shortLabel: '1W', group: 'Weeks' }],
  },
  {
    label: 'Months',
    items: [{ value: '1M', label: '1 month', shortLabel: '1M', group: 'Months' }],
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
 * Parses quick keyboard interval input (e.g., "15", "5m", "1h", "60", "240", "1d", "1w", "1M")
 * into one of the nine supported backend Timeframe values, or returns null if unsupported.
 */
export function parseQuickTimeframeInput(raw: string): Timeframe | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Exact match first (preserves '1m' vs '1M')
  if ((SUPPORTED_TIMEFRAMES as string[]).includes(trimmed)) {
    return trimmed as Timeframe;
  }

  // Uppercase 'M' means months ("1M"), lowercase 'm' means minutes ("1m")
  if (trimmed === '1M' || trimmed.toLowerCase() === '1mo' || trimmed.toLowerCase() === 'mo') {
    return '1M';
  }

  const lower = trimmed.toLowerCase();
  const map: Record<string, Timeframe> = {
    '1': '1m',
    '1m': '1m',
    '5': '5m',
    '5m': '5m',
    '15': '15m',
    '15m': '15m',
    '30': '30m',
    '30m': '30m',
    '60': '1h',
    '1h': '1h',
    '240': '4h',
    '4h': '4h',
    'd': '1D',
    '1d': '1D',
    'w': '1W',
    '1w': '1W',
  };

  return map[lower] ?? null;
}
