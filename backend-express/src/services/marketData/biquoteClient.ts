import { config } from '../../config.js';
import { CandleDto, Timeframe } from '../eventBus.js';

export interface BiquoteTick {
  canonicalSymbol: string;
  providerSymbol: string;
  bid: number;
  ask: number;
  mid: number;
  open?: number | null;
  prevClose?: number | null;
  high24h?: number | null;
  low24h?: number | null;
  change?: number | null;
  changePercent?: number | null;
  timestampSec: number;
  marketState: string;
  stale: boolean;
  quoteAgeSeconds: number | null;
}

export interface ProviderHealthView {
  providerName: string;
  status: 'HEALTHY' | 'DEGRADED' | 'RATE_LIMITED' | 'ERROR' | 'DISABLED';
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastHealthCheckAt: string | null;
  consecutiveFailures: number;
  nextRetryAt: string | null;
  errorCategory: string | null;
  lastHttpStatus: number | null;
  lastErrorSummary: string | null;
}

const SLASH_SIX_CHAR_PAIR = /^[A-Z]{3}\/[A-Z]{3}$/;

const CANONICAL_TO_BIQUOTE: Record<string, string> = {
  'EUR/USD': 'EURUSD',
  'GBP/USD': 'GBPUSD',
  'USD/JPY': 'USDJPY',
  'AUD/USD': 'AUDUSD',
  'USD/CHF': 'USDCHF',
  'GBP/JPY': 'GBPJPY',
  'EUR/CAD': 'EURCAD',
  'NZD/USD': 'NZDUSD',
  'USD/ZAR': 'USDZAR',
  'XAU/USD': 'XAUUSD',
  'XAG/USD': 'XAGUSD',
  SPX: 'US500',
  NDX: 'US100',
  DJI: 'US30',
  DAX: 'DE40',
  FTSE: 'UK100',
  WTI: 'USOIL',
  BRENT: 'UKOIL',
  NGAS: 'NATGAS',
};

const BIQUOTE_TO_CANONICAL: Record<string, string> = Object.fromEntries(
  Object.entries(CANONICAL_TO_BIQUOTE).map(([k, v]) => [v, k])
);

const CRYPTO_SET = new Set(['BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD', 'AVAX/USD']);

const BIQUOTE_INTERVAL: Partial<Record<Timeframe, string>> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d',
};

export function supportsBiquoteSymbol(canonicalSymbol: string): boolean {
  const sym = canonicalSymbol.trim().toUpperCase();
  if (!sym || CRYPTO_SET.has(sym)) return false;
  if (CANONICAL_TO_BIQUOTE[sym]) return true;
  return SLASH_SIX_CHAR_PAIR.test(sym);
}

export function toBiquoteSymbol(canonicalSymbol: string): string {
  const sym = canonicalSymbol.trim().toUpperCase();
  if (CANONICAL_TO_BIQUOTE[sym]) return CANONICAL_TO_BIQUOTE[sym];
  return sym.replace('/', '');
}

export function toBiquoteInterval(tf: Timeframe): string | null {
  return BIQUOTE_INTERVAL[tf] ?? null;
}

export function effectiveBiquotePrice(tick: BiquoteTick, preferBid: boolean): number {
  if (preferBid && tick.bid > 0) return tick.bid;
  if (tick.mid > 0) return tick.mid;
  if (tick.bid > 0 && tick.ask > 0) return (tick.bid + tick.ask) / 2;
  return tick.bid > 0 ? tick.bid : tick.ask;
}

function parsePositiveNum(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseFlexibleTimestampSec(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw > 1_000_000_000_000 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1_000_000_000_000 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const normalized = s.includes('T') ? s : s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z');
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

function roundToDecimals(value: number, decimals: number): number {
  const factor = Math.pow(10, Math.max(0, Math.min(8, decimals)));
  return Math.round(value * factor) / factor;
}

export function parseBiquoteLatestJson(
  body: unknown,
  bqToCanonical: Record<string, string>
): BiquoteTick[] {
  let list: unknown[] = [];
  if (Array.isArray(body)) {
    list = body;
  } else if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (Array.isArray(obj.ticks)) list = obj.ticks;
    else if (Array.isArray(obj.quotes)) list = obj.quotes;
    else if (Array.isArray(obj.data)) list = obj.data;
    else {
      // Map format { "EURUSD": { bid, ask, ... } }
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === 'object') {
          list.push({ symbol: k, ...(v as Record<string, unknown>) });
        }
      }
    }
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const out: BiquoteTick[] = [];

  for (const rawItem of list) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const rawSym = String(item.symbol ?? item.ticker ?? item.pair ?? '').trim().toUpperCase();
    if (!rawSym) continue;
    const canonical = bqToCanonical[rawSym] ?? BIQUOTE_TO_CANONICAL[rawSym] ?? rawSym;

    let bid = parsePositiveNum(item.bid);
    let ask = parsePositiveNum(item.ask);
    let mid =
      parsePositiveNum(item.mid) ??
      parsePositiveNum(item.price) ??
      parsePositiveNum(item.last);
    if (mid === null && bid !== null && ask !== null) mid = (bid + ask) / 2;
    if (mid === null) mid = bid ?? ask;
    if (mid === null) continue;
    if (bid === null) bid = mid;
    if (ask === null) ask = mid;
    if (bid > ask) [bid, ask] = [ask, bid];

    const tsSec =
      parseFlexibleTimestampSec(item.timestamp) ??
      parseFlexibleTimestampSec(item.time) ??
      parseFlexibleTimestampSec(item.updatedAt) ??
      nowSec;
    const marketState = String(item.marketState ?? 'open').trim().toLowerCase();
    const stale = Boolean(item.stale);
    const quoteAgeSeconds =
      typeof item.quoteAgeSeconds === 'number' && Number.isFinite(item.quoteAgeSeconds)
        ? Math.max(0, Math.round(item.quoteAgeSeconds))
        : Math.max(0, nowSec - tsSec);

    const open = parsePositiveNum(item.open ?? item.dayOpen ?? item.dailyOpen);
    const prevClose = parsePositiveNum(
      item.prevClose ?? item.previousClose ?? item.prev_close ?? item.previous_close ?? item.closePrev
    );
    const high24h = parsePositiveNum(item.high ?? item.high24h ?? item.dayHigh);
    const low24h = parsePositiveNum(item.low ?? item.low24h ?? item.dayLow);
    const rawChange = Number(item.change ?? item.priceChange);
    const change = Number.isFinite(rawChange) ? rawChange : null;
    const rawChangePct = Number(item.changePercent ?? item.changePct ?? item.percentChange ?? item.change_pct);
    const changePercent = Number.isFinite(rawChangePct) ? rawChangePct : null;

    out.push({
      canonicalSymbol: canonical,
      providerSymbol: rawSym,
      bid,
      ask,
      mid,
      open,
      prevClose,
      high24h,
      low24h,
      change,
      changePercent,
      timestampSec: tsSec,
      marketState,
      stale,
      quoteAgeSeconds,
    });
  }

  return out;
}

export function parseBiquoteOhlcJson(body: unknown, decimals: number): CandleDto[] {
  let list: unknown[] = [];
  if (Array.isArray(body)) list = body;
  else if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (Array.isArray(obj.bars)) list = obj.bars;
    else if (Array.isArray(obj.candles)) list = obj.candles;
    else if (Array.isArray(obj.data)) list = obj.data;
  }

  const byTime = new Map<number, CandleDto>();
  for (const rawBar of list) {
    if (!rawBar || typeof rawBar !== 'object') continue;
    const b = rawBar as Record<string, unknown>;
    const time =
      parseFlexibleTimestampSec(b.openTime) ??
      parseFlexibleTimestampSec(b.timestamp) ??
      parseFlexibleTimestampSec(b.time);
    const open = parsePositiveNum(b.open);
    const high = parsePositiveNum(b.high);
    const low = parsePositiveNum(b.low);
    const close = parsePositiveNum(b.close);
    if (time === null || open === null || high === null || low === null || close === null) continue;

    const safeHigh = Math.max(open, high, low, close);
    const safeLow = Math.min(open, high, low, close);
    const vol = Number(b.volume ?? b.tickVolume ?? 0);

    byTime.set(time, {
      time,
      open: roundToDecimals(open, decimals),
      high: roundToDecimals(safeHigh, decimals),
      low: roundToDecimals(safeLow, decimals),
      close: roundToDecimals(close, decimals),
      volume: Number.isFinite(vol) && vol >= 0 ? vol : 0,
      dataSource: 'biquote',
    });
  }

  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

class BiquoteClient {
  private status: ProviderHealthView['status'] = config.marketData.biquoteEnabled
    ? 'HEALTHY'
    : 'DISABLED';
  private lastSuccessAt: number | null = null;
  private lastFailureAt: number | null = null;
  private consecutiveFailures = 0;
  private nextRetryAt = 0;
  private errorCategory: string | null = null;
  private lastHttpStatus: number | null = null;
  private lastErrorSummary: string | null = null;

  isConfigured(): boolean {
    return (
      config.marketData.mode !== 'simulated' &&
      config.marketData.biquoteEnabled &&
      Boolean(config.marketData.biquoteBaseUrl)
    );
  }

  private canRequest(): boolean {
    if (!this.isConfigured()) return false;
    return Date.now() >= this.nextRetryAt;
  }

  private recordSuccess(httpStatus: number): void {
    this.status = 'HEALTHY';
    this.lastSuccessAt = Date.now();
    this.consecutiveFailures = 0;
    this.nextRetryAt = 0;
    this.errorCategory = null;
    this.lastHttpStatus = httpStatus;
    this.lastErrorSummary = null;
  }

  private recordFailure(category: string, summary: string, httpStatus: number | null, cooldownMs?: number): void {
    this.lastFailureAt = Date.now();
    this.consecutiveFailures += 1;
    this.errorCategory = category;
    this.lastHttpStatus = httpStatus;
    this.lastErrorSummary = summary;
    const backoff = cooldownMs ?? Math.min(60_000, 5_000 * Math.pow(2, Math.min(this.consecutiveFailures - 1, 4)));
    this.nextRetryAt = Date.now() + backoff;
    this.status = httpStatus === 429 ? 'RATE_LIMITED' : this.consecutiveFailures >= 3 ? 'ERROR' : 'DEGRADED';
  }

  getHealth(): ProviderHealthView {
    return {
      providerName: 'biquote',
      status: this.isConfigured() ? this.status : 'DISABLED',
      lastSuccessAt: this.lastSuccessAt ? new Date(this.lastSuccessAt).toISOString() : null,
      lastFailureAt: this.lastFailureAt ? new Date(this.lastFailureAt).toISOString() : null,
      lastHealthCheckAt: new Date().toISOString(),
      consecutiveFailures: this.consecutiveFailures,
      nextRetryAt: this.nextRetryAt > Date.now() ? new Date(this.nextRetryAt).toISOString() : null,
      errorCategory: this.errorCategory,
      lastHttpStatus: this.lastHttpStatus,
      lastErrorSummary: this.lastErrorSummary,
    };
  }

  async fetchLatestTicks(canonicalSymbols: string[]): Promise<BiquoteTick[]> {
    if (!this.canRequest() || canonicalSymbols.length === 0) return [];

    const bqToCanonical: Record<string, string> = {};
    const params = new URLSearchParams();
    for (const raw of canonicalSymbols) {
      const canonical = raw.trim().toUpperCase();
      if (!supportsBiquoteSymbol(canonical)) continue;
      const bqSym = toBiquoteSymbol(canonical);
      if (!bqToCanonical[bqSym]) {
        bqToCanonical[bqSym] = canonical;
        params.append('symbols', bqSym);
      }
    }
    if (Object.keys(bqToCanonical).length === 0) return [];

    const url = `${config.marketData.biquoteBaseUrl}/api/latest?${params.toString()}`;
    try {
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6_000),
      });
      if (resp.status === 429) {
        this.recordFailure('RATE_LIMIT', 'Biquote /api/latest HTTP 429', 429, 30_000);
        return [];
      }
      if (!resp.ok) {
        this.recordFailure('HTTP_ERROR', `Biquote /api/latest HTTP ${resp.status}`, resp.status);
        return [];
      }
      const json = await resp.json();
      this.recordSuccess(resp.status);
      return parseBiquoteLatestJson(json, bqToCanonical);
    } catch (err) {
      this.recordFailure(
        'NETWORK',
        err instanceof Error ? err.message : 'Biquote network error',
        null
      );
      return [];
    }
  }

  async fetchOhlcCandles(
    canonicalSymbol: string,
    timeframe: Timeframe,
    limit: number,
    decimals: number
  ): Promise<CandleDto[]> {
    if (!this.canRequest()) return [];
    if (!supportsBiquoteSymbol(canonicalSymbol)) return [];
    const interval = toBiquoteInterval(timeframe);
    if (!interval) return [];

    const bqSym = toBiquoteSymbol(canonicalSymbol);
    const safeLimit = Math.max(10, Math.min(limit, 1000));
    const url = `${config.marketData.biquoteBaseUrl}/api/${encodeURIComponent(bqSym)}/ohlc?interval=${encodeURIComponent(interval)}&limit=${safeLimit}`;

    try {
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
      });
      if (resp.status === 429) {
        this.recordFailure('RATE_LIMIT', 'Biquote /ohlc HTTP 429', 429, 30_000);
        return [];
      }
      if (resp.status === 400 || resp.status === 404) {
        this.recordSuccess(resp.status);
        return [];
      }
      if (!resp.ok) {
        this.recordFailure('HTTP_ERROR', `Biquote /ohlc HTTP ${resp.status}`, resp.status);
        return [];
      }
      const json = await resp.json();
      this.recordSuccess(resp.status);
      return parseBiquoteOhlcJson(json, decimals);
    } catch (err) {
      this.recordFailure(
        'NETWORK',
        err instanceof Error ? err.message : 'Biquote OHLC network error',
        null
      );
      return [];
    }
  }
}

export const biquoteClient = new BiquoteClient();
