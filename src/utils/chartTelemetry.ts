/**
 * Lightweight, zero-PII, non-blocking chart performance telemetry module.
 *
 * Measures chart load latency (via performance.mark/measure), candles API headers/sizes,
 * cold-start backfill recovery, React Profiler commit rates (10s windows), WebSocket
 * message rates/subscriptions, optional JS heap size, and transport errors.
 *
 * Buffers events and flushes in batches every 30s and on pagehide (fetch keepalive / sendBeacon).
 * Never allocates per tick, never triggers React re-renders, and never throws into UI callers.
 */

export type ChartPerfMode = 'baseline' | 'optimized';
export type ChartMetricEventKind = 'load' | 'cold_start_resolved' | 'runtime_window' | 'error';
export type ChartTelemetryErrorType =
  | 'candle_request_failed'
  | 'candle_request_aborted'
  | 'ws_reconnect';

export interface ChartMetricEventPayload {
  kind: ChartMetricEventKind;
  ts: number;
  symbol: string;
  timeframe: string;
  tClickToFirstPaintMs?: number;
  tClickToFirstCandlesMs?: number;
  apiDurationMs?: number;
  transferSizeBytes?: number;
  decodedSizeBytes?: number;
  format?: 'full' | 'compact';
  cacheHeader?: 'HIT' | 'MISS' | 'NONE';
  backfillStatus?: 'NONE' | 'PENDING' | 'REFRESHING';
  httpStatus?: number;
  coldStart?: boolean;
  coldStartRefreshMs?: number;
  chartCommitsPerSec?: number;
  platformCommitsPerSec?: number;
  wsSubscriptionCount?: number;
  wsTickMsgsPerSec?: number;
  wsCandleMsgsPerSec?: number;
  jsHeapMb?: number;
  errorType?: ChartTelemetryErrorType;
}

export interface ChartMetricsBatchPayload {
  perfMode: ChartPerfMode;
  buildVersion: string;
  sampleRate: number;
  events: ChartMetricEventPayload[];
}

export interface CandlesApiObservation {
  symbol: string;
  timeframe: string;
  format: 'full' | 'compact';
  durationMs: number;
  httpStatus: number;
  cacheHeader: 'HIT' | 'MISS' | 'NONE';
  backfillStatus: 'NONE' | 'PENDING' | 'REFRESHING';
  candleCount: number;
  transferSizeBytes?: number;
  decodedSizeBytes?: number;
}

export interface ChartTelemetryTransport {
  send: (batch: ChartMetricsBatchPayload, options: { keepalive: boolean }) => Promise<void> | void;
}

interface PendingLoadSession {
  id: number;
  symbol: string;
  timeframe: string;
  startMark: string;
  startedAtPerfMs: number;
  firstPaintMs?: number;
  firstCandlesMs?: number;
  api?: CandlesApiObservation;
  flushed: boolean;
}

interface PerformanceMemoryLike {
  usedJSHeapSize?: number;
}

const FLUSH_INTERVAL_MS = 30_000;
const RUNTIME_WINDOW_MS = 10_000;
const MAX_BATCH_EVENTS = 50;
const MAX_BUFFER_EVENTS = 100;

function readEnv(key: string): string | undefined {
  try {
    // Use static literal import.meta.env.VITE_* accesses so Vite's production/dev define
    // pass replaces them reliably (dynamic env[key] returns undefined in bundled builds).
    const staticEnv = import.meta.env as Record<string, string | undefined> | undefined;
    switch (key) {
      case 'VITE_CHART_PERF_MODE':
        return import.meta.env?.VITE_CHART_PERF_MODE ?? staticEnv?.[key];
      case 'VITE_APP_BUILD_VERSION':
        return import.meta.env?.VITE_APP_BUILD_VERSION ?? staticEnv?.[key];
      case 'VITE_CHART_TELEMETRY_SAMPLE_RATE':
        return import.meta.env?.VITE_CHART_TELEMETRY_SAMPLE_RATE ?? staticEnv?.[key];
      case 'VITE_API_BASE_URL':
        return import.meta.env?.VITE_API_BASE_URL ?? staticEnv?.[key];
      default:
        return staticEnv?.[key];
    }
  } catch {
    return undefined;
  }
}

function resolveDefaultPerfMode(): ChartPerfMode {
  const raw = readEnv('VITE_CHART_PERF_MODE')?.trim().toLowerCase();
  return raw === 'optimized' ? 'optimized' : 'baseline';
}

function resolveDefaultBuildVersion(): string {
  const raw = readEnv('VITE_APP_BUILD_VERSION')?.trim();
  if (raw && /^[A-Za-z0-9._+-]{1,32}$/.test(raw)) {
    return raw;
  }
  return '0.0.0-dev';
}

function resolveDefaultNonAdminSampleRate(): number {
  const raw = readEnv('VITE_CHART_TELEMETRY_SAMPLE_RATE');
  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return parsed;
    }
  }
  return 0.25;
}

function resolveApiBase(): string {
  const base = readEnv('VITE_API_BASE_URL') || 'http://localhost:8080/api/v1';
  return base.replace(/\/$/, '');
}

function nowPerfMs(): number {
  try {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
  } catch {
    // ignore
  }
  return Date.now();
}

function safeMark(name: string): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark(name);
    }
  } catch {
    // ignore
  }
}

function safeMeasureMs(name: string, startMark: string, endMark: string, fallbackMs: number): number {
  try {
    if (typeof performance !== 'undefined' && typeof performance.measure === 'function') {
      const entry = performance.measure(name, startMark, endMark);
      const duration = entry && typeof entry.duration === 'number' ? entry.duration : fallbackMs;
      try {
        performance.clearMarks?.(endMark);
        performance.clearMeasures?.(name);
      } catch {
        // ignore cleanup errors
      }
      if (Number.isFinite(duration) && duration >= 0) {
        return Math.round(duration * 10) / 10;
      }
    }
  } catch {
    // ignore
  }
  return Math.max(0, Math.round(fallbackMs * 10) / 10);
}

function readJsHeapMb(): number | undefined {
  try {
    const mem = (performance as unknown as { memory?: PerformanceMemoryLike })?.memory;
    if (mem && typeof mem.usedJSHeapSize === 'number' && Number.isFinite(mem.usedJSHeapSize) && mem.usedJSHeapSize > 0) {
      return Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
    }
  } catch {
    // non-Chromium browsers do not expose performance.memory
  }
  return undefined;
}

export function normalizeCacheHeader(raw: string | null | undefined): 'HIT' | 'MISS' | 'NONE' {
  const upper = raw?.trim().toUpperCase();
  if (upper === 'HIT') return 'HIT';
  if (upper === 'MISS') return 'MISS';
  return 'NONE';
}

export function normalizeBackfillStatus(raw: string | null | undefined): 'NONE' | 'PENDING' | 'REFRESHING' {
  const upper = raw?.trim().toUpperCase();
  if (upper === 'PENDING') return 'PENDING';
  if (upper === 'REFRESHING') return 'REFRESHING';
  return 'NONE';
}

export class ChartTelemetryCollector {
  private perfMode: ChartPerfMode;
  private buildVersion: string;
  private nonAdminSampleRate: number;
  private activeSampleRate = 1.0;
  private isAdmin = false;
  private authenticated = false;
  private sampledIn = false;
  private randomSeed: number;
  private isDocumentHiddenFn: () => boolean;

  private activeSymbol = '';
  private activeTimeframe = '';
  private loadSeq = 0;
  private pendingLoad: PendingLoadSession | null = null;
  private coldStartsByKey = new Map<string, number>();

  // Plain integer counters updated on hot paths (zero allocations per tick or commit)
  private chartCommitCount = 0;
  private platformCommitCount = 0;
  private wsTickCount = 0;
  private wsCandleCount = 0;
  private wsSubscriptionCount = 0;
  private windowStartedAtMs = nowPerfMs();

  private buffer: ChartMetricEventPayload[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private runtimeWindowTimer: ReturnType<typeof setInterval> | null = null;
  private lifecycleBound = false;
  private tokenGetter: () => string | null = () => null;
  private customTransport: ChartTelemetryTransport | null = null;

  constructor(opts?: {
    perfMode?: ChartPerfMode;
    buildVersion?: string;
    nonAdminSampleRate?: number;
    randomSeed?: number;
    transport?: ChartTelemetryTransport;
    isDocumentHidden?: () => boolean;
  }) {
    this.perfMode = opts?.perfMode ?? resolveDefaultPerfMode();
    this.buildVersion = opts?.buildVersion ?? resolveDefaultBuildVersion();
    this.nonAdminSampleRate = opts?.nonAdminSampleRate ?? resolveDefaultNonAdminSampleRate();
    this.randomSeed = opts?.randomSeed ?? Math.random();
    this.customTransport = opts?.transport ?? null;
    this.isDocumentHiddenFn =
      opts?.isDocumentHidden ??
      (() => typeof document !== 'undefined' && Boolean(document.hidden));
  }

  setTokenGetter(getter: () => string | null): void {
    this.tokenGetter = getter;
  }

  setTransport(transport: ChartTelemetryTransport | null): void {
    this.customTransport = transport;
  }

  setPerfMode(mode: ChartPerfMode): void {
    this.perfMode = mode;
  }

  getPerfMode(): ChartPerfMode {
    return this.perfMode;
  }

  getBuildVersion(): string {
    return this.buildVersion;
  }

  isEnabled(): boolean {
    return this.authenticated && this.sampledIn;
  }

  configureUser(opts: { authenticated: boolean; isAdmin: boolean; nonAdminSampleRate?: number }): void {
    try {
      this.authenticated = opts.authenticated;
      this.isAdmin = opts.isAdmin;
      if (typeof opts.nonAdminSampleRate === 'number' && Number.isFinite(opts.nonAdminSampleRate)) {
        this.nonAdminSampleRate = Math.max(0, Math.min(1, opts.nonAdminSampleRate));
      }
      const rate = this.isAdmin ? 1.0 : this.nonAdminSampleRate;
      this.activeSampleRate = Math.max(0.0001, Math.min(1.0, rate > 0 ? rate : 1.0));
      this.sampledIn = this.authenticated && rate > 0 && (rate >= 1.0 || this.randomSeed < rate);

      if (this.sampledIn) {
        this.startBackgroundLoops();
      } else {
        this.stopBackgroundLoops();
        this.buffer.length = 0;
      }
    } catch {
      // never break caller
    }
  }

  beginChartLoad(symbol: string, timeframe: string): number {
    try {
      const sym = symbol.trim().toUpperCase();
      const tf = timeframe.trim();
      this.activeSymbol = sym;
      this.activeTimeframe = tf;
      if (!this.isEnabled()) {
        return 0;
      }
      this.loadSeq += 1;
      const id = this.loadSeq;
      const startMark = `kestrel:chart:start:${id}`;
      safeMark(startMark);
      this.pendingLoad = {
        id,
        symbol: sym,
        timeframe: tf,
        startMark,
        startedAtPerfMs: nowPerfMs(),
        flushed: false,
      };
      return id;
    } catch {
      return 0;
    }
  }

  markFirstCanvasPaint(loadId: number): void {
    try {
      if (!this.isEnabled() || !this.pendingLoad || this.pendingLoad.id !== loadId) {
        return;
      }
      if (this.pendingLoad.firstPaintMs !== undefined) {
        return;
      }
      const endMark = `kestrel:chart:paint:${loadId}`;
      safeMark(endMark);
      const elapsed = nowPerfMs() - this.pendingLoad.startedAtPerfMs;
      this.pendingLoad.firstPaintMs = safeMeasureMs(
        `kestrel:chart:click-to-paint:${loadId}`,
        this.pendingLoad.startMark,
        endMark,
        elapsed
      );
    } catch {
      // ignore
    }
  }

  recordCandlesApi(observation: CandlesApiObservation): void {
    try {
      if (!this.isEnabled()) {
        return;
      }
      const sym = observation.symbol.trim().toUpperCase();
      const tf = observation.timeframe.trim();
      const isColdStart = observation.candleCount === 0 && observation.backfillStatus === 'PENDING';
      if (isColdStart) {
        this.coldStartsByKey.set(`${sym}|${tf}`, nowPerfMs());
      }

      if (
        this.pendingLoad &&
        !this.pendingLoad.flushed &&
        this.pendingLoad.symbol === sym &&
        this.pendingLoad.timeframe === tf
      ) {
        this.pendingLoad.api = observation;
        // If cold start returned 0 candles, emit the load event immediately rather than waiting for candles drawn
        if (isColdStart) {
          this.emitPendingLoad(this.pendingLoad);
        }
        return;
      }

      // Standalone candles fetch (e.g., scroll-left pagination or range jump)
      this.enqueue({
        kind: 'load',
        ts: Date.now(),
        symbol: sym,
        timeframe: tf,
        apiDurationMs: Math.max(0, Math.round(observation.durationMs * 10) / 10),
        transferSizeBytes: observation.transferSizeBytes,
        decodedSizeBytes: observation.decodedSizeBytes,
        format: observation.format,
        cacheHeader: observation.cacheHeader,
        backfillStatus: observation.backfillStatus,
        httpStatus: observation.httpStatus,
        coldStart: isColdStart,
      });
    } catch {
      // ignore
    }
  }

  markFirstCandlesDrawn(loadId: number): void {
    try {
      if (!this.isEnabled() || !this.pendingLoad || this.pendingLoad.id !== loadId || this.pendingLoad.flushed) {
        return;
      }
      const endMark = `kestrel:chart:candles:${loadId}`;
      safeMark(endMark);
      const elapsed = nowPerfMs() - this.pendingLoad.startedAtPerfMs;
      this.pendingLoad.firstCandlesMs = safeMeasureMs(
        `kestrel:chart:click-to-candles:${loadId}`,
        this.pendingLoad.startMark,
        endMark,
        elapsed
      );
      this.emitPendingLoad(this.pendingLoad);
    } catch {
      // ignore
    }
  }

  recordColdStartResolved(symbol: string, timeframe: string): void {
    try {
      if (!this.isEnabled()) {
        return;
      }
      const sym = symbol.trim().toUpperCase();
      const tf = timeframe.trim();
      const key = `${sym}|${tf}`;
      const startedAt = this.coldStartsByKey.get(key);
      if (startedAt === undefined) {
        return;
      }
      this.coldStartsByKey.delete(key);
      const elapsedMs = Math.max(0, Math.round((nowPerfMs() - startedAt) * 10) / 10);
      this.enqueue({
        kind: 'cold_start_resolved',
        ts: Date.now(),
        symbol: sym,
        timeframe: tf,
        coldStartRefreshMs: elapsedMs,
      });
    } catch {
      // ignore
    }
  }

  recordError(
    errorType: ChartTelemetryErrorType,
    opts?: { symbol?: string; timeframe?: string; httpStatus?: number }
  ): void {
    try {
      if (!this.isEnabled()) {
        return;
      }
      const sym = (opts?.symbol || this.activeSymbol || '').trim().toUpperCase();
      const tf = (opts?.timeframe || this.activeTimeframe || '1m').trim();
      if (!sym) {
        return;
      }
      this.enqueue({
        kind: 'error',
        ts: Date.now(),
        symbol: sym,
        timeframe: tf,
        errorType,
        httpStatus: opts?.httpStatus,
      });
    } catch {
      // ignore
    }
  }

  // React <Profiler onRender> callbacks: O(1) single integer increment only
  readonly onChartProfilerRender = (): void => {
    this.chartCommitCount += 1;
  };

  readonly onPlatformProfilerRender = (): void => {
    this.platformCommitCount += 1;
  };

  // WebSocket hot-path counter: O(1) single integer increment, zero allocations
  onWsMessage(type: 'tick' | 'candle'): void {
    if (type === 'tick') {
      this.wsTickCount += 1;
    } else {
      this.wsCandleCount += 1;
    }
  }

  setWsSubscriptionCount(count: number): void {
    if (Number.isFinite(count) && count >= 0) {
      this.wsSubscriptionCount = Math.floor(count);
    }
  }

  sampleRuntimeWindowNow(): void {
    try {
      const now = nowPerfMs();
      const elapsedSec = Math.max(0.5, (now - this.windowStartedAtMs) / 1000);
      const chartCommits = this.chartCommitCount;
      const platformCommits = this.platformCommitCount;
      const tickMsgs = this.wsTickCount;
      const candleMsgs = this.wsCandleCount;

      this.chartCommitCount = 0;
      this.platformCommitCount = 0;
      this.wsTickCount = 0;
      this.wsCandleCount = 0;
      this.windowStartedAtMs = now;

      // Skip runtime_window sampling while tab is backgrounded / hidden
      if (this.isDocumentHiddenFn()) {
        return;
      }

      if (!this.isEnabled() || !this.activeSymbol || !this.activeTimeframe) {
        return;
      }

      const heapMb = readJsHeapMb();
      this.enqueue({
        kind: 'runtime_window',
        ts: Date.now(),
        symbol: this.activeSymbol,
        timeframe: this.activeTimeframe,
        chartCommitsPerSec: Math.round((chartCommits / elapsedSec) * 100) / 100,
        platformCommitsPerSec: Math.round((platformCommits / elapsedSec) * 100) / 100,
        wsSubscriptionCount: this.wsSubscriptionCount,
        wsTickMsgsPerSec: Math.round((tickMsgs / elapsedSec) * 100) / 100,
        wsCandleMsgsPerSec: Math.round((candleMsgs / elapsedSec) * 100) / 100,
        ...(heapMb !== undefined ? { jsHeapMb: heapMb } : {}),
      });
    } catch {
      // ignore
    }
  }

  getBufferedEvents(): readonly ChartMetricEventPayload[] {
    return this.buffer;
  }

  flush(options?: { keepalive?: boolean }): void {
    try {
      if (!this.isEnabled() || this.buffer.length === 0) {
        return;
      }
      const events = this.buffer.splice(0, MAX_BATCH_EVENTS);
      const payload: ChartMetricsBatchPayload = {
        perfMode: this.perfMode,
        buildVersion: this.buildVersion,
        sampleRate: this.activeSampleRate,
        events,
      };
      const keepalive = Boolean(options?.keepalive);

      if (this.customTransport) {
        Promise.resolve(this.customTransport.send(payload, { keepalive })).catch(() => {
          // drop silently on failure
        });
        return;
      }

      this.sendDefault(payload, keepalive);
    } catch {
      // never throw into UI
    }
  }

  dispose(): void {
    this.stopBackgroundLoops();
    this.buffer.length = 0;
    this.pendingLoad = null;
    this.coldStartsByKey.clear();
  }

  private emitPendingLoad(session: PendingLoadSession): void {
    session.flushed = true;
    try {
      performance.clearMarks?.(session.startMark);
    } catch {
      // ignore
    }
    const api = session.api;
    const isColdStart = Boolean(api && api.candleCount === 0 && api.backfillStatus === 'PENDING');
    this.enqueue({
      kind: 'load',
      ts: Date.now(),
      symbol: session.symbol,
      timeframe: session.timeframe,
      ...(session.firstPaintMs !== undefined ? { tClickToFirstPaintMs: session.firstPaintMs } : {}),
      ...(session.firstCandlesMs !== undefined ? { tClickToFirstCandlesMs: session.firstCandlesMs } : {}),
      ...(api
        ? {
            apiDurationMs: Math.max(0, Math.round(api.durationMs * 10) / 10),
            ...(api.transferSizeBytes !== undefined ? { transferSizeBytes: api.transferSizeBytes } : {}),
            ...(api.decodedSizeBytes !== undefined ? { decodedSizeBytes: api.decodedSizeBytes } : {}),
            format: api.format,
            cacheHeader: api.cacheHeader,
            backfillStatus: api.backfillStatus,
            httpStatus: api.httpStatus,
            coldStart: isColdStart,
          }
        : {}),
    });
  }

  private enqueue(event: ChartMetricEventPayload): void {
    if (this.buffer.length >= MAX_BUFFER_EVENTS) {
      this.buffer.shift();
    }
    this.buffer.push(event);
    if (this.buffer.length >= MAX_BATCH_EVENTS) {
      this.flush({ keepalive: false });
    }
  }

  private sendDefault(batch: ChartMetricsBatchPayload, keepalive: boolean): void {
    const token = this.tokenGetter();
    if (!token) {
      return;
    }
    const url = `${resolveApiBase()}/analytics/chart-metrics`;
    const body = JSON.stringify(batch);

    // Use fetch with keepalive (supports Authorization Bearer header on both normal and pagehide flushes)
    if (typeof fetch === 'function') {
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body,
        keepalive,
      }).catch(() => {
        // telemetry must never break or block the UI
      });
      return;
    }

    // Fallback for environments without fetch
    if (keepalive && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      } catch {
        // ignore
      }
    }
  }

  private readonly handlePageHide = (): void => {
    this.sampleRuntimeWindowNow();
    this.flush({ keepalive: true });
  };

  private readonly handleVisibilityChange = (): void => {
    if (!this.isDocumentHiddenFn()) {
      // Reset counters when tab becomes visible again so hidden-tab idle time doesn't skew rates
      this.chartCommitCount = 0;
      this.platformCommitCount = 0;
      this.wsTickCount = 0;
      this.wsCandleCount = 0;
      this.windowStartedAtMs = nowPerfMs();
    }
  };

  private startBackgroundLoops(): void {
    if (typeof window === 'undefined') {
      return;
    }
    if (!this.runtimeWindowTimer) {
      this.windowStartedAtMs = nowPerfMs();
      this.runtimeWindowTimer = setInterval(() => {
        this.sampleRuntimeWindowNow();
      }, RUNTIME_WINDOW_MS);
    }
    if (!this.flushTimer) {
      this.flushTimer = setInterval(() => {
        this.flush({ keepalive: false });
      }, FLUSH_INTERVAL_MS);
    }
    if (!this.lifecycleBound) {
      window.addEventListener('pagehide', this.handlePageHide);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.handleVisibilityChange);
      }
      this.lifecycleBound = true;
    }
  }

  private stopBackgroundLoops(): void {
    if (this.runtimeWindowTimer) {
      clearInterval(this.runtimeWindowTimer);
      this.runtimeWindowTimer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.lifecycleBound && typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageHide);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      }
      this.lifecycleBound = false;
    }
  }
}

export const chartTelemetry = new ChartTelemetryCollector();
