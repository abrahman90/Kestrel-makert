import { Timeframe } from '../types/market';

export interface TimezoneOption {
  iana: string;
  label: string;
  region: string;
}

export const COMMON_TIMEZONES: TimezoneOption[] = [
  { iana: 'UTC', label: 'UTC (Coordinated Universal Time)', region: 'Global' },
  { iana: 'America/New_York', label: 'New York (Eastern)', region: 'Americas' },
  { iana: 'America/Chicago', label: 'Chicago (Central)', region: 'Americas' },
  { iana: 'America/Denver', label: 'Denver (Mountain)', region: 'Americas' },
  { iana: 'America/Los_Angeles', label: 'Los Angeles (Pacific)', region: 'Americas' },
  { iana: 'America/Toronto', label: 'Toronto', region: 'Americas' },
  { iana: 'America/Sao_Paulo', label: 'São Paulo', region: 'Americas' },
  { iana: 'Europe/London', label: 'London', region: 'Europe' },
  { iana: 'Europe/Paris', label: 'Paris', region: 'Europe' },
  { iana: 'Europe/Berlin', label: 'Frankfurt / Berlin', region: 'Europe' },
  { iana: 'Europe/Zurich', label: 'Zurich', region: 'Europe' },
  { iana: 'Europe/Athens', label: 'Athens', region: 'Europe' },
  { iana: 'Europe/Istanbul', label: 'Istanbul', region: 'Europe' },
  { iana: 'Africa/Johannesburg', label: 'Johannesburg', region: 'Africa' },
  { iana: 'Africa/Nairobi', label: 'Nairobi', region: 'Africa' },
  { iana: 'Asia/Dubai', label: 'Dubai', region: 'Middle East' },
  { iana: 'Asia/Kolkata', label: 'Mumbai / Kolkata', region: 'Asia' },
  { iana: 'Asia/Bangkok', label: 'Bangkok', region: 'Asia' },
  { iana: 'Asia/Singapore', label: 'Singapore', region: 'Asia' },
  { iana: 'Asia/Hong_Kong', label: 'Hong Kong', region: 'Asia' },
  { iana: 'Asia/Shanghai', label: 'Shanghai', region: 'Asia' },
  { iana: 'Asia/Tokyo', label: 'Tokyo', region: 'Asia' },
  { iana: 'Asia/Seoul', label: 'Seoul', region: 'Asia' },
  { iana: 'Australia/Sydney', label: 'Sydney', region: 'Oceania' },
  { iana: 'Pacific/Auckland', label: 'Auckland', region: 'Oceania' },
];

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getBrowserTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved && isValidIanaTimeZone(resolved)) {
      return resolved;
    }
  } catch {
    // ignore Intl fallback error
  }
  return 'UTC';
}

export function getExchangeTimeZone(
  exchange?: string,
  category?: string
): { iana: string; label: string } | null {
  const ex = (exchange || '').toUpperCase();
  if (
    ex.includes('NYSE') ||
    ex.includes('NASDAQ') ||
    ex.includes('AMEX') ||
    ex.includes('ARCA') ||
    ex.includes('CBOE') ||
    ex.includes('NYMEX') ||
    ex.includes('COMEX') ||
    ex.includes('FX SPOT') ||
    ex.includes('FXCM')
  ) {
    return { iana: 'America/New_York', label: `${exchange || 'Exchange'} (New York)` };
  }
  if (ex.includes('CME') || ex.includes('CBOT')) {
    return { iana: 'America/Chicago', label: `${exchange || 'Exchange'} (Chicago)` };
  }
  if (ex.includes('LSE') || ex.includes('LONDON') || ex.includes('ICE')) {
    return { iana: 'Europe/London', label: `${exchange || 'Exchange'} (London)` };
  }
  if (ex.includes('XETRA') || ex.includes('EUREX') || ex.includes('FRANKFURT')) {
    return { iana: 'Europe/Berlin', label: `${exchange || 'Exchange'} (Berlin)` };
  }
  if (ex.includes('TSE') || ex.includes('JPX') || ex.includes('TOKYO')) {
    return { iana: 'Asia/Tokyo', label: `${exchange || 'Exchange'} (Tokyo)` };
  }
  if (ex.includes('HKEX') || ex.includes('HONG KONG')) {
    return { iana: 'Asia/Hong_Kong', label: `${exchange || 'Exchange'} (Hong Kong)` };
  }
  if (ex.includes('ASX') || ex.includes('SYDNEY')) {
    return { iana: 'Australia/Sydney', label: `${exchange || 'Exchange'} (Sydney)` };
  }
  if (
    ex.includes('BINANCE') ||
    ex.includes('COINBASE') ||
    ex.includes('KRAKEN') ||
    category === 'Crypto'
  ) {
    return { iana: 'UTC', label: `${exchange || 'Crypto'} (UTC)` };
  }
  if (category === 'Forex' || category === 'Commodities' || category === 'Indices' || category === 'Stocks') {
    return { iana: 'America/New_York', label: `${exchange || category} (New York)` };
  }
  return null;
}

export function normalizeSettingsTimezone(raw?: string): string {
  if (!raw) return 'UTC';
  const trimmed = raw.trim();
  if (trimmed === 'UTC' || trimmed === 'exchange') return trimmed;
  if (isValidIanaTimeZone(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  if (lower.includes('new york') || lower.includes('utc-5') || lower.includes('est') || lower.includes('edt')) {
    return 'America/New_York';
  }
  if (lower.includes('london') || lower.includes('gmt')) return 'Europe/London';
  if (lower.includes('tokyo') || lower.includes('jst')) return 'Asia/Tokyo';
  if (lower.includes('singapore')) return 'Asia/Singapore';
  if (lower.includes('hong kong')) return 'Asia/Hong_Kong';
  if (lower.includes('dubai')) return 'Asia/Dubai';
  if (lower.includes('nairobi') || lower.includes('eat')) return 'Africa/Nairobi';
  if (lower.includes('berlin') || lower.includes('frankfurt') || lower.includes('cet')) return 'Europe/Berlin';
  if (lower.includes('sydney')) return 'Australia/Sydney';
  if (lower.includes('chicago')) return 'America/Chicago';
  if (lower.includes('los angeles') || lower.includes('pst')) return 'America/Los_Angeles';

  return 'UTC';
}

export function resolveEffectiveTimeZone(
  selection: string,
  exchange?: string,
  category?: string
): string {
  if (selection === 'exchange') {
    const exTz = getExchangeTimeZone(exchange, category);
    return exTz?.iana ?? 'UTC';
  }
  if (selection === 'UTC') return 'UTC';
  if (isValidIanaTimeZone(selection)) return selection;
  return 'UTC';
}

export function formatUtcOffsetLabel(iana: string, date: Date = new Date()): string {
  if (iana === 'UTC') return 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: iana,
      timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const tzName = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'UTC';
    if (tzName === 'GMT' || tzName === 'UTC') return 'UTC';
    return tzName.replace(/^GMT/, 'UTC');
  } catch {
    return 'UTC';
  }
}

export function formatClockTime(date: Date, iana: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: iana,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 19);
  }
}

export function formatAxisTimestamp(
  epochSeconds: number,
  timeframe: Timeframe,
  iana: string
): string {
  const d = new Date(epochSeconds * 1000);
  try {
    if (timeframe === '1M') {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: iana,
        month: 'short',
        year: '2-digit',
      }).format(d);
    }
    if (timeframe === '1D' || timeframe === '1W') {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: iana,
        month: 'short',
        day: 'numeric',
      }).format(d);
    }
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: iana,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

export function formatCrosshairTimestamp(
  epochSeconds: number,
  timeframe: Timeframe,
  iana: string
): string {
  const d = new Date(epochSeconds * 1000);
  try {
    if (timeframe === '1D' || timeframe === '1W' || timeframe === '1M') {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: iana,
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      }).format(d);
    }
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: iana,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatShortDate(epochSeconds: number, iana: string): string {
  const d = new Date(epochSeconds * 1000);
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: iana,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
