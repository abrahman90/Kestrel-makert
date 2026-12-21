import { query } from '../db/pool.js';
import { HttpError } from '../middleware/errorHandler.js';
import { VALID_TIMEFRAMES, Timeframe } from './eventBus.js';
import { marketDataEngine } from './marketData/ohlcEngine.js';

export type HistogramBins = Record<string, number>;

export const LATENCY_EDGES_MS = [
  25, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000, 30000,
];
export const COMMITS_EDGES = [0.5, 1, 2, 4, 8, 12, 20, 35, 60, 100];
export const WS_MSGS_EDGES = [0.5, 1, 2, 5, 10, 20, 40, 80, 150, 300];
export const HEAP_MB_EDGES = [30, 50, 75, 100, 150, 200, 300, 450, 600, 900, 1200];

const BUILD_VERSION_RE = /^[A-Za-z0-9._+-]{1,32}$/;
const MAX_EVENTS_PER_BATCH = 50;
const MAX_DISTINCT_BUILD_VERSIONS = 50;

const ALLOWED_EVENT_KEYS = new Set([
  'kind',
  'ts',
  'symbol',
  'timeframe',
  'tClickToFirstPaintMs',
  'tClickToFirstCandlesMs',
  'apiDurationMs',
  'transferSizeBytes',
  'decodedSizeBytes',
  'format',
  'cacheHeader',
  'backfillStatus',
  'httpStatus',
  'coldStart',
  'coldStartRefreshMs',
  'chartCommitsPerSec',
  'platformCommitsPerSec',
  'wsSubscriptionCount',
  'wsTickMsgsPerSec',
  'wsCandleMsgsPerSec',
  'jsHeapMb',
  'errorType',
]);

export function bucketizeValue(value: number, edges: readonly number[]): string {
  for (const edge of edges) {
    if (value <= edge) return String(edge);
  }
  return 'inf';
}

export function incrementBin(bins: HistogramBins, value: number, edges: readonly number[]): void {
  if (!Number.isFinite(value) || value < 0) return;
  const key = bucketizeValue(value, edges);
  bins[key] = (bins[key] || 0) + 1;
}

export function mergeHistograms(list: Array<HistogramBins | null | undefined>): HistogramBins {
  const merged: HistogramBins = {};
  for (const hist of list) {
    if (!hist || typeof hist !== 'object') continue;
    for (const [k, v] of Object.entries(hist)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) {
        merged[k] = (merged[k] || 0) + n;
      }
    }
  }
  return merged;
}

/**
 * Computes approximate percentile from merged histogram bins via linear interpolation
 * inside the target bucket. Never averages per-bucket percentiles.
 */
export function computeApproxPercentile(
  bins: HistogramBins,
  edges: readonly number[],
  percentile: number
): number | null {
  let total = 0;
  for (const v of Object.values(bins)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  if (total === 0) return null;

  const targetRank = Math.max(1e-9, Math.min(1, percentile / 100)) * total;
  let cumulative = 0;
  let prevEdge = 0;

  for (const edge of edges) {
    const count = Number(bins[String(edge)] || 0);
    if (count > 0 && cumulative + count >= targetRank) {
      const fraction = (targetRank - cumulative) / count;
      const estimate = prevEdge + fraction * (edge - prevEdge);
      return Math.round(estimate * 10) / 10;
    }
    cumulative += count;
    prevEdge = edge;
  }

  const infCount = Number(bins.inf || 0);
  if (infCount > 0) {
    const lastEdge = edges[edges.length - 1] ?? 1000;
    const fraction = Math.min(1, (targetRank - cumulative) / infCount);
    return Math.round((lastEdge + fraction * (lastEdge * 0.25)) * 10) / 10;
  }

  return prevEdge;
}

interface ChartPerfRow {
  bucket: Date | string;
  symbol: string;
  timeframe: string;
  perf_mode: string;
  build_version: string;
  sample_count: number;
  sample_rate_sum: number;
  api_request_count: number;
  cache_hit_count: number;
  cache_miss_count: number;
  cold_start_count: number;
  compact_count: number;
  transfer_bytes_sum: string | number;
  decoded_bytes_sum: string | number;
  api_error_count: number;
  api_aborted_count: number;
  ws_reconnect_count: number;
  ws_subs_sum: number;
  ws_subs_samples: number;
  ws_msgs_sum: number;
  ws_msgs_samples: number;
  js_heap_max_mb: number | null;
  first_paint_bins: HistogramBins;
  first_candles_bins: HistogramBins;
  api_duration_bins: HistogramBins;
  cold_start_refresh_bins: HistogramBins;
  react_commits_bins: HistogramBins;
  platform_commits_bins: HistogramBins;
  ws_msgs_bins: HistogramBins;
  js_heap_bins: HistogramBins;
}

interface BucketDelta {
  bucketIso: string;
  symbol: string;
  timeframe: string;
  perfMode: string;
  buildVersion: string;
  sampleCount: number;
  sampleRateSum: number;
  apiRequestCount: number;
  cacheHitCount: number;
  cacheMissCount: number;
  coldStartCount: number;
  compactCount: number;
  transferBytesSum: number;
  decodedBytesSum: number;
  apiErrorCount: number;
  apiAbortedCount: number;
  wsReconnectCount: number;
  wsSubsSum: number;
  wsSubsSamples: number;
  wsMsgsSum: number;
  wsMsgsSamples: number;
  jsHeapMaxMb: number | null;
  firstPaintBins: HistogramBins;
  firstCandlesBins: HistogramBins;
  apiDurationBins: HistogramBins;
  coldStartRefreshBins: HistogramBins;
  reactCommitsBins: HistogramBins;
  platformCommitsBins: HistogramBins;
  wsMsgsBins: HistogramBins;
  jsHeapBins: HistogramBins;
}

function toHourBucketIso(tsMs: number): string {
  const safeMs =
    Number.isFinite(tsMs) && tsMs > 1_577_836_800_000 && tsMs < Date.now() + 3_600_000
      ? tsMs
      : Date.now();
  const d = new Date(safeMs);
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

function finiteBounded(raw: unknown, min: number, max: number): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new HttpError(400, 'VALIDATION_ERROR', `Numeric telemetry field out of range [${min}, ${max}]`);
  }
  return n;
}

export async function ingestChartMetricsBatch(body: unknown): Promise<{ accepted: number }> {
  if (!body || typeof body !== 'object') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Telemetry payload must be a JSON object');
  }
  const obj = body as Record<string, unknown>;
  const perfMode = String(obj.perfMode || '').trim().toLowerCase();
  if (perfMode !== 'baseline' && perfMode !== 'optimized') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'perfMode must be baseline or optimized');
  }

  const buildVersion = String(obj.buildVersion || '').trim();
  if (!BUILD_VERSION_RE.test(buildVersion)) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'buildVersion must match /^[A-Za-z0-9._+-]{1,32}$/'
    );
  }

  const sampleRate = Number(obj.sampleRate ?? 1);
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > 1) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'sampleRate must be in (0, 1]');
  }

  if (!Array.isArray(obj.events) || obj.events.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'events must be a non-empty array');
  }
  if (obj.events.length > MAX_EVENTS_PER_BATCH) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      `events cannot exceed ${MAX_EVENTS_PER_BATCH} per batch`
    );
  }

  // Enforce cap on distinct build versions to prevent cardinality abuse
  const knownBuild = await query<{ cnt: string; exists_flag: boolean }>(
    `SELECT COUNT(DISTINCT build_version)::text AS cnt,
            BOOL_OR(build_version = $1) AS exists_flag
     FROM chart_perf_hourly`,
    [buildVersion]
  );
  const distinctCount = Number(knownBuild.rows[0]?.cnt || 0);
  const alreadyKnown = Boolean(knownBuild.rows[0]?.exists_flag);
  if (!alreadyKnown && distinctCount >= MAX_DISTINCT_BUILD_VERSIONS) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Distinct buildVersion cardinality cap reached');
  }

  const deltas = new Map<string, BucketDelta>();

  for (const rawEv of obj.events) {
    if (!rawEv || typeof rawEv !== 'object' || Array.isArray(rawEv)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Each event must be an object');
    }
    const ev = rawEv as Record<string, unknown>;
    for (const k of Object.keys(ev)) {
      if (!ALLOWED_EVENT_KEYS.has(k)) {
        throw new HttpError(400, 'VALIDATION_ERROR', `Unknown telemetry field: ${k}`);
      }
    }

    const kind = String(ev.kind || '');
    if (
      kind !== 'load' &&
      kind !== 'cold_start_resolved' &&
      kind !== 'runtime_window' &&
      kind !== 'error'
    ) {
      throw new HttpError(400, 'VALIDATION_ERROR', `Invalid event kind: ${kind}`);
    }

    const symbol = String(ev.symbol || '').trim().toUpperCase();
    if (!symbol || !marketDataEngine.getSymbolMeta(symbol)) {
      throw new HttpError(400, 'VALIDATION_ERROR', `Unknown symbol in telemetry: ${symbol}`);
    }

    const timeframe = String(ev.timeframe || '').trim() as Timeframe;
    if (!VALID_TIMEFRAMES.includes(timeframe)) {
      throw new HttpError(400, 'VALIDATION_ERROR', `Invalid timeframe in telemetry: ${timeframe}`);
    }

    const bucketIso = toHourBucketIso(Number(ev.ts ?? Date.now()));
    const key = `${bucketIso}|${symbol}|${timeframe}|${perfMode}|${buildVersion}`;

    let d = deltas.get(key);
    if (!d) {
      d = {
        bucketIso,
        symbol,
        timeframe,
        perfMode,
        buildVersion,
        sampleCount: 0,
        sampleRateSum: 0,
        apiRequestCount: 0,
        cacheHitCount: 0,
        cacheMissCount: 0,
        coldStartCount: 0,
        compactCount: 0,
        transferBytesSum: 0,
        decodedBytesSum: 0,
        apiErrorCount: 0,
        apiAbortedCount: 0,
        wsReconnectCount: 0,
        wsSubsSum: 0,
        wsSubsSamples: 0,
        wsMsgsSum: 0,
        wsMsgsSamples: 0,
        jsHeapMaxMb: null,
        firstPaintBins: {},
        firstCandlesBins: {},
        apiDurationBins: {},
        coldStartRefreshBins: {},
        reactCommitsBins: {},
        platformCommitsBins: {},
        wsMsgsBins: {},
        jsHeapBins: {},
      };
      deltas.set(key, d);
    }

    if (kind === 'load') {
      d.sampleCount += 1;
      d.sampleRateSum += sampleRate;

      const fp = finiteBounded(ev.tClickToFirstPaintMs, 0, 300_000);
      if (fp !== undefined) incrementBin(d.firstPaintBins, fp, LATENCY_EDGES_MS);

      const fc = finiteBounded(ev.tClickToFirstCandlesMs, 0, 300_000);
      if (fc !== undefined) incrementBin(d.firstCandlesBins, fc, LATENCY_EDGES_MS);

      const apiMs = finiteBounded(ev.apiDurationMs, 0, 300_000);
      if (apiMs !== undefined) {
        d.apiRequestCount += 1;
        incrementBin(d.apiDurationBins, apiMs, LATENCY_EDGES_MS);
      }

      if (ev.format === 'compact') d.compactCount += 1;
      if (ev.cacheHeader === 'HIT') d.cacheHitCount += 1;
      else if (ev.cacheHeader === 'MISS') d.cacheMissCount += 1;

      if (ev.coldStart === true) d.coldStartCount += 1;

      const transferBytes = finiteBounded(ev.transferSizeBytes, 0, 50_000_000);
      if (transferBytes !== undefined) d.transferBytesSum += Math.round(transferBytes);

      const decodedBytes = finiteBounded(ev.decodedSizeBytes, 0, 100_000_000);
      if (decodedBytes !== undefined) d.decodedBytesSum += Math.round(decodedBytes);
    } else if (kind === 'cold_start_resolved') {
      const refreshMs = finiteBounded(ev.coldStartRefreshMs, 0, 300_000);
      if (refreshMs !== undefined) {
        incrementBin(d.coldStartRefreshBins, refreshMs, LATENCY_EDGES_MS);
      }
    } else if (kind === 'runtime_window') {
      const chartCommits = finiteBounded(ev.chartCommitsPerSec, 0, 10_000);
      if (chartCommits !== undefined) incrementBin(d.reactCommitsBins, chartCommits, COMMITS_EDGES);

      const platformCommits = finiteBounded(ev.platformCommitsPerSec, 0, 10_000);
      if (platformCommits !== undefined) {
        incrementBin(d.platformCommitsBins, platformCommits, COMMITS_EDGES);
      }

      const subs = finiteBounded(ev.wsSubscriptionCount, 0, 10_000);
      if (subs !== undefined) {
        d.wsSubsSum += subs;
        d.wsSubsSamples += 1;
      }

      const tickMsgs = finiteBounded(ev.wsTickMsgsPerSec, 0, 100_000);
      const candleMsgs = finiteBounded(ev.wsCandleMsgsPerSec, 0, 100_000);
      if (tickMsgs !== undefined || candleMsgs !== undefined) {
        const totalMsgs = (tickMsgs ?? 0) + (candleMsgs ?? 0);
        d.wsMsgsSum += totalMsgs;
        d.wsMsgsSamples += 1;
        incrementBin(d.wsMsgsBins, totalMsgs, WS_MSGS_EDGES);
      }

      const heapMb = finiteBounded(ev.jsHeapMb, 0, 64_000);
      if (heapMb !== undefined) {
        incrementBin(d.jsHeapBins, heapMb, HEAP_MB_EDGES);
        d.jsHeapMaxMb = d.jsHeapMaxMb === null ? heapMb : Math.max(d.jsHeapMaxMb, heapMb);
      }
    } else if (kind === 'error') {
      const errType = String(ev.errorType || '');
      if (errType === 'candle_request_failed') d.apiErrorCount += 1;
      else if (errType === 'candle_request_aborted') d.apiAbortedCount += 1;
      else if (errType === 'ws_reconnect') d.wsReconnectCount += 1;
      else throw new HttpError(400, 'VALIDATION_ERROR', `Invalid errorType: ${errType}`);
    }
  }

  for (const d of deltas.values()) {
    const existing = await query<ChartPerfRow>(
      `SELECT * FROM chart_perf_hourly
       WHERE bucket = $1 AND symbol = $2 AND timeframe = $3 AND perf_mode = $4 AND build_version = $5`,
      [d.bucketIso, d.symbol, d.timeframe, d.perfMode, d.buildVersion]
    );

    const row = existing.rows[0];
    if (!row) {
      await query(
        `INSERT INTO chart_perf_hourly (
           bucket, symbol, timeframe, perf_mode, build_version,
           sample_count, sample_rate_sum, api_request_count,
           cache_hit_count, cache_miss_count, cold_start_count, compact_count,
           transfer_bytes_sum, decoded_bytes_sum,
           api_error_count, api_aborted_count, ws_reconnect_count,
           ws_subs_sum, ws_subs_samples, ws_msgs_sum, ws_msgs_samples,
           js_heap_max_mb,
           first_paint_bins, first_candles_bins, api_duration_bins, cold_start_refresh_bins,
           react_commits_bins, platform_commits_bins, ws_msgs_bins, js_heap_bins
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8,
           $9, $10, $11, $12,
           $13, $14,
           $15, $16, $17,
           $18, $19, $20, $21,
           $22,
           $23::jsonb, $24::jsonb, $25::jsonb, $26::jsonb,
           $27::jsonb, $28::jsonb, $29::jsonb, $30::jsonb
         )`,
        [
          d.bucketIso,
          d.symbol,
          d.timeframe,
          d.perfMode,
          d.buildVersion,
          d.sampleCount,
          d.sampleRateSum,
          d.apiRequestCount,
          d.cacheHitCount,
          d.cacheMissCount,
          d.coldStartCount,
          d.compactCount,
          d.transferBytesSum,
          d.decodedBytesSum,
          d.apiErrorCount,
          d.apiAbortedCount,
          d.wsReconnectCount,
          d.wsSubsSum,
          d.wsSubsSamples,
          d.wsMsgsSum,
          d.wsMsgsSamples,
          d.jsHeapMaxMb,
          JSON.stringify(d.firstPaintBins),
          JSON.stringify(d.firstCandlesBins),
          JSON.stringify(d.apiDurationBins),
          JSON.stringify(d.coldStartRefreshBins),
          JSON.stringify(d.reactCommitsBins),
          JSON.stringify(d.platformCommitsBins),
          JSON.stringify(d.wsMsgsBins),
          JSON.stringify(d.jsHeapBins),
        ]
      );
    } else {
      const mergedHeapMax =
        d.jsHeapMaxMb === null
          ? row.js_heap_max_mb
          : row.js_heap_max_mb === null
            ? d.jsHeapMaxMb
            : Math.max(Number(row.js_heap_max_mb), d.jsHeapMaxMb);

      await query(
        `UPDATE chart_perf_hourly SET
           sample_count = sample_count + $6,
           sample_rate_sum = sample_rate_sum + $7,
           api_request_count = api_request_count + $8,
           cache_hit_count = cache_hit_count + $9,
           cache_miss_count = cache_miss_count + $10,
           cold_start_count = cold_start_count + $11,
           compact_count = compact_count + $12,
           transfer_bytes_sum = transfer_bytes_sum + $13,
           decoded_bytes_sum = decoded_bytes_sum + $14,
           api_error_count = api_error_count + $15,
           api_aborted_count = api_aborted_count + $16,
           ws_reconnect_count = ws_reconnect_count + $17,
           ws_subs_sum = ws_subs_sum + $18,
           ws_subs_samples = ws_subs_samples + $19,
           ws_msgs_sum = ws_msgs_sum + $20,
           ws_msgs_samples = ws_msgs_samples + $21,
           js_heap_max_mb = $22,
           first_paint_bins = $23::jsonb,
           first_candles_bins = $24::jsonb,
           api_duration_bins = $25::jsonb,
           cold_start_refresh_bins = $26::jsonb,
           react_commits_bins = $27::jsonb,
           platform_commits_bins = $28::jsonb,
           ws_msgs_bins = $29::jsonb,
           js_heap_bins = $30::jsonb,
           updated_at = NOW()
         WHERE bucket = $1 AND symbol = $2 AND timeframe = $3 AND perf_mode = $4 AND build_version = $5`,
        [
          d.bucketIso,
          d.symbol,
          d.timeframe,
          d.perfMode,
          d.buildVersion,
          d.sampleCount,
          d.sampleRateSum,
          d.apiRequestCount,
          d.cacheHitCount,
          d.cacheMissCount,
          d.coldStartCount,
          d.compactCount,
          d.transferBytesSum,
          d.decodedBytesSum,
          d.apiErrorCount,
          d.apiAbortedCount,
          d.wsReconnectCount,
          d.wsSubsSum,
          d.wsSubsSamples,
          d.wsMsgsSum,
          d.wsMsgsSamples,
          mergedHeapMax,
          JSON.stringify(mergeHistograms([row.first_paint_bins, d.firstPaintBins])),
          JSON.stringify(mergeHistograms([row.first_candles_bins, d.firstCandlesBins])),
          JSON.stringify(mergeHistograms([row.api_duration_bins, d.apiDurationBins])),
          JSON.stringify(mergeHistograms([row.cold_start_refresh_bins, d.coldStartRefreshBins])),
          JSON.stringify(mergeHistograms([row.react_commits_bins, d.reactCommitsBins])),
          JSON.stringify(mergeHistograms([row.platform_commits_bins, d.platformCommitsBins])),
          JSON.stringify(mergeHistograms([row.ws_msgs_bins, d.wsMsgsBins])),
          JSON.stringify(mergeHistograms([row.js_heap_bins, d.jsHeapBins])),
        ]
      );
    }
  }

  return { accepted: obj.events.length };
}

export function buildKpiSummaryFromRows(rows: ChartPerfRow[]) {
  let sampleCount = 0;
  let sampleRateSum = 0;
  let apiRequestCount = 0;
  let cacheHitCount = 0;
  let cacheMissCount = 0;
  let coldStartCount = 0;
  let compactCount = 0;
  let transferBytesSum = 0;
  let decodedBytesSum = 0;
  let apiErrorCount = 0;
  let apiAbortedCount = 0;
  let wsReconnectCount = 0;
  let wsSubsSum = 0;
  let wsSubsSamples = 0;
  let wsMsgsSum = 0;
  let wsMsgsSamples = 0;
  let jsHeapMaxMb: number | null = null;

  for (const r of rows) {
    sampleCount += Number(r.sample_count || 0);
    sampleRateSum += Number(r.sample_rate_sum || 0);
    apiRequestCount += Number(r.api_request_count || 0);
    cacheHitCount += Number(r.cache_hit_count || 0);
    cacheMissCount += Number(r.cache_miss_count || 0);
    coldStartCount += Number(r.cold_start_count || 0);
    compactCount += Number(r.compact_count || 0);
    transferBytesSum += Number(r.transfer_bytes_sum || 0);
    decodedBytesSum += Number(r.decoded_bytes_sum || 0);
    apiErrorCount += Number(r.api_error_count || 0);
    apiAbortedCount += Number(r.api_aborted_count || 0);
    wsReconnectCount += Number(r.ws_reconnect_count || 0);
    wsSubsSum += Number(r.ws_subs_sum || 0);
    wsSubsSamples += Number(r.ws_subs_samples || 0);
    wsMsgsSum += Number(r.ws_msgs_sum || 0);
    wsMsgsSamples += Number(r.ws_msgs_samples || 0);
    if (r.js_heap_max_mb !== null && r.js_heap_max_mb !== undefined) {
      const v = Number(r.js_heap_max_mb);
      jsHeapMaxMb = jsHeapMaxMb === null ? v : Math.max(jsHeapMaxMb, v);
    }
  }

  const firstPaintBins = mergeHistograms(rows.map((r) => r.first_paint_bins));
  const firstCandlesBins = mergeHistograms(rows.map((r) => r.first_candles_bins));
  const apiDurationBins = mergeHistograms(rows.map((r) => r.api_duration_bins));
  const coldRefreshBins = mergeHistograms(rows.map((r) => r.cold_start_refresh_bins));
  const reactCommitsBins = mergeHistograms(rows.map((r) => r.react_commits_bins));
  const platformCommitsBins = mergeHistograms(rows.map((r) => r.platform_commits_bins));
  const wsMsgsBins = mergeHistograms(rows.map((r) => r.ws_msgs_bins));
  const jsHeapBins = mergeHistograms(rows.map((r) => r.js_heap_bins));

  const cacheTotal = cacheHitCount + cacheMissCount;
  const totalRequestsWithErrors = apiRequestCount + apiErrorCount;

  return {
    sampleCount,
    avgSampleRate: sampleCount > 0 ? Math.round((sampleRateSum / sampleCount) * 1000) / 1000 : null,
    apiRequestCount,
    firstPaintP50Ms: computeApproxPercentile(firstPaintBins, LATENCY_EDGES_MS, 50),
    firstPaintP95Ms: computeApproxPercentile(firstPaintBins, LATENCY_EDGES_MS, 95),
    firstPaintP99Ms: computeApproxPercentile(firstPaintBins, LATENCY_EDGES_MS, 99),
    firstCandlesP50Ms: computeApproxPercentile(firstCandlesBins, LATENCY_EDGES_MS, 50),
    firstCandlesP95Ms: computeApproxPercentile(firstCandlesBins, LATENCY_EDGES_MS, 95),
    firstCandlesP99Ms: computeApproxPercentile(firstCandlesBins, LATENCY_EDGES_MS, 99),
    apiDurationP50Ms: computeApproxPercentile(apiDurationBins, LATENCY_EDGES_MS, 50),
    apiDurationP95Ms: computeApproxPercentile(apiDurationBins, LATENCY_EDGES_MS, 95),
    apiDurationP99Ms: computeApproxPercentile(apiDurationBins, LATENCY_EDGES_MS, 99),
    coldStartRefreshP50Ms: computeApproxPercentile(coldRefreshBins, LATENCY_EDGES_MS, 50),
    coldStartRefreshP95Ms: computeApproxPercentile(coldRefreshBins, LATENCY_EDGES_MS, 95),
    cacheHitCount,
    cacheMissCount,
    cacheHitRatio: cacheTotal > 0 ? Math.round((cacheHitCount / cacheTotal) * 10000) / 10000 : null,
    coldStartCount,
    coldStartRate: sampleCount > 0 ? Math.round((coldStartCount / sampleCount) * 10000) / 10000 : null,
    compactFormatShare:
      sampleCount > 0 ? Math.round((compactCount / sampleCount) * 10000) / 10000 : null,
    avgTransferBytes: apiRequestCount > 0 ? Math.round(transferBytesSum / apiRequestCount) : null,
    avgDecodedBytes: apiRequestCount > 0 ? Math.round(decodedBytesSum / apiRequestCount) : null,
    reactCommitsPerSecP50: computeApproxPercentile(reactCommitsBins, COMMITS_EDGES, 50),
    reactCommitsPerSecP95: computeApproxPercentile(reactCommitsBins, COMMITS_EDGES, 95),
    platformCommitsPerSecP50: computeApproxPercentile(platformCommitsBins, COMMITS_EDGES, 50),
    wsMsgsPerSecAvg:
      wsMsgsSamples > 0 ? Math.round((wsMsgsSum / wsMsgsSamples) * 10) / 10 : null,
    wsMsgsPerSecP95: computeApproxPercentile(wsMsgsBins, WS_MSGS_EDGES, 95),
    avgWsSubscriptions:
      wsSubsSamples > 0 ? Math.round((wsSubsSum / wsSubsSamples) * 10) / 10 : null,
    jsHeapMedianMb: computeApproxPercentile(jsHeapBins, HEAP_MB_EDGES, 50),
    jsHeapMaxMb: jsHeapMaxMb !== null ? Math.round(jsHeapMaxMb * 10) / 10 : null,
    apiErrorCount,
    apiAbortedCount,
    wsReconnectCount,
    errorRate:
      totalRequestsWithErrors > 0
        ? Math.round((apiErrorCount / totalRequestsWithErrors) * 10000) / 10000
        : null,
  };
}

export async function queryAdminChartAnalytics(filters: {
  from?: string;
  to?: string;
  symbol?: string;
  timeframe?: string;
  perfMode?: string;
}) {
  const toDate = filters.to ? new Date(filters.to) : new Date();
  const safeTo = Number.isNaN(toDate.getTime()) ? new Date() : toDate;
  const fromDate = filters.from
    ? new Date(filters.from)
    : new Date(safeTo.getTime() - 24 * 60 * 60 * 1000);
  const safeFrom = Number.isNaN(fromDate.getTime())
    ? new Date(safeTo.getTime() - 24 * 60 * 60 * 1000)
    : fromDate;

  const params: unknown[] = [safeFrom.toISOString(), safeTo.toISOString()];
  const conditions = ['bucket >= $1', 'bucket <= $2'];

  const symbolFilter = filters.symbol?.trim().toUpperCase() || null;
  const timeframeFilter = filters.timeframe?.trim() || null;
  const perfModeFilter = filters.perfMode?.trim().toLowerCase() || null;

  if (symbolFilter) {
    params.push(symbolFilter);
    conditions.push(`symbol = $${params.length}`);
  }
  if (timeframeFilter) {
    params.push(timeframeFilter);
    conditions.push(`timeframe = $${params.length}`);
  }
  if (perfModeFilter) {
    params.push(perfModeFilter);
    conditions.push(`perf_mode = $${params.length}`);
  }

  const res = await query<ChartPerfRow>(
    `SELECT * FROM chart_perf_hourly WHERE ${conditions.join(' AND ')} ORDER BY bucket ASC`,
    params
  );
  const rows = res.rows;

  const summary = buildKpiSummaryFromRows(rows);

  // Time series grouped by hourly bucket (merged histogram bins per bucket)
  const byBucket = new Map<string, ChartPerfRow[]>();
  for (const r of rows) {
    const iso = r.bucket instanceof Date ? r.bucket.toISOString() : String(r.bucket);
    const list = byBucket.get(iso) ?? [];
    list.push(r);
    byBucket.set(iso, list);
  }
  const timeSeries = [...byBucket.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucket, bucketRows]) => {
      const s = buildKpiSummaryFromRows(bucketRows);
      return {
        bucket,
        sampleCount: s.sampleCount,
        firstPaintP95Ms: s.firstPaintP95Ms,
        firstCandlesP50Ms: s.firstCandlesP50Ms,
        firstCandlesP95Ms: s.firstCandlesP95Ms,
        apiDurationP95Ms: s.apiDurationP95Ms,
        cacheHitRatio: s.cacheHitRatio,
        errorRate: s.errorRate,
      };
    });

  // Slowest (symbol, timeframe) pairs
  const byPair = new Map<string, ChartPerfRow[]>();
  for (const r of rows) {
    const k = `${r.symbol}|${r.timeframe}`;
    const list = byPair.get(k) ?? [];
    list.push(r);
    byPair.set(k, list);
  }
  const slowestPairs = [...byPair.entries()]
    .map(([k, pairRows]) => {
      const [sym, tf] = k.split('|');
      const s = buildKpiSummaryFromRows(pairRows);
      return {
        symbol: sym,
        timeframe: tf,
        sampleCount: s.sampleCount,
        apiRequestCount: s.apiRequestCount,
        firstPaintP95Ms: s.firstPaintP95Ms,
        firstCandlesP50Ms: s.firstCandlesP50Ms,
        firstCandlesP95Ms: s.firstCandlesP95Ms,
        apiDurationP95Ms: s.apiDurationP95Ms,
        cacheHitRatio: s.cacheHitRatio,
        coldStartRate: s.coldStartRate,
        errorRate: s.errorRate,
      };
    })
    .sort((a, b) => (b.firstCandlesP95Ms ?? -1) - (a.firstCandlesP95Ms ?? -1))
    .slice(0, 20);

  // Comparison by perfMode (baseline vs optimized)
  const byModeMap = new Map<string, ChartPerfRow[]>();
  for (const r of rows) {
    const list = byModeMap.get(r.perf_mode) ?? [];
    list.push(r);
    byModeMap.set(r.perf_mode, list);
  }
  const byPerfMode = [...byModeMap.entries()].map(([perfMode, modeRows]) => ({
    perfMode,
    summary: buildKpiSummaryFromRows(modeRows),
  }));

  // Comparison by (buildVersion, perfMode)
  const byBuildMap = new Map<string, ChartPerfRow[]>();
  for (const r of rows) {
    const k = `${r.build_version}|${r.perf_mode}`;
    const list = byBuildMap.get(k) ?? [];
    list.push(r);
    byBuildMap.set(k, list);
  }
  const byBuildVersion = [...byBuildMap.entries()].map(([k, buildRows]) => {
    const [buildVersion, perfMode] = k.split('|');
    return {
      buildVersion,
      perfMode,
      summary: buildKpiSummaryFromRows(buildRows),
    };
  });

  return {
    from: safeFrom.toISOString(),
    to: safeTo.toISOString(),
    symbol: symbolFilter,
    timeframe: timeframeFilter,
    perfMode: perfModeFilter,
    percentilesApproximate: true,
    summary,
    timeSeries,
    slowestPairs,
    byPerfMode,
    byBuildVersion,
  };
}

export async function pruneOldChartAnalytics(retentionDays = 30): Promise<number> {
  const res = await query(
    `DELETE FROM chart_perf_hourly WHERE bucket < NOW() - ($1 || ' days')::interval`,
    [String(Math.max(1, retentionDays))]
  );
  return res.rowCount ?? 0;
}
