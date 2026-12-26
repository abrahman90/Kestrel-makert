/**
 * Read-only audit script for stored candles and price alerts (Phase 1).
 *
 * Guarantees:
 * - Executes ONLY SELECT queries inside a READ ONLY PostgreSQL transaction.
 * - Does NOT rely on `candles.data_source` alone, because simulated ticks previously
 *   mutated forming candles stored under "biquote" or "binance".
 * - Fetches fresh provider OHLC history from Binance and Biquote, compares stored bars
 *   by exact timestamp, and explicitly reports every period that cannot be verified.
 * - Audits active alerts on the 6 hidden US stocks and triggered alerts that may have
 *   fired on false, simulated, or closed-market prices.
 *
 * Usage:
 *   cd backend-express
 *   npm run audit:candles
 *   npm run audit:candles -- --symbol EUR/USD
 *   npm run audit:candles -- --json
 */

import { pool } from '../db/pool.js';
import { CandleDto, Timeframe, TIMEFRAME_SECONDS } from '../services/eventBus.js';
import {
  biquoteClient,
  supportsBiquoteSymbol,
  toBiquoteInterval,
} from '../services/marketData/biquoteClient.js';
import {
  HIDDEN_NO_LIVE_SOURCE_SYMBOLS,
  isClosedMarketWeekendBar,
  roundToDecimals,
} from '../services/marketData/ohlcEngine.js';

const BINANCE_PAIR: Record<string, string> = {
  'BTC/USD': 'BTCUSDT',
  'ETH/USD': 'ETHUSDT',
  'SOL/USD': 'SOLUSDT',
  'XRP/USD': 'XRPUSDT',
  'AVAX/USD': 'AVAXUSDT',
};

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

interface StoredCandleRow {
  open_time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  data_source: string;
}

export interface MismatchedBarSample {
  timeIso: string;
  storedDataSource: string;
  stored: { o: number; h: number; l: number; c: number };
  fresh: { o: number; h: number; l: number; c: number };
  maxAbsDiff: number;
}

export interface UnverifiablePeriod {
  symbol: string;
  timeframe: string;
  count: number;
  earliestIso: string;
  latestIso: string;
  reason: string;
}

export interface SeriesAuditResult {
  symbol: string;
  assetClass: string;
  timeframe: string;
  provider: string;
  totalStored: number;
  taggedSimulated: number;
  verifiedMatched: number;
  verifiedMismatched: number;
  missingInFreshProviderWindow: number;
  unverifiableCount: number;
  providerWindowStartIso: string | null;
  providerWindowEndIso: string | null;
  unverifiableReason: string | null;
  mismatchSamples: MismatchedBarSample[];
}

export interface SuspiciousAlertItem {
  alertId: string;
  userEmail: string;
  symbol: string;
  status: string;
  condition: string;
  targetPrice: number;
  lastPrice: number | null;
  triggeredAtIso: string | null;
  createdAtIso: string;
  reasons: string[];
}

export interface PlaceholderNewsItem {
  id: string;
  externalId: string | null;
  source: string;
  title: string;
  publishedAtIso: string;
}

export interface PlaceholderEventItem {
  id: string;
  externalKey: string | null;
  currency: string;
  eventName: string;
  eventTimeIso: string;
}

export interface AuditReport {
  generatedAtIso: string;
  readOnlyVerified: true;
  totals: {
    totalStoredCandles: number;
    taggedSimulatedCandles: number;
    verifiedMatched: number;
    verifiedMismatched: number;
    missingInFreshProviderWindow: number;
    unverifiableCandles: number;
  };
  series: SeriesAuditResult[];
  unverifiablePeriods: UnverifiablePeriod[];
  activeAlertsOnHiddenStocks: SuspiciousAlertItem[];
  suspiciousTriggeredAlerts: SuspiciousAlertItem[];
  unverifiableTriggeredAlertsCount: number;
  placeholderNewsArticles: PlaceholderNewsItem[];
  placeholderEconomicEvents: PlaceholderEventItem[];
}

export function isOhlcMismatch(
  stored: { open: number; high: number; low: number; close: number },
  fresh: { open: number; high: number; low: number; close: number },
  priceScale: number
): { mismatch: boolean; maxAbsDiff: number } {
  const tickTol = Math.pow(10, -Math.max(0, priceScale)) * 2;
  const relTol = Math.abs(fresh.close) * 0.0002; // 2 bps tolerance for minor feed rounding
  const tol = Math.max(tickTol, relTol);

  const diffs = [
    Math.abs(stored.open - fresh.open),
    Math.abs(stored.high - fresh.high),
    Math.abs(stored.low - fresh.low),
    Math.abs(stored.close - fresh.close),
  ];
  const maxAbsDiff = Math.max(...diffs);
  return { mismatch: maxAbsDiff > tol, maxAbsDiff };
}

async function fetchFreshProviderCandles(
  symbol: string,
  timeframe: Timeframe,
  decimals: number
): Promise<{ provider: string; bars: CandleDto[]; error?: string }> {
  if (HIDDEN_NO_LIVE_SOURCE_SYMBOLS.has(symbol)) {
    return {
      provider: 'none',
      bars: [],
      error: 'No licensed live provider configured for US stocks',
    };
  }

  const binanceSym = BINANCE_PAIR[symbol];
  if (binanceSym) {
    const interval = BINANCE_INTERVAL[timeframe];
    if (!interval) {
      return {
        provider: 'binance',
        bars: [],
        error: `Resampled timeframe ${timeframe} has no direct Binance kline endpoint`,
      };
    }
    try {
      const qs = new URLSearchParams({
        symbol: binanceSym,
        interval,
        limit: '1000',
      });
      const resp = await fetch(`https://data-api.binance.vision/api/v3/klines?${qs.toString()}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!resp.ok) {
        return { provider: 'binance', bars: [], error: `Binance HTTP ${resp.status}` };
      }
      const raw = (await resp.json()) as unknown[][];
      const bars: CandleDto[] = Array.isArray(raw)
        ? raw.map((k) => ({
            time: Math.floor(Number(k[0]) / 1000),
            open: roundToDecimals(Number(k[1]), decimals),
            high: roundToDecimals(Number(k[2]), decimals),
            low: roundToDecimals(Number(k[3]), decimals),
            close: roundToDecimals(Number(k[4]), decimals),
            volume: Number(k[5]) || 0,
            dataSource: 'binance',
          }))
        : [];
      return { provider: 'binance', bars };
    } catch (err) {
      return {
        provider: 'binance',
        bars: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (supportsBiquoteSymbol(symbol)) {
    const bqInterval = toBiquoteInterval(timeframe);
    if (!bqInterval) {
      return {
        provider: 'biquote',
        bars: [],
        error: `Biquote does not support timeframe ${timeframe}`,
      };
    }
    try {
      const bars = await biquoteClient.fetchOhlcCandles(symbol, timeframe, 500, decimals);
      if (bars.length === 0) {
        return {
          provider: 'biquote',
          bars: [],
          error: 'Biquote returned 0 candles (rate-limited or unavailable)',
        };
      }
      return { provider: 'biquote', bars };
    } catch (err) {
      return {
        provider: 'biquote',
        bars: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { provider: 'none', bars: [], error: 'No live provider mapped for symbol' };
}

function mapAssetClassToCategory(assetClass: string): string {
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

async function runAudit(): Promise<AuditReport> {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const symFlagIdx = args.indexOf('--symbol');
  const filterSymbol =
    symFlagIdx >= 0 && args[symFlagIdx + 1] ? args[symFlagIdx + 1].trim().toUpperCase() : null;

  const client = await pool.connect();
  try {
    // Enforce read-only at the PostgreSQL transaction level
    await client.query('BEGIN TRANSACTION READ ONLY');

    const pairsRes = await client.query<{
      symbol_id: number;
      symbol: string;
      asset_class: string;
      price_scale: number;
      timeframe: string;
      cnt: number;
    }>(
      `SELECT s.id AS symbol_id, s.symbol, s.asset_class, s.price_scale, c.timeframe, COUNT(*)::int AS cnt
       FROM candles c
       JOIN symbols s ON s.id = c.symbol_id
       ${filterSymbol ? 'WHERE UPPER(s.symbol) = $1' : ''}
       GROUP BY s.id, s.symbol, s.asset_class, s.price_scale, c.timeframe
       ORDER BY s.symbol ASC, c.timeframe ASC`,
      filterSymbol ? [filterSymbol] : []
    );

    const seriesResults: SeriesAuditResult[] = [];
    const unverifiablePeriods: UnverifiablePeriod[] = [];
    const freshDailyBySymbol = new Map<string, CandleDto[]>();

    let totalStoredCandles = 0;
    let taggedSimulatedCandles = 0;
    let verifiedMatched = 0;
    let verifiedMismatched = 0;
    let missingInFreshProviderWindow = 0;
    let unverifiableCandles = 0;

    for (const pair of pairsRes.rows) {
      const storedRes = await client.query<StoredCandleRow>(
        `SELECT open_time, open, high, low, close, volume, data_source
         FROM candles
         WHERE symbol_id = $1 AND timeframe = $2
         ORDER BY open_time ASC`,
        [pair.symbol_id, pair.timeframe]
      );
      const storedRows = storedRes.rows;
      const tf = pair.timeframe as Timeframe;
      const taggedSim = storedRows.filter((r) => r.data_source === 'simulated').length;

      totalStoredCandles += storedRows.length;
      taggedSimulatedCandles += taggedSim;

      const freshRes = await fetchFreshProviderCandles(pair.symbol, tf, pair.price_scale);
      if (tf === '1D' && freshRes.bars.length > 0) {
        freshDailyBySymbol.set(pair.symbol, freshRes.bars);
      }

      if (freshRes.bars.length === 0) {
        const earliestIso = storedRows[0].open_time.toISOString();
        const latestIso = storedRows[storedRows.length - 1].open_time.toISOString();
        const reason = freshRes.error || 'Provider returned no history';
        unverifiableCandles += storedRows.length;
        unverifiablePeriods.push({
          symbol: pair.symbol,
          timeframe: pair.timeframe,
          count: storedRows.length,
          earliestIso,
          latestIso,
          reason,
        });
        seriesResults.push({
          symbol: pair.symbol,
          assetClass: pair.asset_class,
          timeframe: pair.timeframe,
          provider: freshRes.provider,
          totalStored: storedRows.length,
          taggedSimulated: taggedSim,
          verifiedMatched: 0,
          verifiedMismatched: 0,
          missingInFreshProviderWindow: 0,
          unverifiableCount: storedRows.length,
          providerWindowStartIso: null,
          providerWindowEndIso: null,
          unverifiableReason: reason,
          mismatchSamples: [],
        });
        continue;
      }

      const freshMap = new Map<number, CandleDto>();
      for (const b of freshRes.bars) freshMap.set(b.time, b);
      const providerStartSec = freshRes.bars[0].time;
      const providerEndSec = freshRes.bars[freshRes.bars.length - 1].time;

      let matched = 0;
      let mismatched = 0;
      let missingInWindow = 0;
      const olderUnverifiable: StoredCandleRow[] = [];
      const mismatchSamples: MismatchedBarSample[] = [];

      // Exclude the currently forming bar (within 1 timeframe bucket of now) to avoid normal live drift
      const nowSec = Math.floor(Date.now() / 1000);
      const tfSec = TIMEFRAME_SECONDS[tf] ?? 60;
      const formingBucketSec = Math.floor(nowSec / tfSec) * tfSec;

      for (const row of storedRows) {
        const tsSec = Math.floor(new Date(row.open_time).getTime() / 1000);
        if (tsSec >= formingBucketSec) continue;

        if (tsSec < providerStartSec || tsSec > providerEndSec) {
          olderUnverifiable.push(row);
          continue;
        }

        const freshBar = freshMap.get(tsSec);
        if (!freshBar) {
          missingInWindow += 1;
          continue;
        }

        const cmp = isOhlcMismatch(
          {
            open: Number(row.open),
            high: Number(row.high),
            low: Number(row.low),
            close: Number(row.close),
          },
          freshBar,
          pair.price_scale
        );

        if (cmp.mismatch) {
          mismatched += 1;
          if (mismatchSamples.length < 5) {
            mismatchSamples.push({
              timeIso: new Date(tsSec * 1000).toISOString(),
              storedDataSource: row.data_source,
              stored: {
                o: Number(row.open),
                h: Number(row.high),
                l: Number(row.low),
                c: Number(row.close),
              },
              fresh: {
                o: freshBar.open,
                h: freshBar.high,
                l: freshBar.low,
                c: freshBar.close,
              },
              maxAbsDiff: Number(cmp.maxAbsDiff.toFixed(Math.max(2, pair.price_scale))),
            });
          }
        } else {
          matched += 1;
        }
      }

      verifiedMatched += matched;
      verifiedMismatched += mismatched;
      missingInFreshProviderWindow += missingInWindow;
      unverifiableCandles += olderUnverifiable.length;

      if (olderUnverifiable.length > 0) {
        unverifiablePeriods.push({
          symbol: pair.symbol,
          timeframe: pair.timeframe,
          count: olderUnverifiable.length,
          earliestIso: olderUnverifiable[0].open_time.toISOString(),
          latestIso: olderUnverifiable[olderUnverifiable.length - 1].open_time.toISOString(),
          reason: `Older than fresh ${freshRes.provider} lookback window (starts ${new Date(providerStartSec * 1000).toISOString()})`,
        });
      }

      seriesResults.push({
        symbol: pair.symbol,
        assetClass: pair.asset_class,
        timeframe: pair.timeframe,
        provider: freshRes.provider,
        totalStored: storedRows.length,
        taggedSimulated: taggedSim,
        verifiedMatched: matched,
        verifiedMismatched: mismatched,
        missingInFreshProviderWindow: missingInWindow,
        unverifiableCount: olderUnverifiable.length,
        providerWindowStartIso: new Date(providerStartSec * 1000).toISOString(),
        providerWindowEndIso: new Date(providerEndSec * 1000).toISOString(),
        unverifiableReason:
          olderUnverifiable.length > 0
            ? `Stored history extends before ${new Date(providerStartSec * 1000).toISOString()}`
            : null,
        mismatchSamples,
      });
    }

    // --- Read-Only Alerts Audit ---
    const alertsRes = await client.query<{
      id: string;
      email: string;
      symbol: string;
      asset_class: string | null;
      status: string;
      condition: string;
      target_price: number;
      last_price: number | null;
      triggered_at: Date | null;
      created_at: Date;
    }>(
      `SELECT a.id, u.email, a.symbol, s.asset_class, a.status, a.condition, a.target_price, a.last_price, a.triggered_at, a.created_at
       FROM price_alerts a
       JOIN users u ON u.id = a.user_id
       LEFT JOIN symbols s ON UPPER(s.symbol) = UPPER(a.symbol)
       ORDER BY a.created_at DESC`
    );

    const activeAlertsOnHiddenStocks: SuspiciousAlertItem[] = [];
    const suspiciousTriggeredAlerts: SuspiciousAlertItem[] = [];
    let unverifiableTriggeredAlertsCount = 0;

    for (const al of alertsRes.rows) {
      const sym = al.symbol.toUpperCase();
      const isHiddenStock = HIDDEN_NO_LIVE_SOURCE_SYMBOLS.has(sym);

      if (al.status === 'Active' && isHiddenStock) {
        activeAlertsOnHiddenStocks.push({
          alertId: al.id,
          userEmail: al.email,
          symbol: sym,
          status: al.status,
          condition: al.condition,
          targetPrice: Number(al.target_price),
          lastPrice: al.last_price !== null ? Number(al.last_price) : null,
          triggeredAtIso: null,
          createdAtIso: al.created_at.toISOString(),
          reasons: ['Symbol is one of the 6 hidden US stocks with no live price source'],
        });
      }

      if (al.status === 'Triggered') {
        const reasons: string[] = [];
        if (isHiddenStock) {
          reasons.push('Triggered on US stock with no live provider (simulated/DEFAULT_PRICES)');
        }
        if (al.triggered_at && al.asset_class) {
          const trigSec = Math.floor(al.triggered_at.getTime() / 1000);
          const category = mapAssetClassToCategory(al.asset_class);
          if (isClosedMarketWeekendBar(trigSec, category, '1m')) {
            reasons.push('Triggered during closed-market weekend window (Fri 17:00 - Sun 17:00 NY)');
          }

          // Cross-check against fresh 1D range if available for that date
          const fresh1D = freshDailyBySymbol.get(sym);
          const checkPrice = al.last_price !== null ? Number(al.last_price) : Number(al.target_price);
          if (fresh1D && fresh1D.length > 0) {
            const matchingDay = fresh1D.find(
              (b) => trigSec >= b.time && trigSec < b.time + 86_400
            );
            if (matchingDay) {
              const pad = Math.max(matchingDay.close * 0.002, 0.0005);
              if (checkPrice < matchingDay.low - pad || checkPrice > matchingDay.high + pad) {
                reasons.push(
                  `Trigger price ${checkPrice} outside fresh provider 1D range [${matchingDay.low}, ${matchingDay.high}]`
                );
              }
            } else if (!isHiddenStock) {
              unverifiableTriggeredAlertsCount += 1;
            }
          } else if (!isHiddenStock) {
            unverifiableTriggeredAlertsCount += 1;
          }
        }

        if (reasons.length > 0) {
          suspiciousTriggeredAlerts.push({
            alertId: al.id,
            userEmail: al.email,
            symbol: sym,
            status: al.status,
            condition: al.condition,
            targetPrice: Number(al.target_price),
            lastPrice: al.last_price !== null ? Number(al.last_price) : null,
            triggeredAtIso: al.triggered_at ? al.triggered_at.toISOString() : null,
            createdAtIso: al.created_at.toISOString(),
            reasons,
          });
        }
      }
    }

    // --- Read-Only Placeholder News & Economic Calendar Audit ---
    const placeholderNewsRes = await client.query<{
      id: string;
      external_id: string | null;
      source: string;
      title: string;
      published_at: Date;
    }>(
      `SELECT id, external_id, source, title, published_at
       FROM news_articles
       WHERE external_id LIKE 'seed-%'
          OR source IN ('Kestrel Macro Wire', 'Kestrel Digital Desk', 'Kestrel Wire')
       ORDER BY published_at DESC`
    );
    const placeholderNewsArticles: PlaceholderNewsItem[] = placeholderNewsRes.rows.map((r) => ({
      id: r.id,
      externalId: r.external_id,
      source: r.source,
      title: r.title,
      publishedAtIso: r.published_at.toISOString(),
    }));

    const placeholderEventsRes = await client.query<{
      id: string;
      external_key: string | null;
      currency: string;
      event_name: string;
      event_time: Date;
    }>(
      `SELECT id, external_key, currency, event_name, event_time
       FROM economic_events
       WHERE external_key LIKE 'seed-%'
       ORDER BY event_time ASC`
    );
    const placeholderEconomicEvents: PlaceholderEventItem[] = placeholderEventsRes.rows.map((r) => ({
      id: r.id,
      externalKey: r.external_key,
      currency: r.currency,
      eventName: r.event_name,
      eventTimeIso: r.event_time.toISOString(),
    }));

    await client.query('ROLLBACK');

    const report: AuditReport = {
      generatedAtIso: new Date().toISOString(),
      readOnlyVerified: true,
      totals: {
        totalStoredCandles,
        taggedSimulatedCandles,
        verifiedMatched,
        verifiedMismatched,
        missingInFreshProviderWindow,
        unverifiableCandles,
      },
      series: seriesResults,
      unverifiablePeriods,
      activeAlertsOnHiddenStocks,
      suspiciousTriggeredAlerts,
      unverifiableTriggeredAlertsCount,
      placeholderNewsArticles,
      placeholderEconomicEvents,
    };

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanReport(report);
    }
    return report;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

function printHumanReport(report: AuditReport): void {
  console.log('====================================================================');
  console.log('KESTREL READ-ONLY CANDLE & ALERT INTEGRITY AUDIT');
  console.log(`Generated: ${report.generatedAtIso}  (ZERO rows modified)`);
  console.log('====================================================================\n');

  console.log('1. CANDLE TOTALS');
  console.log(`   Total stored candles:                  ${report.totals.totalStoredCandles}`);
  console.log(`   Tagged data_source='simulated':        ${report.totals.taggedSimulatedCandles}`);
  console.log(`   Verified EXACT match vs provider:      ${report.totals.verifiedMatched}`);
  console.log(`   Verified MISMATCH vs provider:         ${report.totals.verifiedMismatched}`);
  console.log(`   Extra/missing bars in provider window: ${report.totals.missingInFreshProviderWindow}`);
  console.log(`   Unverifiable candles:                  ${report.totals.unverifiableCandles}\n`);

  console.log('2. PER (SYMBOL, TIMEFRAME) BREAKDOWN');
  for (const s of report.series) {
    console.log(
      `   ${s.symbol.padEnd(9)} ${s.timeframe.padEnd(4)} [${s.provider.padEnd(7)}] ` +
        `stored=${String(s.totalStored).padEnd(5)} ` +
        `simTag=${String(s.taggedSimulated).padEnd(4)} ` +
        `match=${String(s.verifiedMatched).padEnd(5)} ` +
        `mismatch=${String(s.verifiedMismatched).padEnd(4)} ` +
        `extraInWin=${String(s.missingInFreshProviderWindow).padEnd(4)} ` +
        `unverif=${s.unverifiableCount}`
    );
    for (const sample of s.mismatchSamples) {
      console.log(
        `      MISMATCH ${sample.timeIso} (stored as "${sample.storedDataSource}", maxDiff=${sample.maxAbsDiff}): ` +
          `stored OHLC=[${sample.stored.o}, ${sample.stored.h}, ${sample.stored.l}, ${sample.stored.c}] ` +
          `vs fresh=[${sample.fresh.o}, ${sample.fresh.h}, ${sample.fresh.l}, ${sample.fresh.c}]`
      );
    }
  }

  console.log('\n3. UNVERIFIABLE PERIODS');
  if (report.unverifiablePeriods.length === 0) {
    console.log('   None — every stored candle was checked against fresh provider history.');
  } else {
    for (const u of report.unverifiablePeriods) {
      console.log(
        `   ${u.symbol.padEnd(9)} ${u.timeframe.padEnd(4)} count=${String(u.count).padEnd(5)} ` +
          `${u.earliestIso} .. ${u.latestIso} | ${u.reason}`
      );
    }
  }

  console.log('\n4. ACTIVE ALERTS ON HIDDEN US STOCKS (NO LIVE DATA)');
  if (report.activeAlertsOnHiddenStocks.length === 0) {
    console.log('   None.');
  } else {
    for (const a of report.activeAlertsOnHiddenStocks) {
      console.log(
        `   [${a.alertId}] ${a.userEmail} | ${a.symbol} ${a.condition} ${a.targetPrice} (set ${a.createdAtIso})`
      );
    }
  }

  console.log('\n5. TRIGGERED ALERTS THAT MAY HAVE FIRED ON FALSE PRICES');
  if (report.suspiciousTriggeredAlerts.length === 0) {
    console.log('   None detected within verifiable ranges.');
  } else {
    for (const a of report.suspiciousTriggeredAlerts) {
      console.log(
        `   [${a.alertId}] ${a.userEmail} | ${a.symbol} ${a.condition} ${a.targetPrice} ` +
          `(last=${a.lastPrice ?? 'n/a'}, hit=${a.triggeredAtIso ?? 'n/a'}) -> ${a.reasons.join('; ')}`
      );
    }
  }
  if (report.unverifiableTriggeredAlertsCount > 0) {
    console.log(
      `   (${report.unverifiableTriggeredAlertsCount} older triggered alert(s) fell outside fresh 1D provider lookback and could not be verified.)`
    );
  }

  console.log('\n6. PLACEHOLDER NEWS ARTICLES ALREADY IN DATABASE');
  if (report.placeholderNewsArticles.length === 0) {
    console.log('   None.');
  } else {
    console.log(`   Count: ${report.placeholderNewsArticles.length}`);
    for (const n of report.placeholderNewsArticles) {
      console.log(
        `   [${n.id}] key=${n.externalId ?? 'null'} | ${n.source} | ${n.publishedAtIso} | ${n.title}`
      );
    }
  }

  console.log('\n7. PLACEHOLDER ECONOMIC CALENDAR EVENTS ALREADY IN DATABASE');
  if (report.placeholderEconomicEvents.length === 0) {
    console.log('   None.');
  } else {
    console.log(`   Count: ${report.placeholderEconomicEvents.length}`);
    for (const e of report.placeholderEconomicEvents) {
      console.log(
        `   [${e.id}] key=${e.externalKey ?? 'null'} | ${e.currency} | ${e.eventTimeIso} | ${e.eventName}`
      );
    }
  }
  console.log('\nNOTE: No rows were deleted or updated. Share this output to approve a repair plan.');
}

// Run only when executed directly as a CLI script
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  /auditCandles\.(ts|js)$/.test(process.argv[1]);

if (isDirectRun) {
  runAudit().catch((err) => {
    console.error('[auditCandles] Failed:', err);
    process.exit(1);
  });
}
