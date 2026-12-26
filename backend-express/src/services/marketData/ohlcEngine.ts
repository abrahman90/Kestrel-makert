import WebSocket from 'ws';
import { query } from '../../db/pool.js';
import { config } from '../../config.js';
import { MemoryLruCache } from '../../cache/memoryStore.js';
import {
  CandleDto,
  eventBus,
  getBucketStartSeconds,
  TIMEFRAME_SECONDS,
  Timeframe,
  VALID_TIMEFRAMES,
} from '../eventBus.js';
import {
  biquoteClient,
  effectiveBiquotePrice,
  ProviderHealthView,
  supportsBiquoteSymbol,
} from './biquoteClient.js';

export interface SymbolMeta {
  id: number;
  symbol: string;
  name: string;
  exchange: string;
  assetClass: string;
  category: 'Indices' | 'Forex' | 'Crypto' | 'Stocks' | 'Commodities';
  sector: string;
  decimals: number;
  active: boolean;
}

export interface LiveQuote {
  symbol: string;
  price: number;
  prevClose: number;
  bid: number;
  ask: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  dataSource: string;
  dataStatus: 'LIVE' | 'POLLED' | 'SIMULATED' | 'STALE' | 'CLOSED' | 'NO_DATA';
  lastTickAtSec: number;
}

export type CandlePersistOrigin = 'provider_history' | 'tick_aggregated';
export type CandleUpsertMode = 'provider_closed' | 'provider_forming' | 'tick_aggregated';

/**
 * Returns true strictly when a candle's interval has already closed as of `nowSec`.
 * Prevents a still-forming bar returned by a provider from being marked `is_complete = TRUE`.
 */
export function isCandleBarClosed(
  barTimeSec: number,
  timeframe: Timeframe,
  nowSec = Math.floor(Date.now() / 1000)
): boolean {
  if (!Number.isFinite(barTimeSec) || barTimeSec <= 0) return false;
  if (timeframe === '1M') {
    const d = new Date(barTimeSec * 1000);
    const nextMonthSec = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000);
    return nextMonthSec <= nowSec;
  }
  const tfSec = TIMEFRAME_SECONDS[timeframe];
  return barTimeSec + tfSec <= nowSec;
}

/**
 * US equities without a licensed real-time data source.
 * Hidden from live market lists until a licensed provider is integrated;
 * all existing user data (watchlists, drawings, alerts, portfolio) stays intact in PostgreSQL.
 */
export const HIDDEN_NO_LIVE_SOURCE_SYMBOLS = new Set<string>([
  'NVDA',
  'AAPL',
  'MSFT',
  'TSLA',
  'AMZN',
  'META',
]);

export const STALE_QUOTE_THRESHOLD_SEC = 60;

export function isSymbolHiddenInLiveMode(
  symbol: string,
  mode: string = config.marketData.mode
): boolean {
  if (mode.toLowerCase() === 'simulated') return false;
  return HIDDEN_NO_LIVE_SOURCE_SYMBOLS.has(symbol.trim().toUpperCase());
}

/**
 * Builds the PostgreSQL upsert statement for candle persistence:
 * - `provider_closed` (closed bars from Binance/Biquote/TwelveData): overwrites stored
 *   OHLC/volume/data_source cleanly and marks `is_complete = TRUE`.
 * - `provider_forming` (still-forming current bar from provider): refreshes OHLC from
 *   provider while keeping `is_complete = FALSE` so subsequent live ticks and the final
 *   tick-built close update high/low/close/volume instead of freezing mid-bar.
 * - `tick_aggregated` (partial candle built from live ticks, e.g. after a restart): inserts
 *   with `is_complete = FALSE`, merges only into incomplete rows, and NEVER overwrites a
 *   complete closed provider candle (`WHERE candles.is_complete = FALSE`).
 */
export function buildPersistCandlesUpsertSql(
  valuesClause: string,
  mode: CandleUpsertMode | CandlePersistOrigin
): string {
  if (mode === 'provider_closed' || mode === 'provider_history') {
    return `INSERT INTO candles (symbol_id, timeframe, open_time, open, high, low, close, volume, data_source, is_complete)
         VALUES ${valuesClause}
         ON CONFLICT (symbol_id, timeframe, open_time) DO UPDATE SET
           open = EXCLUDED.open,
           high = EXCLUDED.high,
           low = EXCLUDED.low,
           close = EXCLUDED.close,
           volume = EXCLUDED.volume,
           data_source = EXCLUDED.data_source,
           is_complete = TRUE`;
  }

  if (mode === 'provider_forming') {
    return `INSERT INTO candles (symbol_id, timeframe, open_time, open, high, low, close, volume, data_source, is_complete)
         VALUES ${valuesClause}
         ON CONFLICT (symbol_id, timeframe, open_time) DO UPDATE SET
           open = EXCLUDED.open,
           high = EXCLUDED.high,
           low = EXCLUDED.low,
           close = EXCLUDED.close,
           volume = EXCLUDED.volume,
           data_source = EXCLUDED.data_source,
           is_complete = FALSE`;
  }

  return `INSERT INTO candles (symbol_id, timeframe, open_time, open, high, low, close, volume, data_source, is_complete)
       VALUES ${valuesClause}
       ON CONFLICT (symbol_id, timeframe, open_time) DO UPDATE SET
         open = candles.open,
         high = GREATEST(candles.high, EXCLUDED.high),
         low = LEAST(candles.low, EXCLUDED.low),
         close = EXCLUDED.close,
         volume = GREATEST(candles.volume, EXCLUDED.volume),
         data_source = EXCLUDED.data_source,
         is_complete = FALSE
       WHERE candles.is_complete = FALSE`;
}

export type CandleQueryRunner = (sql: string, args?: unknown[]) => Promise<unknown>;

async function runPersistBatch(
  queryRunner: CandleQueryRunner,
  symbolId: number,
  timeframe: Timeframe,
  candles: CandleDto[],
  dataSource: string,
  mode: CandleUpsertMode
): Promise<void> {
  if (candles.length === 0) return;
  const isComplete = mode === 'provider_closed';
  for (let i = 0; i < candles.length; i += 250) {
    const chunk = candles.slice(i, i + 250);
    const values: string[] = [];
    const args: unknown[] = [];
    let p = 1;
    for (const c of chunk) {
      values.push(
        `($${p++}, $${p++}, to_timestamp($${p++}), $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++})`
      );
      args.push(
        symbolId,
        timeframe,
        c.time,
        c.open,
        c.high,
        c.low,
        c.close,
        c.volume,
        c.dataSource || dataSource,
        isComplete
      );
    }
    const sql = buildPersistCandlesUpsertSql(values.join(', '), mode);
    await queryRunner(sql, args);
  }
}

export async function persistCandlesWithQuery(
  queryRunner: CandleQueryRunner,
  symbolId: number,
  timeframe: Timeframe,
  candles: CandleDto[],
  dataSource: string,
  origin: CandlePersistOrigin,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<void> {
  if (candles.length === 0) return;
  if (origin === 'tick_aggregated') {
    await runPersistBatch(queryRunner, symbolId, timeframe, candles, dataSource, 'tick_aggregated');
    return;
  }

  // Split provider history into already-closed bars (is_complete = TRUE) and
  // any still-forming current bar (is_complete = FALSE) so live ticks can finish it.
  const closedBars: CandleDto[] = [];
  const formingBars: CandleDto[] = [];
  for (const c of candles) {
    if (isCandleBarClosed(c.time, timeframe, nowSec)) {
      closedBars.push(c);
    } else {
      formingBars.push(c);
    }
  }
  if (closedBars.length > 0) {
    await runPersistBatch(queryRunner, symbolId, timeframe, closedBars, dataSource, 'provider_closed');
  }
  if (formingBars.length > 0) {
    await runPersistBatch(queryRunner, symbolId, timeframe, formingBars, dataSource, 'provider_forming');
  }
}

const DEFAULT_PRICES: Record<string, number> = {
  SPX: 5980.25,
  NDX: 21140.5,
  DJI: 43820.1,
  DAX: 20345.0,
  FTSE: 8312.4,
  'EUR/USD': 1.07485,
  'GBP/USD': 1.27345,
  'USD/JPY': 153.425,
  'AUD/USD': 0.64815,
  'USD/CHF': 0.88425,
  'GBP/JPY': 207.885,
  'EUR/CAD': 1.54925,
  'NZD/USD': 0.58725,
  'USD/ZAR': 18.1425,
  'BTC/USD': 96500.0,
  'ETH/USD': 3680.0,
  'SOL/USD': 224.5,
  'XRP/USD': 2.385,
  'AVAX/USD': 46.2,
  NVDA: 138.45,
  AAPL: 247.8,
  MSFT: 446.2,
  TSLA: 389.5,
  AMZN: 226.4,
  META: 618.9,
  'XAU/USD': 2662.4,
  'XAG/USD': 31.18,
  WTI: 70.45,
  BRENT: 73.9,
  NGAS: 3.245,
};

const BINANCE_TO_KESTREL: Record<string, string> = {
  BTCUSDT: 'BTC/USD',
  ETHUSDT: 'ETH/USD',
  SOLUSDT: 'SOL/USD',
  XRPUSDT: 'XRP/USD',
  AVAXUSDT: 'AVAX/USD',
};

const KESTREL_TO_BINANCE: Record<string, string> = Object.fromEntries(
  Object.entries(BINANCE_TO_KESTREL).map(([k, v]) => [v, k])
);

const BINANCE_INTERVAL: Partial<Record<Timeframe, string>> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '2h': '2h',
  '4h': '4h',
  '1D': '1d',
  '1W': '1w',
  '1M': '1M',
};

const BINANCE_RESAMPLE_SOURCE: Partial<Record<Timeframe, { sourceTf: Timeframe; factor: number }>> = {
  '2m': { sourceTf: '1m', factor: 2 },
  '10m': { sourceTf: '5m', factor: 2 },
  '45m': { sourceTf: '15m', factor: 3 },
  '3h': { sourceTf: '1h', factor: 3 },
  '3M': { sourceTf: '1M', factor: 3 },
  '6M': { sourceTf: '1M', factor: 6 },
  '12M': { sourceTf: '1M', factor: 12 },
};

const BIQUOTE_RESAMPLE_SOURCE: Partial<Record<Timeframe, { sourceTf: Timeframe; factor: number }>> = {
  '2m': { sourceTf: '1m', factor: 2 },
  '3m': { sourceTf: '1m', factor: 3 },
  '10m': { sourceTf: '5m', factor: 2 },
  '45m': { sourceTf: '15m', factor: 3 },
  '2h': { sourceTf: '1h', factor: 2 },
  '3h': { sourceTf: '1h', factor: 3 },
  '1W': { sourceTf: '1D', factor: 7 },
  '1M': { sourceTf: '1D', factor: 31 },
  '3M': { sourceTf: '1D', factor: 92 },
  '6M': { sourceTf: '1D', factor: 183 },
  '12M': { sourceTf: '1D', factor: 366 },
};

const TWELVEDATA_INTERVAL: Partial<Record<Timeframe, string>> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '45m': '45min',
  '1h': '1h',
  '2h': '2h',
  '4h': '4h',
  '1D': '1day',
  '1W': '1week',
  '1M': '1month',
};

const TWELVEDATA_RESAMPLE_SOURCE: Partial<Record<Timeframe, { sourceTf: Timeframe; factor: number }>> = {
  '2m': { sourceTf: '1m', factor: 2 },
  '3m': { sourceTf: '1m', factor: 3 },
  '10m': { sourceTf: '5m', factor: 2 },
  '3h': { sourceTf: '1h', factor: 3 },
  '3M': { sourceTf: '1M', factor: 3 },
  '6M': { sourceTf: '1M', factor: 6 },
  '12M': { sourceTf: '1M', factor: 12 },
};

/**
 * Exact lossless OHLCV aggregation from real lower-timeframe candles into a higher timeframe.
 * Never fabricates prices or fills missing gaps; returns strictly chronological bars.
 */
export function resampleCandles(
  sourceCandles: CandleDto[],
  targetTf: Timeframe,
  decimals: number
): CandleDto[] {
  if (sourceCandles.length === 0) return [];
  const sorted = [...sourceCandles].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, CandleDto>();

  for (const bar of sorted) {
    const bucketTime = getBucketStartSeconds(bar.time, targetTf);
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: roundToDecimals(bar.open, decimals),
        high: roundToDecimals(bar.high, decimals),
        low: roundToDecimals(bar.low, decimals),
        close: roundToDecimals(bar.close, decimals),
        volume: Number((bar.volume || 0).toFixed(4)),
        dataSource: bar.dataSource,
      });
    } else {
      existing.high = roundToDecimals(Math.max(existing.high, bar.high), decimals);
      existing.low = roundToDecimals(Math.min(existing.low, bar.low), decimals);
      existing.close = roundToDecimals(bar.close, decimals);
      existing.volume = Number((existing.volume + (bar.volume || 0)).toFixed(4));
      if (bar.dataSource) existing.dataSource = bar.dataSource;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function mapAssetClassToCategory(assetClass: string): SymbolMeta['category'] {
  switch (assetClass.toUpperCase()) {
    case 'INDEX':
      return 'Indices';
    case 'FOREX':
      return 'Forex';
    case 'CRYPTO':
      return 'Crypto';
    case 'STOCK':
      return 'Stocks';
    case 'COMMODITY':
      return 'Commodities';
    default:
      return 'Forex';
  }
}

export function roundToDecimals(val: number, decimals: number): number {
  const factor = Math.pow(10, Math.max(0, decimals));
  return Math.round(val * factor) / factor;
}

const NY_WEEKEND_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  hour12: false,
});

const INTRADAY_TIMEFRAMES = new Set<Timeframe>([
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
]);

/**
 * Returns true when `epochSec` falls inside the official global weekend market closure
 * (Friday 17:00 NY through Sunday 17:00 NY for intraday bars; Saturday for 1D bars).
 * Crypto (24/7) is never closed.
 */
export function isClosedMarketWeekendBar(
  epochSec: number,
  category: string,
  timeframe: Timeframe
): boolean {
  if (category.toLowerCase() === 'crypto') return false;
  if (!INTRADAY_TIMEFRAMES.has(timeframe) && timeframe !== '1D') return false;
  if (!Number.isFinite(epochSec) || epochSec <= 0) return false;

  const parts = NY_WEEKEND_FMT.formatToParts(new Date(epochSec * 1000));
  const weekday = parts.find((p) => p.type === 'weekday')?.value;
  const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const hour = hourRaw === 24 ? 0 : hourRaw;

  if (timeframe === '1D') {
    return weekday === 'Sat';
  }
  if (weekday === 'Sat') return true;
  if (weekday === 'Fri' && hour >= 17) return true;
  if (weekday === 'Sun' && hour < 17) return true;
  return false;
}

export function filterClosedMarketWeekendBars(
  bars: CandleDto[],
  category: string,
  timeframe: Timeframe
): CandleDto[] {
  if (category.toLowerCase() === 'crypto' || bars.length === 0) return bars;
  return bars.filter((b) => !isClosedMarketWeekendBar(b.time, category, timeframe));
}

export function spreadForSymbol(meta: SymbolMeta, price: number): number {
  if (meta.category === 'Forex') {
    const pip = meta.decimals === 3 ? 0.01 : 0.0001;
    return pip * 0.8;
  }
  if (meta.category === 'Crypto') return price * 0.00015;
  return Math.max(Math.pow(10, -meta.decimals), price * 0.0001);
}

/**
 * Generates realistic, non-flat OHLC candles deterministically anchored to `anchorPrice`
 * when an external REST history provider is unavailable or unconfigured.
 */
export function generateRealisticCandles(
  symbol: string,
  timeframe: Timeframe,
  decimals: number,
  count: number,
  endTimeSec: number,
  anchorPrice: number
): CandleDto[] {
  const tfSec = TIMEFRAME_SECONDS[timeframe];
  const alignedEnd = Math.floor(endTimeSec / tfSec) * tfSec;
  const volScale = Math.sqrt(tfSec / 300) * 0.0012;

  // Deterministic seed per symbol so pagination stays consistent
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) seed = (seed * 31 + symbol.charCodeAt(i)) >>> 0;

  const bars: CandleDto[] = new Array(count);
  let cursor = anchorPrice;

  // Walk backwards from latest bar so the newest bar closes cleanly at anchorPrice
  for (let i = count - 1; i >= 0; i--) {
    const barTime = alignedEnd - (count - 1 - i) * tfSec;
    const h = Math.sin((barTime / tfSec + seed) * 0.173) * 0.6 + Math.cos((barTime / tfSec) * 0.071 + seed) * 0.4;
    const step = cursor * volScale * h;
    const close = roundToDecimals(cursor, decimals);
    const open = roundToDecimals(Math.max(0.0001, cursor - step), decimals);
    const wickUp = Math.abs(cursor * volScale * (0.45 + Math.abs(Math.sin(barTime * 0.013 + seed)) * 0.7));
    const wickDown = Math.abs(cursor * volScale * (0.45 + Math.abs(Math.cos(barTime * 0.019 + seed)) * 0.7));
    const high = roundToDecimals(Math.max(open, close) + wickUp, decimals);
    const low = roundToDecimals(Math.max(0.0001, Math.min(open, close) - wickDown), decimals);
    const volume = Math.max(12, Math.round(180 + Math.abs(h) * 650));

    bars[i] = {
      time: barTime,
      open,
      high,
      low,
      close,
      volume,
      dataSource: 'simulated',
    };
    cursor = open;
  }

  return bars;
}

class MarketDataEngine {
  private symbolsByName = new Map<string, SymbolMeta>();
  private quotes = new Map<string, LiveQuote>();
  private dailyPrevCloseBySymbol = new Map<string, { prevClose: number; high24h: number; low24h: number }>();
  private formingCandles = new Map<string, CandleDto>(); // `${symbol}|${tf}`
  private latestWindowCache = new MemoryLruCache<{ candles: CandleDto[]; dataSource: string }>(120, 2_000);
  private newestTimeCache = new MemoryLruCache<number>(200, 30_000);
  private backfillInFlight = new Set<string>();
  private lastTickByProvider = new Map<string, number>();
  private binanceWs: WebSocket | null = null;
  private binanceReconnectTimer: NodeJS.Timeout | null = null;
  private biquoteTimer: NodeJS.Timeout | null = null;
  private biquotePollBusy = false;
  private lastServerlessRefreshMs = 0;
  private lastSymbolQuoteFetchMs = new Map<string, number>();
  private dailyRefSeededAtMs = 0;
  private realPrevCloseSymbols = new Set<string>();
  private simTimer: NodeJS.Timeout | null = null;
  private closedMarkets = new Set<string>();
  private started = false;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.reloadSymbols();

    // Start live Binance crypto WebSocket if enabled
    if (config.marketData.mode !== 'simulated' && config.marketData.binanceEnabled) {
      this.connectBinanceWs();
    }

    // Start live Biquote polling for Forex, Metals (XAU/USD, XAG/USD), Commodities & Indices
    if (config.marketData.mode !== 'simulated' && biquoteClient.isConfigured()) {
      void this.pollBiquoteTicks();
      void this.seedDailyReferenceCloses();
      const pollMs = Math.max(1500, config.marketData.biquotePollMs);
      this.biquoteTimer = setInterval(() => void this.pollBiquoteTicks(), pollMs);
    }

    // Synthetic ticks are ONLY permitted when MARKETDATA_PROVIDER=simulated
    if (config.marketData.mode === 'simulated') {
      this.simTimer = setInterval(() => this.emitFallbackTicks(), 1500);
    }
  }

  stop(): void {
    this.started = false;
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    if (this.biquoteTimer) {
      clearInterval(this.biquoteTimer);
      this.biquoteTimer = null;
    }
    if (this.binanceReconnectTimer) {
      clearTimeout(this.binanceReconnectTimer);
      this.binanceReconnectTimer = null;
    }
    if (this.binanceWs) {
      try {
        this.binanceWs.close();
      } catch {
        // ignore
      }
      this.binanceWs = null;
    }
  }

  async reloadSymbols(): Promise<void> {
    const res = await query<{
      id: number;
      symbol: string;
      name: string;
      exchange: string;
      asset_class: string;
      sector: string;
      price_scale: number;
      active: boolean;
    }>('SELECT id, symbol, name, exchange, asset_class, sector, price_scale, active FROM symbols WHERE active = TRUE ORDER BY id ASC');

    this.symbolsByName.clear();
    const nowSec = Math.floor(Date.now() / 1000);

    for (const row of res.rows) {
      const meta: SymbolMeta = {
        id: row.id,
        symbol: row.symbol,
        name: row.name,
        exchange: row.exchange,
        assetClass: row.asset_class,
        category: mapAssetClassToCategory(row.asset_class),
        sector: row.sector,
        decimals: row.price_scale,
        active: row.active,
      };
      this.symbolsByName.set(row.symbol, meta);

      // Only seed DEFAULT_PRICES when explicitly running in simulated mode.
      // In live mode, symbols stay without a quote ("no data") until a real provider tick arrives.
      if (config.marketData.mode === 'simulated' && !this.quotes.has(row.symbol)) {
        const base = DEFAULT_PRICES[row.symbol] ?? 100;
        const spread = spreadForSymbol(meta, base);
        this.quotes.set(row.symbol, {
          symbol: row.symbol,
          price: base,
          prevClose: roundToDecimals(base, meta.decimals),
          bid: roundToDecimals(base, meta.decimals),
          ask: roundToDecimals(base + spread, meta.decimals),
          high24h: roundToDecimals(base, meta.decimals),
          low24h: roundToDecimals(base, meta.decimals),
          volume24h: 125_000,
          dataSource: 'simulated',
          dataStatus: 'SIMULATED',
          lastTickAtSec: nowSec,
        });
      }
    }

    // Hydrate real previous daily closes from persisted 1D candles in one fast SQL query
    // so Vercel cold starts immediately have accurate TradingView-aligned daily % changes.
    await this.hydrateDailyRefsFromDb().catch(() => {});
  }

  private async hydrateDailyRefsFromDb(): Promise<void> {
    const res = await query<{
      symbol: string;
      open_time: Date;
      open: number;
      high: number;
      low: number;
      close: number;
      rn: number;
    }>(
      `SELECT s.symbol, c.open_time, c.open, c.high, c.low, c.close, c.rn
       FROM (
         SELECT symbol_id, open_time, open, high, low, close,
                ROW_NUMBER() OVER (PARTITION BY symbol_id ORDER BY open_time DESC) AS rn
         FROM candles
         WHERE timeframe = '1D' AND data_source <> 'simulated'
       ) c
       JOIN symbols s ON s.id = c.symbol_id
       WHERE c.rn <= 2`
    );

    const grouped = new Map<string, CandleDto[]>();
    for (const r of res.rows) {
      const arr = grouped.get(r.symbol) ?? [];
      arr.push({
        time: Math.floor(new Date(r.open_time).getTime() / 1000),
        open: Number(r.open),
        high: Number(r.high),
        low: Number(r.low),
        close: Number(r.close),
        volume: 0,
      });
      grouped.set(r.symbol, arr);
    }

    for (const [sym, bars] of grouped.entries()) {
      const meta = this.symbolsByName.get(sym);
      if (!meta || bars.length === 0) continue;
      bars.sort((a, b) => a.time - b.time);
      this.applyDailyRefFromCandles(meta, bars, '1D');
    }
  }

  getSymbolMeta(symbol: string): SymbolMeta | undefined {
    return this.symbolsByName.get(symbol.toUpperCase());
  }

  listInstruments(category?: string, search?: string) {
    const q = search?.trim().toLowerCase() || '';
    const cat = category && category !== 'All' ? category.toLowerCase() : '';
    const result = [];

    for (const meta of this.symbolsByName.values()) {
      if (isSymbolHiddenInLiveMode(meta.symbol)) continue;
      if (cat && meta.category.toLowerCase() !== cat) continue;
      if (
        q &&
        !meta.symbol.toLowerCase().includes(q) &&
        !meta.name.toLowerCase().includes(q) &&
        !meta.sector.toLowerCase().includes(q)
      ) {
        continue;
      }
      result.push(this.toInstrumentDto(meta));
    }
    return result;
  }

  getQuotes(symbols: string[]) {
    const out = [];
    for (const raw of symbols) {
      const meta = this.symbolsByName.get(raw.trim().toUpperCase());
      if (meta) out.push(this.toInstrumentDto(meta));
    }
    return out;
  }

  getLivePrice(symbol: string): number | null {
    const sym = symbol.trim().toUpperCase();
    if (isSymbolHiddenInLiveMode(sym)) return null;
    const q = this.quotes.get(sym);
    if (!q || !Number.isFinite(q.price) || q.price <= 0) return null;
    if (config.marketData.mode !== 'simulated' && q.dataSource === 'simulated') {
      return null;
    }
    return q.price;
  }

  /**
   * Returns a quote ONLY if it is real (non-simulated in live mode), fresh (age <= maxAgeSec),
   * and the market is not closed. Used by all alert evaluation paths.
   */
  getFreshRealQuote(
    symbol: string,
    maxAgeSec = config.marketData.alertMaxTickAgeSeconds,
    nowSec = Math.floor(Date.now() / 1000)
  ): LiveQuote | null {
    const sym = symbol.trim().toUpperCase();
    if (isSymbolHiddenInLiveMode(sym)) return null;
    const q = this.quotes.get(sym);
    if (!q || !Number.isFinite(q.price) || q.price <= 0) return null;
    if (config.marketData.mode !== 'simulated' && (q.dataSource === 'simulated' || q.dataStatus === 'SIMULATED')) {
      return null;
    }
    if (this.closedMarkets.has(sym)) return null;
    const meta = this.symbolsByName.get(sym);
    if (meta && isClosedMarketWeekendBar(nowSec, meta.category, '1m')) return null;
    if (!Number.isFinite(q.lastTickAtSec) || q.lastTickAtSec <= 0) return null;
    if (nowSec - q.lastTickAtSec > maxAgeSec) return null;
    return q;
  }

  getLastTickTimeByProvider(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [prov, tsSec] of this.lastTickByProvider.entries()) {
      out[prov] = new Date(tsSec * 1000).toISOString();
    }
    return out;
  }

  /**
   * Returns the last real (non-simulated in live mode) tick timestamp & age per provider
   * for `/health` observability.
   */
  getLastRealTickByProvider(
    nowSec = Math.floor(Date.now() / 1000)
  ): Record<string, { lastTickAt: string; ageSeconds: number }> {
    const out: Record<string, { lastTickAt: string; ageSeconds: number }> = {};
    const liveMode = config.marketData.mode !== 'simulated';
    for (const [prov, tsSec] of this.lastTickByProvider.entries()) {
      if (liveMode && prov.toLowerCase() === 'simulated') continue;
      if (!Number.isFinite(tsSec) || tsSec <= 0) continue;
      out[prov] = {
        lastTickAt: new Date(tsSec * 1000).toISOString(),
        ageSeconds: Math.max(0, nowSec - tsSec),
      };
    }
    return out;
  }

  clearCaches(): void {
    this.latestWindowCache.clear();
  }

  /**
   * Fast-path targeted refresh for 1..N active symbols (e.g. GET /quotes?symbols=GBP/JPY
   * or GET /candles?symbol=GBP/JPY). Avoids waiting on all 30 symbols or bulk 1D seeding
   * so active chart prices and candles stay sub-second accurate on serverless hosts.
   */
  async refreshQuotesForSymbols(rawSymbols: string[], maxAgeMs = 650): Promise<void> {
    if (config.marketData.mode === 'simulated' || rawSymbols.length === 0) return;
    const now = Date.now();
    const staleSymbols: SymbolMeta[] = [];

    for (const raw of rawSymbols) {
      const sym = raw.trim().toUpperCase();
      const meta = this.symbolsByName.get(sym);
      if (!meta) continue;
      const lastMs = this.lastSymbolQuoteFetchMs.get(sym) ?? 0;
      if (now - lastMs >= maxAgeMs) {
        staleSymbols.push(meta);
        this.lastSymbolQuoteFetchMs.set(sym, now);
      }
    }
    if (staleSymbols.length === 0) return;

    const tasks: Promise<void>[] = [];

    const bqTargets = staleSymbols.filter((m) => supportsBiquoteSymbol(m.symbol));
    if (biquoteClient.isConfigured() && bqTargets.length > 0) {
      tasks.push(
        (async () => {
          const ticks = await biquoteClient.fetchLatestTicks(bqTargets.map((m) => m.symbol));
          const nowSec = Math.floor(Date.now() / 1000);
          for (const t of ticks) {
            const meta = this.symbolsByName.get(t.canonicalSymbol);
            if (!meta) continue;
            if (t.marketState === 'closed') {
              this.closedMarkets.add(meta.symbol);
              continue;
            }
            this.closedMarkets.delete(meta.symbol);
            const price = effectiveBiquotePrice(t, meta.category === 'Forex');
            if (Number.isFinite(price) && price > 0) {
              this.applyBiquoteRefFields(meta, t, price);
              this.ingestTick(meta.symbol, price, 1, t.timestampSec || nowSec, 'biquote', t.bid, t.ask);
            }
          }
        })().catch(() => {})
      );

      // If any targeted Biquote symbol still lacks a real 1D prevClose, fetch just its 2 daily bars
      const missingRef = bqTargets.filter((m) => !this.realPrevCloseSymbols.has(m.symbol)).slice(0, 3);
      for (const meta of missingRef) {
        tasks.push(
          (async () => {
            const bars = await biquoteClient.fetchOhlcCandles(meta.symbol, '1D', 3, meta.decimals);
            if (bars.length > 0) {
              this.applyDailyRefFromCandles(meta, bars, '1D');
              void this.persistCandles(meta.id, '1D', bars, 'biquote', 'provider_history');
            }
          })().catch(() => {})
        );
      }
    }

    const binanceTargets = staleSymbols.filter((m) => Boolean(KESTREL_TO_BINANCE[m.symbol]));
    if (config.marketData.binanceEnabled && binanceTargets.length > 0) {
      tasks.push(
        (async () => {
          const pairList = binanceTargets.map((m) => KESTREL_TO_BINANCE[m.symbol]);
          const symbolsParam = encodeURIComponent(JSON.stringify(pairList));
          const resp = await fetch(
            `https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${symbolsParam}`,
            { signal: AbortSignal.timeout(2_500) }
          );
          if (!resp.ok) return;
          const items = (await resp.json()) as Array<{
            symbol?: string;
            lastPrice?: string;
            prevClosePrice?: string;
            openPrice?: string;
            highPrice?: string;
            lowPrice?: string;
            bidPrice?: string;
            askPrice?: string;
            volume?: string;
          }>;
          const nowSec = Math.floor(Date.now() / 1000);
          for (const item of items) {
            const kSym = item.symbol ? BINANCE_TO_KESTREL[item.symbol.toUpperCase()] : undefined;
            const p = Number(item.lastPrice);
            if (!kSym || !Number.isFinite(p) || p <= 0) continue;
            const meta = this.symbolsByName.get(kSym);
            if (!meta) continue;
            const prevClose = Number(item.openPrice) || Number(item.prevClosePrice) || p;
            const high24h = Number(item.highPrice) || p;
            const low24h = Number(item.lowPrice) || p;
            const bid = Number(item.bidPrice) || p;
            const ask = Number(item.askPrice) || p;
            const vol = Number(item.volume) || 0;
            this.realPrevCloseSymbols.add(kSym);
            this.quotes.set(kSym, {
              symbol: kSym,
              price: roundToDecimals(p, meta.decimals),
              prevClose: roundToDecimals(prevClose, meta.decimals),
              bid: roundToDecimals(bid, meta.decimals),
              ask: roundToDecimals(ask, meta.decimals),
              high24h: roundToDecimals(high24h, meta.decimals),
              low24h: roundToDecimals(low24h, meta.decimals),
              volume24h: vol,
              dataSource: 'binance',
              dataStatus: 'LIVE',
              lastTickAtSec: nowSec,
            });
            this.lastTickByProvider.set('binance', nowSec);
          }
        })().catch(() => {})
      );
    }

    if (tasks.length > 0) {
      await Promise.race([
        Promise.allSettled(tasks),
        new Promise((resolve) => setTimeout(resolve, 2_500)),
      ]);
    }
  }

  /**
   * On-demand live quote refresh for stateless serverless hosts (e.g. Vercel)
   * where background polling timers do not run between requests.
   */
  async refreshQuotesIfStale(maxAgeMs = 15_000): Promise<void> {
    const now = Date.now();
    if (now - this.lastServerlessRefreshMs < maxAgeMs) return;
    this.lastServerlessRefreshMs = now;

    const tasks: Promise<void>[] = [];

    if (biquoteClient.isConfigured()) {
      tasks.push(
        (async () => {
          const bqSymbols = [...this.symbolsByName.keys()].filter((s) => supportsBiquoteSymbol(s));
          if (bqSymbols.length === 0) return;
          const ticks = await biquoteClient.fetchLatestTicks(bqSymbols);
          const nowSec = Math.floor(Date.now() / 1000);
          for (const t of ticks) {
            const meta = this.symbolsByName.get(t.canonicalSymbol);
            if (!meta) continue;
            if (t.marketState === 'closed') {
              this.closedMarkets.add(meta.symbol);
              continue;
            }
            this.closedMarkets.delete(meta.symbol);
            const price = effectiveBiquotePrice(t, meta.category === 'Forex');
            if (Number.isFinite(price) && price > 0) {
              this.applyBiquoteRefFields(meta, t, price);
              this.ingestTick(meta.symbol, price, 1, t.timestampSec || nowSec, 'biquote', t.bid, t.ask);
              this.lastSymbolQuoteFetchMs.set(meta.symbol, now);
            }
          }
        })().catch(() => {})
      );
    }

    if (config.marketData.mode !== 'simulated' && config.marketData.binanceEnabled) {
      tasks.push(
        (async () => {
          const symbolsParam = encodeURIComponent(JSON.stringify(Object.keys(BINANCE_TO_KESTREL)));
          // Use 24hr ticker so Crypto has exact real open/prevClose, high24h, low24h, and volume24h
          const resp = await fetch(
            `https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${symbolsParam}`,
            { signal: AbortSignal.timeout(2_500) }
          );
          if (!resp.ok) return;
          const items = (await resp.json()) as Array<{
            symbol?: string;
            lastPrice?: string;
            prevClosePrice?: string;
            openPrice?: string;
            highPrice?: string;
            lowPrice?: string;
            bidPrice?: string;
            askPrice?: string;
            volume?: string;
          }>;
          const nowSec = Math.floor(Date.now() / 1000);
          for (const item of items) {
            const kSym = item.symbol ? BINANCE_TO_KESTREL[item.symbol.toUpperCase()] : undefined;
            const p = Number(item.lastPrice);
            if (!kSym || !Number.isFinite(p) || p <= 0) continue;
            const meta = this.symbolsByName.get(kSym);
            if (!meta) continue;
            const prevClose = Number(item.openPrice) || Number(item.prevClosePrice) || p;
            const high24h = Number(item.highPrice) || p;
            const low24h = Number(item.lowPrice) || p;
            const bid = Number(item.bidPrice) || p;
            const ask = Number(item.askPrice) || p;
            const vol = Number(item.volume) || 0;
            this.realPrevCloseSymbols.add(kSym);
            this.lastSymbolQuoteFetchMs.set(kSym, now);
            this.quotes.set(kSym, {
              symbol: kSym,
              price: roundToDecimals(p, meta.decimals),
              prevClose: roundToDecimals(prevClose, meta.decimals),
              bid: roundToDecimals(bid, meta.decimals),
              ask: roundToDecimals(ask, meta.decimals),
              high24h: roundToDecimals(high24h, meta.decimals),
              low24h: roundToDecimals(low24h, meta.decimals),
              volume24h: vol,
              dataSource: 'binance',
              dataStatus: 'LIVE',
              lastTickAtSec: nowSec,
            });
            this.lastTickByProvider.set('binance', nowSec);
          }
        })().catch(() => {})
      );
    }

    // Seed missing 1D daily closes in the background (or bounded 2s on cold start) so quotes never stall
    if (biquoteClient.isConfigured() && now - this.dailyRefSeededAtMs > 15 * 60_000) {
      tasks.push(this.seedDailyReferenceCloses().catch(() => {}));
    }

    if (tasks.length > 0) {
      await Promise.race([
        Promise.allSettled(tasks),
        new Promise((resolve) => setTimeout(resolve, 2_500)),
      ]);
    }
  }

  private applyBiquoteRefFields(
    meta: SymbolMeta,
    t: {
      open?: number | null;
      prevClose?: number | null;
      high24h?: number | null;
      low24h?: number | null;
      change?: number | null;
    },
    price: number
  ): void {
    const curQuote = this.quotes.get(meta.symbol);
    if (!curQuote) return;
    const derivedPrev =
      t.prevClose && t.prevClose > 0
        ? t.prevClose
        : t.open && t.open > 0
          ? t.open
          : t.change !== null && t.change !== undefined && price - t.change > 0
            ? price - t.change
            : null;
    if (derivedPrev !== null) {
      curQuote.prevClose = roundToDecimals(derivedPrev, meta.decimals);
      this.realPrevCloseSymbols.add(meta.symbol);
    } else if (!this.realPrevCloseSymbols.has(meta.symbol)) {
      // Never compute % against stale hardcoded DEFAULT_PRICES before real daily close loads
      curQuote.prevClose = roundToDecimals(price, meta.decimals);
      curQuote.high24h = roundToDecimals(price, meta.decimals);
      curQuote.low24h = roundToDecimals(price, meta.decimals);
    }
    if (t.high24h && t.high24h > 0) curQuote.high24h = roundToDecimals(t.high24h, meta.decimals);
    if (t.low24h && t.low24h > 0) curQuote.low24h = roundToDecimals(t.low24h, meta.decimals);
  }

  private async seedDailyReferenceCloses(): Promise<void> {
    this.dailyRefSeededAtMs = Date.now();
    const bqSymbols = [...this.symbolsByName.values()].filter((m) => supportsBiquoteSymbol(m.symbol));
    if (bqSymbols.length === 0) return;

    await Promise.allSettled(
      bqSymbols.map(async (meta) => {
        const bars = await biquoteClient.fetchOhlcCandles(meta.symbol, '1D', 3, meta.decimals);
        if (bars.length > 0) {
          this.applyDailyRefFromCandles(meta, bars, '1D');
          void this.persistCandles(meta.id, '1D', bars, 'biquote', 'provider_history');
        }
      })
    );
  }

  private applyDailyRefFromCandles(
    meta: SymbolMeta,
    bars: CandleDto[],
    timeframe: Timeframe
  ): void {
    // CRITICAL: Only derive daily prevClose from true 1D bars (never from 1m/5m/15m/1h intraday bars,
    // which previously overwrote prevClose with a 1-minute close or mismatched midnight bar!).
    if (timeframe !== '1D' || bars.length === 0) return;

    const latestBar = bars[bars.length - 1];
    const refPrevClose = bars.length >= 2 ? bars[bars.length - 2].close : latestBar.open;

    if (!Number.isFinite(refPrevClose) || refPrevClose <= 0) return;

    const roundedRef = roundToDecimals(refPrevClose, meta.decimals);
    this.realPrevCloseSymbols.add(meta.symbol);
    this.dailyPrevCloseBySymbol.set(meta.symbol, {
      prevClose: roundedRef,
      high24h: roundToDecimals(latestBar.high, meta.decimals),
      low24h: roundToDecimals(latestBar.low, meta.decimals),
    });
    const cur = this.quotes.get(meta.symbol);
    if (cur) {
      cur.prevClose = roundedRef;
      cur.high24h = roundToDecimals(Math.max(latestBar.high, cur.price), meta.decimals);
      cur.low24h = roundToDecimals(Math.min(latestBar.low, cur.price), meta.decimals);
    }
  }

  private alignTipWithLiveQuote(
    rows: CandleDto[],
    meta: SymbolMeta,
    timeframe: Timeframe,
    liveQuote: LiveQuote | undefined,
    tfSec: number,
    nowSec: number,
    limit: number
  ): CandleDto[] {
    if (rows.length === 0 || !liveQuote || liveQuote.price <= 0 || this.closedMarkets.has(meta.symbol)) {
      return rows;
    }
    const tipPrice = meta.category === 'Forex' ? liveQuote.bid : liveQuote.price;
    const tipBucket = Math.floor(nowSec / tfSec) * tfSec;
    if (isClosedMarketWeekendBar(tipBucket, meta.category, timeframe)) {
      return rows;
    }
    const out = rows.slice();
    const last = out[out.length - 1];
    if (tipBucket === last.time) {
      out[out.length - 1] = {
        ...last,
        high: Math.max(last.high, tipPrice),
        low: Math.min(last.low, tipPrice),
        close: tipPrice,
      };
    } else if (tipBucket > last.time && tipBucket - last.time <= tfSec * 8) {
      out.push({
        time: tipBucket,
        open: last.close,
        high: Math.max(last.close, tipPrice),
        low: Math.min(last.close, tipPrice),
        close: tipPrice,
        volume: 1,
        dataSource: liveQuote.dataSource,
      });
      if (out.length > limit) return out.slice(-limit);
    }
    return out;
  }

  getMarketStatus() {
    const nowSec = Math.floor(Date.now() / 1000);
    const binanceLast = this.lastTickByProvider.get('binance') ?? null;
    const binanceHealth: ProviderHealthView = {
      providerName: 'binance',
      status:
        !config.marketData.binanceEnabled || config.marketData.mode === 'simulated'
          ? 'DISABLED'
          : binanceLast && nowSec - binanceLast < 30
            ? 'HEALTHY'
            : 'DEGRADED',
      lastSuccessAt: binanceLast ? new Date(binanceLast * 1000).toISOString() : null,
      lastFailureAt: null,
      lastHealthCheckAt: new Date().toISOString(),
      consecutiveFailures: 0,
      nextRetryAt: null,
      errorCategory: null,
      lastHttpStatus: null,
      lastErrorSummary: null,
    };

    const twelveDataHealth: ProviderHealthView = {
      providerName: 'twelvedata',
      status: config.marketData.twelveDataApiKey ? 'HEALTHY' : 'DISABLED',
      lastSuccessAt: this.lastTickByProvider.has('twelvedata')
        ? new Date(this.lastTickByProvider.get('twelvedata')! * 1000).toISOString()
        : null,
      lastFailureAt: null,
      lastHealthCheckAt: new Date().toISOString(),
      consecutiveFailures: 0,
      nextRetryAt: null,
      errorCategory: null,
      lastHttpStatus: null,
      lastErrorSummary: null,
    };

    return {
      provider: config.marketData.mode,
      redisAvailable: false,
      redisCircuitState: 'IN_MEMORY',
      twelveDataConfigured: Boolean(config.marketData.twelveDataApiKey),
      twelveDataCircuitState: config.marketData.twelveDataApiKey ? 'CLOSED' : 'DISABLED',
      twelveDataMinuteCreditsUsed: 0,
      twelveDataDailyCreditsUsed: 0,
      unsupportedSymbols:
        config.marketData.mode !== 'simulated' ? [...HIDDEN_NO_LIVE_SOURCE_SYMBOLS] : [],
      supportedSymbols: [...this.symbolsByName.keys()].filter(
        (sym) => !isSymbolHiddenInLiveMode(sym)
      ),
      providers: {
        binance: binanceHealth,
        biquote: biquoteClient.getHealth(),
        twelvedata: twelveDataHealth,
      },
    };
  }

  private async pollBiquoteTicks(): Promise<void> {
    if (this.biquotePollBusy || !this.started) return;
    this.biquotePollBusy = true;
    try {
      const bqSymbols = [...this.symbolsByName.keys()].filter((s) => supportsBiquoteSymbol(s));
      if (bqSymbols.length === 0) return;
      const ticks = await biquoteClient.fetchLatestTicks(bqSymbols);
      const nowSec = Math.floor(Date.now() / 1000);
      for (const t of ticks) {
        const meta = this.symbolsByName.get(t.canonicalSymbol);
        if (!meta) continue;
        if (t.marketState === 'closed') {
          this.closedMarkets.add(meta.symbol);
          continue;
        }
        this.closedMarkets.delete(meta.symbol);
        const preferBid = meta.category === 'Forex';
        const price = effectiveBiquotePrice(t, preferBid);
        if (!Number.isFinite(price) || price <= 0) continue;
        this.applyBiquoteRefFields(meta, t, price);
        const prev = this.quotes.get(meta.symbol);
        const rounded = roundToDecimals(price, meta.decimals);
        // Avoid emitting redundant unchanged ticks when price & bid/ask haven't moved
        if (prev && prev.dataSource === 'biquote' && prev.price === rounded && nowSec - prev.lastTickAtSec < 15) {
          continue;
        }
        this.ingestTick(meta.symbol, rounded, 1, t.timestampSec || nowSec, 'biquote', t.bid, t.ask);
      }
    } catch {
      // non-fatal poll failure
    } finally {
      this.biquotePollBusy = false;
    }
  }

  private toInstrumentDto(meta: SymbolMeta, nowSec = Math.floor(Date.now() / 1000)) {
    const isLiveMode = config.marketData.mode !== 'simulated';
    const q = this.quotes.get(meta.symbol);
    const hiddenNoSource = isSymbolHiddenInLiveMode(meta.symbol);
    const hasRealQuote =
      Boolean(q) &&
      Number.isFinite(q!.price) &&
      q!.price > 0 &&
      (!isLiveMode || q!.dataSource !== 'simulated');

    // Never present DEFAULT_PRICES as a market price in live mode: return explicit "no data" with null prices
    if (isLiveMode && (hiddenNoSource || !hasRealQuote)) {
      return {
        symbol: meta.symbol,
        name: meta.name,
        exchange: meta.exchange,
        category: meta.category,
        price: null as unknown as number,
        prevClose: null as unknown as number,
        change: null as unknown as number,
        changePercent: null as unknown as number,
        high24h: null as unknown as number,
        low24h: null as unknown as number,
        high52w: null as unknown as number,
        low52w: null as unknown as number,
        bid: null as unknown as number,
        ask: null as unknown as number,
        spread: '—',
        volume24h: 0,
        volumeLabel: '—',
        avgVolume: 0,
        marketCap: undefined,
        marketCapLabel: '—',
        rsi14: null as unknown as number,
        macd: 0,
        ema20: null as unknown as number,
        ema50: null as unknown as number,
        sma200: null as unknown as number,
        maSignal: 'Neutral' as const,
        signal: 'Neutral' as const,
        status: 'Unavailable' as const,
        sector: meta.sector,
        sectorOrBase: meta.sector,
        sparkline: [],
        decimals: meta.decimals,
        dataSource: 'unavailable',
        dataStatus: 'NO_DATA' as const,
        dataState: 'NO_DATA' as const,
        providerName: 'none',
        lastUpdatedAt: null,
        lastTickAt: null,
        quoteAgeSeconds: null,
        noData: true,
      };
    }

    const price = q ? q.price : DEFAULT_PRICES[meta.symbol] ?? 100;
    const prevClose = q?.prevClose ?? price;
    const change = roundToDecimals(price - prevClose, meta.decimals);
    const changePercent = prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(2)) : 0;
    const spread = spreadForSymbol(meta, price);
    const bid = q?.bid ?? price;
    const ask = q?.ask ?? roundToDecimals(price + spread, meta.decimals);
    const pipLabel =
      meta.category === 'Forex'
        ? `${((ask - bid) / (meta.decimals === 3 ? 0.01 : 0.0001)).toFixed(1)} pips`
        : `${(ask - bid).toFixed(meta.decimals)}`;

    const rsi14 = Number(Math.max(15, Math.min(85, 50 + changePercent * 6.5)).toFixed(1));
    const maSignal: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell' =
      changePercent >= 1.2
        ? 'Strong Buy'
        : changePercent >= 0.25
          ? 'Buy'
          : changePercent <= -1.2
            ? 'Strong Sell'
            : changePercent <= -0.25
              ? 'Sell'
              : 'Neutral';
    const vol24 = q?.volume24h ?? 0;
    const volumeLabel =
      vol24 >= 1_000_000_000
        ? `${(vol24 / 1_000_000_000).toFixed(2)}B`
        : vol24 >= 1_000_000
          ? `${(vol24 / 1_000_000).toFixed(2)}M`
          : vol24 >= 1_000
            ? `${(vol24 / 1_000).toFixed(1)}K`
            : String(Math.round(vol24));

    const quoteAgeSeconds = q ? Math.max(0, nowSec - q.lastTickAtSec) : null;
    const isClosed =
      this.closedMarkets.has(meta.symbol) ||
      (isLiveMode && isClosedMarketWeekendBar(nowSec, meta.category, '1m'));
    const isStale =
      isLiveMode && !isClosed && quoteAgeSeconds !== null && quoteAgeSeconds > STALE_QUOTE_THRESHOLD_SEC;

    const effectiveStatus: 'Open' | 'Closed' | '24/7' = isClosed
      ? 'Closed'
      : meta.category === 'Crypto'
        ? '24/7'
        : 'Open';
    const effectiveDataStatus: 'LIVE' | 'STALE' | 'CLOSED' | 'SIMULATED' = !isLiveMode
      ? 'SIMULATED'
      : isClosed
        ? 'CLOSED'
        : isStale
          ? 'STALE'
          : 'LIVE';
    const lastTickIso = q ? new Date(q.lastTickAtSec * 1000).toISOString() : null;

    return {
      symbol: meta.symbol,
      name: meta.name,
      exchange: meta.exchange,
      category: meta.category,
      price,
      prevClose,
      change,
      changePercent,
      high24h: q?.high24h ?? price,
      low24h: q?.low24h ?? price,
      high52w: roundToDecimals(price * 1.18, meta.decimals),
      low52w: roundToDecimals(price * 0.82, meta.decimals),
      bid,
      ask,
      spread: pipLabel,
      volume24h: vol24,
      volumeLabel,
      avgVolume: 150_000,
      marketCap: undefined,
      marketCapLabel: '—',
      rsi14,
      macd: 0,
      ema20: price,
      ema50: price,
      sma200: price,
      maSignal,
      signal: maSignal,
      status: effectiveStatus,
      sector: meta.sector,
      sectorOrBase: meta.sector,
      sparkline: [prevClose, roundToDecimals((prevClose + price) / 2, meta.decimals), price],
      decimals: meta.decimals,
      dataSource: q?.dataSource ?? (isLiveMode ? 'unavailable' : 'simulated'),
      dataStatus: effectiveDataStatus,
      dataState: effectiveDataStatus,
      providerName: q?.dataSource ?? (isLiveMode ? 'none' : 'simulated'),
      lastUpdatedAt: lastTickIso,
      lastTickAt: lastTickIso,
      quoteAgeSeconds,
      noData: false,
    };
  }

  private connectBinanceWs(): void {
    const streams = Object.keys(BINANCE_TO_KESTREL)
      .map((s) => `${s.toLowerCase()}@trade`)
      .join('/');
    const url = `wss://stream.binance.com:9443/stream?streams=${streams}`;

    try {
      const ws = new WebSocket(url);
      this.binanceWs = ws;

      ws.on('message', (raw) => {
        try {
          const parsed = JSON.parse(String(raw)) as {
            data?: { s?: string; p?: string; q?: string; T?: number };
          };
          const d = parsed.data;
          if (!d?.s || !d.p) return;
          const kestrelSym = BINANCE_TO_KESTREL[d.s.toUpperCase()];
          if (!kestrelSym) return;
          const price = Number(d.p);
          if (!Number.isFinite(price) || price <= 0) return;
          const vol = Number(d.q) || 1;
          const timeSec = d.T ? Math.floor(d.T / 1000) : Math.floor(Date.now() / 1000);
          this.ingestTick(kestrelSym, price, vol, timeSec, 'binance');
        } catch {
          // ignore malformed WS frames
        }
      });

      ws.on('close', () => {
        if (!this.started) return;
        this.binanceReconnectTimer = setTimeout(() => this.connectBinanceWs(), 5_000);
      });

      ws.on('error', () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      });
    } catch {
      if (this.started) {
        this.binanceReconnectTimer = setTimeout(() => this.connectBinanceWs(), 10_000);
      }
    }
  }

  /**
   * Emits synthetic fallback ticks ONLY when MARKETDATA_PROVIDER=simulated.
   * In live mode this is a strict no-op and returns 0.
   */
  emitFallbackTicks(modeOverride?: string): number {
    const mode = (modeOverride ?? config.marketData.mode).toLowerCase();
    if (mode !== 'simulated') {
      return 0;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    let emitted = 0;
    for (const meta of this.symbolsByName.values()) {
      const q = this.quotes.get(meta.symbol);
      if (!q) continue;
      // Do not fabricate ticks for closed markets
      if (this.closedMarkets.has(meta.symbol)) continue;
      // Skip symbols receiving fresh live Binance or Biquote ticks
      if ((q.dataSource === 'binance' || q.dataSource === 'biquote') && nowSec - q.lastTickAtSec < 20) {
        continue;
      }

      const drift = (Math.random() - 0.5) * q.price * 0.00025;
      const nextPrice = roundToDecimals(Math.max(0.0001, q.price + drift), meta.decimals);
      this.ingestTick(meta.symbol, nextPrice, 1, nowSec, 'simulated');
      emitted += 1;
    }
    return emitted;
  }

  ingestTick(
    symbol: string,
    price: number,
    volume: number,
    timeSec: number,
    provider: string,
    explicitBid?: number,
    explicitAsk?: number
  ): void {
    // Hard guard: never ingest simulated ticks when running in live mode
    if (config.marketData.mode !== 'simulated' && provider.toLowerCase() === 'simulated') {
      return;
    }
    if (isSymbolHiddenInLiveMode(symbol)) {
      return;
    }
    const meta = this.symbolsByName.get(symbol);
    if (!meta) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const rounded = roundToDecimals(price, meta.decimals);
    const spread = spreadForSymbol(meta, rounded);
    const bid = explicitBid && explicitBid > 0 ? roundToDecimals(explicitBid, meta.decimals) : rounded;
    const ask =
      explicitAsk && explicitAsk >= bid
        ? roundToDecimals(explicitAsk, meta.decimals)
        : roundToDecimals(rounded + spread, meta.decimals);

    const prev = this.quotes.get(symbol);
    const dailyRef = this.dailyPrevCloseBySymbol.get(symbol);
    const hasRealRef = this.realPrevCloseSymbols.has(symbol);
    const switchingFromSeed =
      prev && (provider === 'binance' || provider === 'biquote') && !hasRealRef && prev.dataSource !== provider;
    const resolvedPrevClose =
      dailyRef?.prevClose ?? (switchingFromSeed ? rounded : (prev?.prevClose ?? rounded));
    const resolvedHigh = dailyRef
      ? Math.max(dailyRef.high24h, prev ? prev.high24h : rounded, rounded)
      : switchingFromSeed
        ? rounded
        : prev
          ? Math.max(prev.high24h, rounded)
          : rounded;
    const resolvedLow = dailyRef
      ? Math.min(dailyRef.low24h, prev && prev.low24h > 0 ? prev.low24h : rounded, rounded)
      : switchingFromSeed
        ? rounded
        : prev && prev.low24h > 0
          ? Math.min(prev.low24h, rounded)
          : rounded;

    const updated: LiveQuote = {
      symbol,
      price: rounded,
      prevClose: resolvedPrevClose,
      bid,
      ask,
      high24h: resolvedHigh,
      low24h: resolvedLow,
      volume24h: (prev?.volume24h ?? 0) + Math.max(1, volume),
      dataSource: provider,
      dataStatus: provider === 'binance' || provider === 'biquote' ? 'LIVE' : 'SIMULATED',
      lastTickAtSec: nowSec,
    };
    this.quotes.set(symbol, updated);
    const prevProvTs = this.lastTickByProvider.get(provider) ?? 0;
    if (nowSec > prevProvTs) {
      this.lastTickByProvider.set(provider, nowSec);
    }

    eventBus.emitTick({
      symbol,
      price: rounded,
      bid,
      ask,
      volume: Math.max(1, volume),
      time: timeSec,
      receivedTime: nowSec,
      provider,
      tickType: 'TRADE',
    });

    // Update forming candles across active timeframes and fan out
    for (const tf of VALID_TIMEFRAMES) {
      const key = `${symbol}|${tf}`;
      const existing = this.formingCandles.get(key);
      if (!existing) continue;
      const bucket = getBucketStartSeconds(timeSec, tf);
      if (bucket < existing.time) continue;

      if (bucket === existing.time) {
        existing.high = Math.max(existing.high, rounded);
        existing.low = Math.min(existing.low, rounded);
        existing.close = rounded;
        existing.volume = Number((existing.volume + Math.max(1, volume)).toFixed(4));
        eventBus.emitCandle({ symbol, timeframe: tf, candle: { ...existing }, closed: false });
      } else {
        // Close previous candle (partial tick-built bar: never overwrites a complete provider bar)
        eventBus.emitCandle({ symbol, timeframe: tf, candle: { ...existing }, closed: true });
        void this.persistCandles(meta.id, tf, [existing], provider, 'tick_aggregated');
        const nextBar: CandleDto = {
          time: bucket,
          open: existing.close,
          high: Math.max(existing.close, rounded),
          low: Math.min(existing.close, rounded),
          close: rounded,
          volume: Math.max(1, volume),
          dataSource: provider,
        };
        this.formingCandles.set(key, nextBar);
        this.latestWindowCache.delete(`${symbol}|${tf}`);
        eventBus.emitCandle({ symbol, timeframe: tf, candle: { ...nextBar }, closed: false });
      }
    }
  }

  /**
   * Serves candles from PostgreSQL + in-memory cache with strict server-side plan limit enforcement,
   * `before` cursor pagination, and automatic live provider fetch / backfill.
   */
  async getCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    limit: number;
    before?: number;
    from?: number;
    to?: number;
    maxHistoryBars: number;
  }): Promise<{
    candles: CandleDto[];
    cacheHit: boolean;
    backfillStatus: 'NONE' | 'PENDING' | 'PARTIAL';
    historyLimitReached: boolean;
    dataSource: string;
    stale: boolean;
    quoteAgeSeconds: number | null;
  }> {
    const meta = this.symbolsByName.get(params.symbol.toUpperCase());
    if (!meta || isSymbolHiddenInLiveMode(meta.symbol)) {
      return {
        candles: [],
        cacheHit: false,
        backfillStatus: 'NONE',
        historyLimitReached: false,
        dataSource: 'unavailable',
        stale: true,
        quoteAgeSeconds: null,
      };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const liveQuote = this.quotes.get(meta.symbol);
    const quoteAgeSeconds = liveQuote ? Math.max(0, nowSec - liveQuote.lastTickAtSec) : null;
    const isStale =
      this.closedMarkets.has(meta.symbol) ||
      quoteAgeSeconds === null ||
      quoteAgeSeconds > STALE_QUOTE_THRESHOLD_SEC;

    const limit = Math.max(1, Math.min(params.limit, 1000, params.maxHistoryBars));
    const isLatestWindow = params.before === undefined && params.from === undefined && params.to === undefined;
    const cacheKey = `${meta.symbol}|${params.timeframe}`;

    const tfSec = TIMEFRAME_SECONDS[params.timeframe];

    if (isLatestWindow && limit <= 500) {
      const cached = this.latestWindowCache.get(cacheKey);
      if (cached && cached.candles.length > 0) {
        const sliced = cached.candles.slice(-limit).map((c) => ({ ...c }));
        const aligned = this.alignTipWithLiveQuote(sliced, meta, params.timeframe, liveQuote, tfSec, nowSec, limit);
        return {
          candles: aligned,
          cacheHit: true,
          backfillStatus: 'NONE',
          historyLimitReached: false,
          dataSource: cached.dataSource,
          stale: isStale,
          quoteAgeSeconds,
        };
      }
    }

    // Enforce server-side maxHistoryBars boundary (e.g. 5,000 bars for FREE plan) even on raw URLs.
    // Cache newestTimeSec for 30s per (symbol, timeframe) so scroll-left pagination skips a DB round-trip.
    let newestTimeSec = this.newestTimeCache.get(cacheKey);
    if (newestTimeSec === undefined) {
      const newestRes = await query<{ open_time: Date }>(
        `SELECT open_time FROM candles WHERE symbol_id = $1 AND timeframe = $2 ORDER BY open_time DESC LIMIT 1`,
        [meta.id, params.timeframe]
      );
      newestTimeSec = newestRes.rows[0]
        ? Math.floor(new Date(newestRes.rows[0].open_time).getTime() / 1000)
        : nowSec;
      this.newestTimeCache.set(cacheKey, newestTimeSec);
    }
    const earliestAllowedSec = newestTimeSec - params.maxHistoryBars * tfSec;

    if (
      (params.before !== undefined && params.before <= earliestAllowedSec) ||
      (params.to !== undefined && params.to < earliestAllowedSec)
    ) {
      return {
        candles: [],
        cacheHit: false,
        backfillStatus: 'NONE',
        historyLimitReached: true,
        dataSource: 'cached',
        stale: isStale,
        quoteAgeSeconds,
      };
    }

    // Query PostgreSQL (and strip any legacy weekend bars for non-Crypto assets)
    let rows = filterClosedMarketWeekendBars(
      await this.queryStoredCandles(meta.id, params.timeframe, limit, {
        before: params.before,
        from: params.from ? Math.max(params.from, earliestAllowedSec) : earliestAllowedSec,
        to: params.to,
      }),
      meta.category,
      params.timeframe
    );

    // Determine if latest stored bars are stale (behind current candle bucket)
    const lastStoredTimeSec = rows.length > 0 ? rows[rows.length - 1].time : 0;
    const currentBucketSec = Math.floor(nowSec / tfSec) * tfSec;
    const isCurrentlyWeekendClosed = isClosedMarketWeekendBar(nowSec, meta.category, params.timeframe);
    const latestStoredIsStale =
      isLatestWindow &&
      config.marketData.mode !== 'simulated' &&
      !this.closedMarkets.has(meta.symbol) &&
      !isCurrentlyWeekendClosed &&
      (rows.length === 0 || lastStoredTimeSec < currentBucketSec);

    let dataSource = rows[rows.length - 1]?.dataSource ?? 'cached';
    if (rows.length === 0 || latestStoredIsStale) {
      // Smart delta fetch: when only a few bars are missing, fetch just the delta instead of 300 bars
      const missingBars =
        rows.length > 0 && lastStoredTimeSec > 0
          ? Math.ceil((nowSec - lastStoredTimeSec) / tfSec) + 6
          : limit;
      const fetchLimit =
        rows.length === 0
          ? limit
          : Math.min(limit, Math.max(12, Math.min(300, missingBars)));
      const fetched = filterClosedMarketWeekendBars(
        await this.fetchExternalCandles(meta, params.timeframe, fetchLimit, params.before),
        meta.category,
        params.timeframe
      );
      if (fetched.length > 0) {
        const providerSrc = fetched[0].dataSource || 'live';
        await this.persistCandles(meta.id, params.timeframe, fetched, providerSrc, 'provider_history');
        if (rows.length === 0) {
          rows = fetched.filter((c) => c.time >= earliestAllowedSec).slice(-limit);
        } else {
          // Merge freshly fetched bars with existing stored bars cleanly by timestamp
          const mergedByTime = new Map<number, CandleDto>();
          for (const c of rows) mergedByTime.set(c.time, c);
          for (const c of fetched) {
            if (c.time >= earliestAllowedSec) mergedByTime.set(c.time, c);
          }
          rows = [...mergedByTime.values()]
            .sort((a, b) => a.time - b.time)
            .slice(-limit);
        }
        dataSource = providerSrc;
      }
    }

    // Derive true daily prevClose / high24h / low24h ONLY from real 1D bars so Watchlist % matches TradingView
    if (isLatestWindow && rows.length > 0 && dataSource !== 'simulated' && params.timeframe === '1D') {
      this.applyDailyRefFromCandles(meta, rows, '1D');
    }

    // Align forming tip candle with current live quote so chart last bar matches Sell/Buy price
    if (isLatestWindow && rows.length > 0) {
      rows = this.alignTipWithLiveQuote(rows, meta, params.timeframe, liveQuote, tfSec, nowSec, limit);
    }

    // Seed forming candle for live WS updates
    if (isLatestWindow && rows.length > 0) {
      const last = rows[rows.length - 1];
      this.formingCandles.set(cacheKey, { ...last });
      this.latestWindowCache.set(cacheKey, { candles: rows, dataSource });
      this.newestTimeCache.set(cacheKey, last.time);
      // Trigger low-priority background backfill for Binance crypto up to 5000 bars (only on persistent server)
      if (process.env.VERCEL !== '1' && KESTREL_TO_BINANCE[meta.symbol] && rows.length < 1500) {
        void this.backfillBinanceInBackground(meta, params.timeframe);
      }
    }

    return {
      candles: rows,
      cacheHit: false,
      backfillStatus: 'NONE',
      historyLimitReached: false,
      dataSource,
      stale: isStale,
      quoteAgeSeconds,
    };
  }

  private async queryStoredCandles(
    symbolId: number,
    timeframe: Timeframe,
    limit: number,
    bounds: { before?: number; from?: number; to?: number }
  ): Promise<CandleDto[]> {
    const conds = ['symbol_id = $1', 'timeframe = $2'];
    if (config.marketData.mode !== 'simulated') {
      conds.push(`data_source <> 'simulated'`);
    }
    const args: unknown[] = [symbolId, timeframe];
    let idx = 3;

    if (bounds.before !== undefined) {
      conds.push(`open_time < to_timestamp($${idx++})`);
      args.push(bounds.before);
    }
    if (bounds.from !== undefined) {
      conds.push(`open_time >= to_timestamp($${idx++})`);
      args.push(bounds.from);
    }
    if (bounds.to !== undefined) {
      conds.push(`open_time <= to_timestamp($${idx++})`);
      args.push(bounds.to);
    }
    args.push(limit);

    const res = await query<{
      open_time: Date;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      data_source: string;
    }>(
      `SELECT open_time, open, high, low, close, volume, data_source
       FROM candles
       WHERE ${conds.join(' AND ')}
       ORDER BY open_time DESC
       LIMIT $${idx}`,
      args
    );

    return res.rows.reverse().map((r) => ({
      time: Math.floor(new Date(r.open_time).getTime() / 1000),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume),
      dataSource: r.data_source,
    }));
  }

  private async fetchExternalCandles(
    meta: SymbolMeta,
    timeframe: Timeframe,
    limit: number,
    beforeSec?: number
  ): Promise<CandleDto[]> {
    // 1. Live Binance REST klines for Crypto (free, no API key needed!)
    const binanceSym = KESTREL_TO_BINANCE[meta.symbol];
    if (binanceSym && config.marketData.mode !== 'simulated' && config.marketData.binanceEnabled) {
      try {
        const nativeBinanceInterval = BINANCE_INTERVAL[timeframe];
        const resampleCfg = !nativeBinanceInterval ? BINANCE_RESAMPLE_SOURCE[timeframe] : undefined;
        const fetchInterval =
          nativeBinanceInterval ??
          (resampleCfg ? BINANCE_INTERVAL[resampleCfg.sourceTf] : undefined);
        if (fetchInterval) {
          const requestedCount = resampleCfg
            ? Math.min(1000, Math.max(100, limit * resampleCfg.factor))
            : Math.min(1000, Math.max(50, limit));
          const qs = new URLSearchParams({
            symbol: binanceSym,
            interval: fetchInterval,
            limit: String(requestedCount),
          });
          if (beforeSec !== undefined) {
            qs.set('endTime', String(beforeSec * 1000 - 1));
          }
          const resp = await fetch(`https://data-api.binance.vision/api/v3/klines?${qs.toString()}`, {
            signal: AbortSignal.timeout(8_000),
          });
          if (resp.ok) {
            const raw = (await resp.json()) as unknown[][];
            if (Array.isArray(raw) && raw.length > 0) {
              const parsed: CandleDto[] = raw.map((k) => ({
                time: Math.floor(Number(k[0]) / 1000),
                open: roundToDecimals(Number(k[1]), meta.decimals),
                high: roundToDecimals(Number(k[2]), meta.decimals),
                low: roundToDecimals(Number(k[3]), meta.decimals),
                close: roundToDecimals(Number(k[4]), meta.decimals),
                volume: Number(k[5]) || 0,
                dataSource: 'binance',
              }));
              return resampleCfg
                ? resampleCandles(parsed, timeframe, meta.decimals).slice(-limit)
                : parsed;
            }
          }
        }
      } catch {
        // fall through to fallback
      }
    }

    // 1b. Live keyless Biquote OHLC for Forex, Gold/Silver, Commodities & Indices
    // Request extra raw bars so stripping closed Sat/Sun weekend bars still yields a full trading window
    if (beforeSec === undefined && biquoteClient.isConfigured() && supportsBiquoteSymbol(meta.symbol)) {
      const bqResample = BIQUOTE_RESAMPLE_SOURCE[timeframe];
      const fetchTf = bqResample ? bqResample.sourceTf : timeframe;
      const multiplier = bqResample ? bqResample.factor : 1;
      const requestedRaw = Math.min(1000, Math.max(100, Math.ceil(limit * multiplier * 1.45)));
      const rawBqBars = filterClosedMarketWeekendBars(
        await biquoteClient.fetchOhlcCandles(meta.symbol, fetchTf, requestedRaw, meta.decimals),
        meta.category,
        fetchTf
      );
      if (rawBqBars.length > 0) {
        const outBars = bqResample
          ? resampleCandles(rawBqBars, timeframe, meta.decimals)
          : rawBqBars;
        return outBars.slice(-limit);
      }
    }

    // 2. Live Twelve Data REST OHLC if API key is configured
    if (config.marketData.twelveDataApiKey && config.marketData.mode !== 'simulated') {
      try {
        const nativeTdInterval = TWELVEDATA_INTERVAL[timeframe];
        const tdResample = !nativeTdInterval ? TWELVEDATA_RESAMPLE_SOURCE[timeframe] : undefined;
        const fetchTdInterval =
          nativeTdInterval ?? (tdResample ? TWELVEDATA_INTERVAL[tdResample.sourceTf] : undefined);
        if (fetchTdInterval) {
          const requestedCount = tdResample
            ? Math.min(500, Math.max(100, limit * tdResample.factor))
            : Math.min(500, Math.max(50, limit));
          const qs = new URLSearchParams({
            symbol: meta.symbol,
            interval: fetchTdInterval,
            outputsize: String(requestedCount),
            apikey: config.marketData.twelveDataApiKey,
          });
          if (beforeSec !== undefined) {
            qs.set('end_date', new Date(beforeSec * 1000).toISOString().replace('T', ' ').slice(0, 19));
          }
          const resp = await fetch(`https://api.twelvedata.com/time_series?${qs.toString()}`, {
            signal: AbortSignal.timeout(8_000),
          });
          if (resp.ok) {
            const body = (await resp.json()) as {
              values?: Array<{ datetime: string; open: string; high: string; low: string; close: string; volume?: string }>;
            };
            if (Array.isArray(body.values) && body.values.length > 0) {
              const parsed: CandleDto[] = body.values.reverse().map((v) => ({
                time: Math.floor(new Date(v.datetime.replace(' ', 'T') + 'Z').getTime() / 1000),
                open: roundToDecimals(Number(v.open), meta.decimals),
                high: roundToDecimals(Number(v.high), meta.decimals),
                low: roundToDecimals(Number(v.low), meta.decimals),
                close: roundToDecimals(Number(v.close), meta.decimals),
                volume: Number(v.volume) || 0,
                dataSource: 'twelvedata',
              }));
              return tdResample
                ? resampleCandles(parsed, timeframe, meta.decimals).slice(-limit)
                : parsed;
            }
          }
        }
      } catch {
        // fall through to realistic fallback
      }
    }

    // 3. Only generate synthetic fallback candles when explicitly running in simulated mode.
    // In live mode, never fabricate fake sine-wave candles on scroll-left or provider gaps.
    if (config.marketData.mode !== 'simulated') {
      return [];
    }
    const anchorPrice = this.quotes.get(meta.symbol)?.price ?? DEFAULT_PRICES[meta.symbol] ?? 100;
    const endSec =
      beforeSec !== undefined
        ? beforeSec - TIMEFRAME_SECONDS[timeframe]
        : Math.floor(Date.now() / 1000);
    return generateRealisticCandles(meta.symbol, timeframe, meta.decimals, Math.min(500, limit), endSec, anchorPrice);
  }

  private async backfillBinanceInBackground(meta: SymbolMeta, timeframe: Timeframe): Promise<void> {
    const key = `${meta.symbol}|${timeframe}`;
    if (this.backfillInFlight.has(key)) return;
    this.backfillInFlight.add(key);
    try {
      const oldestRes = await query<{ open_time: Date }>(
        `SELECT open_time FROM candles WHERE symbol_id = $1 AND timeframe = $2 ORDER BY open_time ASC LIMIT 1`,
        [meta.id, timeframe]
      );
      let cursorBefore = oldestRes.rows[0]
        ? Math.floor(new Date(oldestRes.rows[0].open_time).getTime() / 1000)
        : Math.floor(Date.now() / 1000);

      for (let page = 0; page < 4; page++) {
        const batch = await this.fetchExternalCandles(meta, timeframe, 1000, cursorBefore);
        if (batch.length === 0) break;
        await this.persistCandles(meta.id, timeframe, batch, 'binance', 'provider_history');
        cursorBefore = batch[0].time;
        eventBus.emitCandlesRefreshed({
          symbol: meta.symbol,
          timeframe,
          count: batch.length,
          dataSource: 'binance',
        });
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch {
      // non-fatal background backfill error
    } finally {
      this.backfillInFlight.delete(key);
    }
  }

  private async persistCandles(
    symbolId: number,
    timeframe: Timeframe,
    candles: CandleDto[],
    dataSource: string,
    origin: CandlePersistOrigin = 'provider_history'
  ): Promise<void> {
    await persistCandlesWithQuery(
      (sql, args) => query(sql, args),
      symbolId,
      timeframe,
      candles,
      dataSource,
      origin
    ).catch(() => {});
  }
}

export { MarketDataEngine };
export const marketDataEngine = new MarketDataEngine();
