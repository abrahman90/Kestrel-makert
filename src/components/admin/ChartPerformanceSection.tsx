import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Cpu,
  Gauge,
  HardDrive,
  Info,
  Layers,
  RefreshCw,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  AdminChartAnalyticsDto,
  AdminChartAnalyticsSeriesPoint,
  kestrelApi,
  KestrelApiError,
} from '../../api/kestrelApi';
import {
  computeBaselineVsOptimizedComparison,
  evaluateHigherIsBetter,
  evaluateLowerIsBetter,
  formatBytes,
  formatMs,
  formatPctChange,
  formatPercent,
  formatRate,
  MIN_COMPARISON_SAMPLES,
  resolveChartPerfThresholds,
  ThresholdStatus,
} from '../../utils/chartAnalyticsHelpers';
import { Button, Panel, SegmentedTabs, Select } from '../ui/DesignSystem';

type WindowPreset = '24h' | '7d';
type PerfModeFilter = 'ALL' | 'baseline' | 'optimized';

const TIMEFRAME_OPTIONS = [
  'ALL',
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
] as const;

const STATUS_BADGE_CLASSES: Record<ThresholdStatus, string> = {
  green: 'bg-[#089981]/15 text-[#089981] border-[#089981]/35',
  amber: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35',
  red: 'bg-[#F23645]/15 text-[#F23645] border-[#F23645]/35',
  neutral: 'bg-[var(--bg-panel)] text-[var(--text-muted)] border-[var(--border-subtle)]',
};

const STATUS_LABELS: Record<ThresholdStatus, string> = {
  green: 'Healthy',
  amber: 'Watch',
  red: 'Over target',
  neutral: 'No data',
};

function StatusBadge({ status, label }: { status: ThresholdStatus; label?: string }) {
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold leading-none ${STATUS_BADGE_CLASSES[status]}`}
    >
      {label ?? STATUS_LABELS[status]}
    </span>
  );
}

function DeltaPill({
  pct,
  lowerIsBetter = true,
}: {
  pct: number | null;
  lowerIsBetter?: boolean;
}) {
  if (pct === null || !Number.isFinite(pct)) {
    return <span className="font-mono text-[var(--text-muted)]">—</span>;
  }
  const improved = lowerIsBetter ? pct < 0 : pct > 0;
  const regressed = lowerIsBetter ? pct > 0 : pct < 0;
  const colorClass = improved
    ? 'text-[#089981] bg-[#089981]/12 border-[#089981]/30'
    : regressed
      ? 'text-[#F23645] bg-[#F23645]/12 border-[#F23645]/30'
      : 'text-[var(--text-secondary)] bg-[var(--bg-panel)] border-[var(--border-subtle)]';

  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-[11px] font-semibold tabular-nums ${colorClass}`}
    >
      {formatPctChange(pct)}
    </span>
  );
}

function formatBucketLabel(iso: string, windowPreset: WindowPreset): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (windowPreset === '7d') {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit' });
  }
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function LatencyTimeSeriesChart({
  points,
  targetMs,
  windowPreset,
}: {
  points: AdminChartAnalyticsSeriesPoint[];
  targetMs: number;
  windowPreset: WindowPreset;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 760;
  const height = 190;
  const padLeft = 52;
  const padRight = 16;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = useMemo(() => {
    let highest = targetMs * 1.15;
    for (const p of points) {
      if (p.firstCandlesP95Ms !== null && p.firstCandlesP95Ms > highest) {
        highest = p.firstCandlesP95Ms;
      }
      if (p.apiDurationP95Ms !== null && p.apiDurationP95Ms > highest) {
        highest = p.apiDurationP95Ms;
      }
    }
    return Math.ceil(highest / 100) * 100;
  }, [points, targetMs]);

  if (points.length === 0) {
    return (
      <div className="h-[190px] flex items-center justify-center text-xs text-[var(--text-muted)]">
        No hourly latency buckets in this time range.
      </div>
    );
  }

  const xAt = (idx: number) =>
    points.length === 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (points.length - 1)) * plotW;

  const yAt = (val: number) => padTop + plotH - Math.min(1, Math.max(0, val / maxVal)) * plotH;

  const buildPath = (getter: (p: AdminChartAnalyticsSeriesPoint) => number | null) => {
    const segments: string[] = [];
    let drawing = false;
    points.forEach((p, idx) => {
      const v = getter(p);
      if (v === null || !Number.isFinite(v)) {
        drawing = false;
        return;
      }
      const x = xAt(idx).toFixed(1);
      const y = yAt(v).toFixed(1);
      segments.push(`${drawing ? 'L' : 'M'}${x},${y}`);
      drawing = true;
    });
    return segments.join(' ');
  };

  const candlesPath = buildPath((p) => p.firstCandlesP95Ms);
  const apiPath = buildPath((p) => p.apiDurationP95Ms);
  const targetY = yAt(targetMs);
  const yTicks = [0, Math.round(maxVal * 0.5), maxVal];
  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-[#2962FF] inline-block" />
            ~p95 First Candles
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-[#06B6D4] inline-block" />
            ~p95 Candles API
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 border-t border-dashed border-[#F0B90B] inline-block" />
            Target ({formatMs(targetMs)})
          </span>
        </div>
        {hovered && (
          <div className="font-mono text-[10px] text-[var(--text-primary)] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded px-2 py-0.5">
            {formatBucketLabel(hovered.bucket, windowPreset)} · n={hovered.sampleCount} · Candles ~p95:{' '}
            <strong>{formatMs(hovered.firstCandlesP95Ms)}</strong> · API ~p95:{' '}
            <strong>{formatMs(hovered.apiDurationP95Ms)}</strong>
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[190px] overflow-visible select-none"
        role="img"
        aria-label="Hourly approximate p95 chart load and candles API latency"
      >
        {yTicks.map((tick) => {
          const y = yAt(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--border-subtle)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-[var(--text-muted)] text-[10px] font-mono"
              >
                {tick >= 1000 ? `${(tick / 1000).toFixed(1)}s` : `${tick}ms`}
              </text>
            </g>
          );
        })}

        {/* Target reference line */}
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={targetY}
          y2={targetY}
          stroke="#F0B90B"
          strokeWidth="1"
          strokeDasharray="4 4"
        />

        {apiPath && (
          <path d={apiPath} fill="none" stroke="#06B6D4" strokeWidth="1.75" strokeLinejoin="round" />
        )}
        {candlesPath && (
          <path
            d={candlesPath}
            fill="none"
            stroke="#2962FF"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}

        {points.map((p, idx) => {
          const cx = xAt(idx);
          const showLabel =
            points.length <= 6 ||
            idx === 0 ||
            idx === points.length - 1 ||
            idx === Math.floor(points.length / 2);
          return (
            <g
              key={p.bucket}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
              className="cursor-crosshair"
            >
              <rect
                x={cx - Math.max(8, plotW / Math.max(points.length, 1) / 2)}
                y={padTop}
                width={Math.max(16, plotW / Math.max(points.length, 1))}
                height={plotH}
                fill="transparent"
              />
              {p.firstCandlesP95Ms !== null && (
                <circle
                  cx={cx}
                  cy={yAt(p.firstCandlesP95Ms)}
                  r={hoveredIdx === idx ? 4 : 2.5}
                  fill="#2962FF"
                />
              )}
              {p.apiDurationP95Ms !== null && (
                <circle
                  cx={cx}
                  cy={yAt(p.apiDurationP95Ms)}
                  r={hoveredIdx === idx ? 3.5 : 2}
                  fill="#06B6D4"
                />
              )}
              {showLabel && (
                <text
                  x={cx}
                  y={height - 6}
                  textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                  className="fill-[var(--text-muted)] text-[10px] font-mono"
                >
                  {formatBucketLabel(p.bucket, windowPreset)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ChartPerformanceSection() {
  const [windowPreset, setWindowPreset] = useState<WindowPreset>('24h');
  const [perfModeFilter, setPerfModeFilter] = useState<PerfModeFilter>('ALL');
  const [timeframeFilter, setTimeframeFilter] = useState<string>('ALL');
  const [data, setData] = useState<AdminChartAnalyticsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const thresholds = useMemo(() => resolveChartPerfThresholds(), []);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const now = new Date();
      const hours = windowPreset === '7d' ? 24 * 7 : 24;
      const from = new Date(now.getTime() - hours * 3600 * 1000).toISOString();
      const res = await kestrelApi.getAdminChartAnalytics({
        from,
        to: now.toISOString(),
        perfMode: perfModeFilter === 'ALL' ? undefined : perfModeFilter,
        timeframe: timeframeFilter === 'ALL' ? undefined : timeframeFilter,
      });
      setData(res);
    } catch (err) {
      setError(
        err instanceof KestrelApiError ? err.message : 'Failed to load chart performance analytics'
      );
    } finally {
      setLoading(false);
    }
  }, [windowPreset, perfModeFilter, timeframeFilter]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const comparison = useMemo(
    () => computeBaselineVsOptimizedComparison(data?.byPerfMode ?? [], MIN_COMPARISON_SAMPLES),
    [data]
  );

  const summary = data?.summary;
  const hasRealData = Boolean(summary && summary.sampleCount > 0);

  return (
    <Panel className="p-4 space-y-4">
      {/* Header & Filters */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2 tracking-tight">
              <Gauge className="w-4 h-4 text-[#2962FF]" />
              Chart Performance Analytics
            </h2>
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-secondary)]"
              title="All p50, p95, and p99 latencies are linearly interpolated from merged fixed-bin histograms across hourly aggregate rows."
            >
              <Info className="w-3 h-3 text-[#2962FF]" />
              Approximate percentiles
            </span>
            {hasRealData && summary && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-secondary)]"
                title="Sampled event counts reflect the client sampling rate, not total un-sampled traffic."
              >
                Sample rate:{' '}
                <strong className="text-[var(--text-primary)]">
                  {formatPercent(summary.avgSampleRate, 0)}
                </strong>{' '}
                · {summary.sampleCount.toLocaleString()} sampled
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Client &amp; API chart telemetry from{' '}
            <span className="font-mono">/api/v1/admin/chart-analytics</span> (merged hourly
            histograms, 30-day retention)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs<WindowPreset>
            value={windowPreset}
            onChange={setWindowPreset}
            options={[
              { value: '24h', label: '24h' },
              { value: '7d', label: '7d' },
            ]}
          />
          <SegmentedTabs<PerfModeFilter>
            value={perfModeFilter}
            onChange={setPerfModeFilter}
            options={[
              { value: 'ALL', label: 'All modes' },
              { value: 'baseline', label: 'Baseline' },
              { value: 'optimized', label: 'Optimized' },
            ]}
          />
          <Select
            aria-label="Filter by timeframe"
            value={timeframeFilter}
            onChange={(e) => setTimeframeFilter(e.target.value)}
            className="h-7 text-xs font-mono"
          >
            {TIMEFRAME_OPTIONS.map((tf) => (
              <option key={tf} value={tf}>
                {tf === 'ALL' ? 'All timeframes' : tf}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={loading}
            onClick={() => void loadAnalytics()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 text-xs text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-2"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <Button type="button" size="xs" variant="secondary" onClick={() => void loadAnalytics()}>
            Retry
          </Button>
        </div>
      )}

      {/* Initial Loading State */}
      {loading && !data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] animate-pulse"
            />
          ))}
        </div>
      )}

      {/* Empty State when no real telemetry exists yet */}
      {!loading && !error && !hasRealData && (
        <div className="rounded-md bg-[var(--bg-canvas)] border border-dashed border-[var(--border-subtle)] p-8 text-center space-y-2">
          <BarChart3 className="w-7 h-7 text-[var(--text-muted)] mx-auto" />
          <div className="text-sm font-semibold text-[var(--text-primary)]">
            No chart performance telemetry recorded yet
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-lg mx-auto leading-relaxed">
            Open the trading chart workspace and switch symbols or timeframes to record real
            sessions. Telemetry flushes automatically every 30 seconds (and on page leave) with
            100% sampling for admin sessions.
          </p>
          <div className="text-[11px] font-mono text-[var(--text-muted)] pt-1">
            Window: last {windowPreset} · Mode: {perfModeFilter} · Timeframe: {timeframeFilter}
          </div>
        </div>
      )}

      {/* Real Data Content */}
      {hasRealData && data && summary && (
        <div className="space-y-4">
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {/* 1. Time to First Candles */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-[#2962FF]" />
                  First Candles (~p95)
                </span>
                <StatusBadge
                  status={evaluateLowerIsBetter(
                    summary.firstCandlesP95Ms,
                    thresholds.firstCandlesP95GreenMs,
                    thresholds.firstCandlesP95AmberMs
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatMs(summary.firstCandlesP95Ms)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>~p50: {formatMs(summary.firstCandlesP50Ms)}</span>
                <span>target ≤ {formatMs(thresholds.firstCandlesP95AmberMs)}</span>
              </div>
            </div>

            {/* 2. Time to First Paint */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#06B6D4]" />
                  First Canvas Paint (~p95)
                </span>
                <StatusBadge
                  status={evaluateLowerIsBetter(
                    summary.firstPaintP95Ms,
                    thresholds.firstPaintP95GreenMs,
                    thresholds.firstPaintP95AmberMs
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatMs(summary.firstPaintP95Ms)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>~p50: {formatMs(summary.firstPaintP50Ms)}</span>
                <span>target ≤ {formatMs(thresholds.firstPaintP95AmberMs)}</span>
              </div>
            </div>

            {/* 3. Candles API Latency & Payload */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#089981]" />
                  Candles API (~p95)
                </span>
                <StatusBadge
                  status={evaluateLowerIsBetter(
                    summary.apiDurationP95Ms,
                    thresholds.apiDurationP95GreenMs,
                    thresholds.apiDurationP95AmberMs
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatMs(summary.apiDurationP95Ms)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>~p50: {formatMs(summary.apiDurationP50Ms)}</span>
                <span>
                  {formatBytes(summary.avgTransferBytes)} wire ·{' '}
                  {formatPercent(summary.compactFormatShare, 0)} compact
                </span>
              </div>
            </div>

            {/* 4. Cache Hit Ratio */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#089981]" />
                  Cache Hit Ratio
                </span>
                <StatusBadge
                  status={evaluateHigherIsBetter(
                    summary.cacheHitRatio,
                    thresholds.cacheHitRatioGreenMin,
                    thresholds.cacheHitRatioAmberMin
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatPercent(summary.cacheHitRatio)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>
                  {summary.cacheHitCount.toLocaleString()} hit /{' '}
                  {summary.cacheMissCount.toLocaleString()} miss
                </span>
                <span>sampled reqs</span>
              </div>
            </div>

            {/* 5. Cold-Start Rate */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 text-[#F0B90B]" />
                  Cold-Start Rate
                </span>
                <StatusBadge
                  status={evaluateLowerIsBetter(
                    summary.coldStartRate,
                    thresholds.coldStartRateGreenMax,
                    thresholds.coldStartRateAmberMax
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatPercent(summary.coldStartRate)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>{summary.coldStartCount.toLocaleString()} cold</span>
                <span>refresh ~p95: {formatMs(summary.coldStartRefreshP95Ms)}</span>
              </div>
            </div>

            {/* 6. React Commits / sec */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-[#A855F7]" />
                  React Commits (~p50)
                </span>
                <StatusBadge
                  status={evaluateLowerIsBetter(
                    summary.reactCommitsPerSecP50,
                    thresholds.reactCommitsP50GreenMax,
                    thresholds.reactCommitsP50AmberMax
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatRate(summary.reactCommitsPerSecP50)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>chart ~p95: {formatRate(summary.reactCommitsPerSecP95)}</span>
                <span>provider ~p50: {formatRate(summary.platformCommitsPerSecP50)}</span>
              </div>
            </div>

            {/* 7. WebSocket Rate */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Wifi className="w-3.5 h-3.5 text-[#06B6D4]" />
                  WS Inbound Rate
                </span>
                <span className="text-[10px] font-mono text-[var(--text-muted)]">
                  avg {summary.avgWsSubscriptions !== null ? summary.avgWsSubscriptions.toFixed(1) : '—'} subs
                </span>
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatRate(summary.wsMsgsPerSecAvg)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>~p95: {formatRate(summary.wsMsgsPerSecP95)}</span>
                <span>{summary.wsReconnectCount.toLocaleString()} reconnects</span>
              </div>
            </div>

            {/* 8. JS Heap & Error Rate */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[#F23645]" />
                  Error Rate &amp; Heap
                </span>
                <StatusBadge
                  status={evaluateLowerIsBetter(
                    summary.errorRate,
                    thresholds.errorRateGreenMax,
                    thresholds.errorRateAmberMax
                  )}
                />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {formatPercent(summary.errorRate, 2)}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-between">
                <span>
                  {summary.apiErrorCount} err / {summary.apiAbortedCount} abort
                </span>
                <span>
                  heap ~p50:{' '}
                  {summary.jsHeapMedianMb !== null ? `${summary.jsHeapMedianMb.toFixed(0)}MB` : '—'}
                  {summary.jsHeapMaxMb !== null ? ` (max ${summary.jsHeapMaxMb.toFixed(0)})` : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Time-series latency chart */}
          <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Hourly Latency Trend ({windowPreset}) — Approximate Merged-Histogram Percentiles
              </h3>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                {data.timeSeries.length} bucket{data.timeSeries.length === 1 ? '' : 's'}
              </span>
            </div>
            <LatencyTimeSeriesChart
              points={data.timeSeries}
              targetMs={thresholds.firstCandlesP95AmberMs}
              windowPreset={windowPreset}
            />
          </div>

          {/* Before / After Comparison (perfMode & buildVersion) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Baseline vs Optimized */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Before / After Comparison (baseline vs optimized)
                </h3>
                <span className="text-[10px] font-mono text-[var(--text-muted)]">
                  baseline n={comparison.baselineSamples} · optimized n={comparison.optimizedSamples}
                </span>
              </div>

              {!comparison.eligible && (
                <div className="text-[11px] text-[var(--text-secondary)] bg-[var(--bg-panel)] border border-[var(--border-subtle)] rounded px-2.5 py-2 flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-[#2962FF] shrink-0 mt-0.5" />
                  <span>
                    Percentage change is shown only when both <code className="font-mono">baseline</code>{' '}
                    and <code className="font-mono">optimized</code> have at least{' '}
                    <strong className="font-mono">{MIN_COMPARISON_SAMPLES}</strong> sampled events
                    (currently baseline: {comparison.baselineSamples}, optimized:{' '}
                    {comparison.optimizedSamples}).
                  </span>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                      <th className="py-1.5 text-left font-medium">Metric</th>
                      <th className="py-1.5 text-right font-mono font-medium">Baseline</th>
                      <th className="py-1.5 text-right font-mono font-medium">Optimized</th>
                      <th className="py-1.5 text-right font-mono font-medium">% Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                    <tr>
                      <td className="py-1.5 font-sans text-[var(--text-secondary)]">
                        First Candles (~p95)
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatMs(comparison.baseline?.firstCandlesP95Ms)}
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatMs(comparison.optimized?.firstCandlesP95Ms)}
                      </td>
                      <td className="py-1.5 text-right">
                        {comparison.eligible ? (
                          <DeltaPill pct={comparison.deltas?.firstCandlesP95Pct ?? null} />
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-[var(--text-secondary)]">
                        First Paint (~p95)
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatMs(comparison.baseline?.firstPaintP95Ms)}
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatMs(comparison.optimized?.firstPaintP95Ms)}
                      </td>
                      <td className="py-1.5 text-right">
                        {comparison.eligible ? (
                          <DeltaPill pct={comparison.deltas?.firstPaintP95Pct ?? null} />
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-[var(--text-secondary)]">
                        Candles API (~p95)
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatMs(comparison.baseline?.apiDurationP95Ms)}
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatMs(comparison.optimized?.apiDurationP95Ms)}
                      </td>
                      <td className="py-1.5 text-right">
                        {comparison.eligible ? (
                          <DeltaPill pct={comparison.deltas?.apiDurationP95Pct ?? null} />
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-[var(--text-secondary)]">
                        React Commits/s (~p50)
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatRate(comparison.baseline?.reactCommitsPerSecP50)}
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatRate(comparison.optimized?.reactCommitsPerSecP50)}
                      </td>
                      <td className="py-1.5 text-right">
                        {comparison.eligible ? (
                          <DeltaPill pct={comparison.deltas?.reactCommitsP50Pct ?? null} />
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-[var(--text-secondary)]">
                        Cache Hit Ratio
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatPercent(comparison.baseline?.cacheHitRatio)}
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatPercent(comparison.optimized?.cacheHitRatio)}
                      </td>
                      <td className="py-1.5 text-right">
                        {comparison.eligible ? (
                          <DeltaPill
                            pct={comparison.deltas?.cacheHitRatioPct ?? null}
                            lowerIsBetter={false}
                          />
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-[var(--text-secondary)]">
                        Avg Transfer Bytes
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatBytes(comparison.baseline?.avgTransferBytes)}
                      </td>
                      <td className="py-1.5 text-right text-[var(--text-primary)]">
                        {formatBytes(comparison.optimized?.avgTransferBytes)}
                      </td>
                      <td className="py-1.5 text-right">
                        {comparison.eligible ? (
                          <DeltaPill pct={comparison.deltas?.avgTransferBytesPct ?? null} />
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* By Build Version */}
            <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Breakdown by Frontend Build Version
                </h3>
                <span className="text-[10px] font-mono text-[var(--text-muted)]">
                  {data.byBuildVersion.length} build{data.byBuildVersion.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                      <th className="py-1.5 text-left font-medium">Build</th>
                      <th className="py-1.5 text-left font-medium">Mode</th>
                      <th className="py-1.5 text-right font-mono font-medium">Samples</th>
                      <th className="py-1.5 text-right font-mono font-medium">Candles ~p95</th>
                      <th className="py-1.5 text-right font-mono font-medium">API ~p95</th>
                      <th className="py-1.5 text-right font-mono font-medium">Cache Hit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                    {data.byBuildVersion.map((b) => (
                      <tr key={`${b.buildVersion}-${b.perfMode}`}>
                        <td className="py-1.5 text-[var(--text-primary)] font-semibold">
                          {b.buildVersion}
                        </td>
                        <td className="py-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)]">
                            {b.perfMode}
                          </span>
                        </td>
                        <td className="py-1.5 text-right text-[var(--text-secondary)]">
                          {b.summary.sampleCount.toLocaleString()}
                        </td>
                        <td className="py-1.5 text-right text-[var(--text-primary)]">
                          {formatMs(b.summary.firstCandlesP95Ms)}
                        </td>
                        <td className="py-1.5 text-right text-[var(--text-primary)]">
                          {formatMs(b.summary.apiDurationP95Ms)}
                        </td>
                        <td className="py-1.5 text-right text-[var(--text-secondary)]">
                          {formatPercent(b.summary.cacheHitRatio)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Slowest (symbol, timeframe) Pairs Table */}
          <div className="p-3.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Slowest (Symbol, Timeframe) Pairs — Ordered by Approx. p95 First Candles
              </h3>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                Top {data.slowestPairs.length}
              </span>
            </div>
            {data.slowestPairs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No symbol/timeframe breakdowns yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                      <th className="py-1.5 text-left font-medium">Symbol</th>
                      <th className="py-1.5 text-left font-medium">TF</th>
                      <th className="py-1.5 text-right font-mono font-medium">Samples</th>
                      <th className="py-1.5 text-right font-mono font-medium">Paint ~p95</th>
                      <th className="py-1.5 text-right font-mono font-medium">Candles ~p50</th>
                      <th className="py-1.5 text-right font-mono font-medium">Candles ~p95</th>
                      <th className="py-1.5 text-right font-mono font-medium">API ~p95</th>
                      <th className="py-1.5 text-right font-mono font-medium">Cache Hit</th>
                      <th className="py-1.5 text-right font-mono font-medium">Cold Start</th>
                      <th className="py-1.5 text-right font-mono font-medium">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                    {data.slowestPairs.map((pair) => {
                      const status = evaluateLowerIsBetter(
                        pair.firstCandlesP95Ms,
                        thresholds.firstCandlesP95GreenMs,
                        thresholds.firstCandlesP95AmberMs
                      );
                      return (
                        <tr key={`${pair.symbol}-${pair.timeframe}`}>
                          <td className="py-1.5 font-semibold text-[var(--text-primary)]">
                            {pair.symbol}
                          </td>
                          <td className="py-1.5 text-[var(--text-secondary)]">{pair.timeframe}</td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {pair.sampleCount.toLocaleString()}
                          </td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {formatMs(pair.firstPaintP95Ms)}
                          </td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {formatMs(pair.firstCandlesP50Ms)}
                          </td>
                          <td className="py-1.5 text-right">
                            <span
                              className={
                                status === 'red'
                                  ? 'text-[#F23645] font-semibold'
                                  : status === 'amber'
                                    ? 'text-[#F0B90B] font-semibold'
                                    : 'text-[var(--text-primary)]'
                              }
                            >
                              {formatMs(pair.firstCandlesP95Ms)}
                            </span>
                          </td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {formatMs(pair.apiDurationP95Ms)}
                          </td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {formatPercent(pair.cacheHitRatio)}
                          </td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {formatPercent(pair.coldStartRate)}
                          </td>
                          <td className="py-1.5 text-right text-[var(--text-secondary)]">
                            {formatPercent(pair.errorRate, 2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}
