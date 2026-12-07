import type {
  AdminChartAnalyticsKpiSummary,
  AdminChartAnalyticsModeComparison,
} from '../api/kestrelApi';

export type ThresholdStatus = 'green' | 'amber' | 'red' | 'neutral';

export interface ChartPerfThresholds {
  firstPaintP95GreenMs: number;
  firstPaintP95AmberMs: number;
  firstCandlesP95GreenMs: number;
  firstCandlesP95AmberMs: number;
  apiDurationP95GreenMs: number;
  apiDurationP95AmberMs: number;
  cacheHitRatioGreenMin: number;
  cacheHitRatioAmberMin: number;
  coldStartRateGreenMax: number;
  coldStartRateAmberMax: number;
  reactCommitsP50GreenMax: number;
  reactCommitsP50AmberMax: number;
  errorRateGreenMax: number;
  errorRateAmberMax: number;
}

export const DEFAULT_CHART_PERF_THRESHOLDS: ChartPerfThresholds = {
  firstPaintP95GreenMs: 300,
  firstPaintP95AmberMs: 500,
  firstCandlesP95GreenMs: 600,
  firstCandlesP95AmberMs: 1000,
  apiDurationP95GreenMs: 200,
  apiDurationP95AmberMs: 400,
  cacheHitRatioGreenMin: 0.7,
  cacheHitRatioAmberMin: 0.4,
  coldStartRateGreenMax: 0.05,
  coldStartRateAmberMax: 0.15,
  reactCommitsP50GreenMax: 5,
  reactCommitsP50AmberMax: 15,
  errorRateGreenMax: 0.01,
  errorRateAmberMax: 0.05,
};

export const MIN_COMPARISON_SAMPLES = 30;

function readNumericEnv(key: string): number | undefined {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const raw = env?.[key];
    if (raw === undefined || raw.trim() === '') return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function resolveChartPerfThresholds(
  overrides?: Partial<ChartPerfThresholds>
): ChartPerfThresholds {
  const firstPaintTarget = readNumericEnv('VITE_CHART_TARGET_FIRST_PAINT_P95_MS');
  const firstCandlesTarget = readNumericEnv('VITE_CHART_TARGET_FIRST_CANDLES_P95_MS');
  const errorRateTarget = readNumericEnv('VITE_CHART_TARGET_ERROR_RATE');

  return {
    ...DEFAULT_CHART_PERF_THRESHOLDS,
    ...(firstPaintTarget !== undefined
      ? {
          firstPaintP95GreenMs: Math.round(firstPaintTarget * 0.6),
          firstPaintP95AmberMs: firstPaintTarget,
        }
      : {}),
    ...(firstCandlesTarget !== undefined
      ? {
          firstCandlesP95GreenMs: Math.round(firstCandlesTarget * 0.6),
          firstCandlesP95AmberMs: firstCandlesTarget,
        }
      : {}),
    ...(errorRateTarget !== undefined
      ? {
          errorRateGreenMax: errorRateTarget,
          errorRateAmberMax: Math.min(1, errorRateTarget * 3),
        }
      : {}),
    ...overrides,
  };
}

export function evaluateLowerIsBetter(
  value: number | null | undefined,
  greenMax: number,
  amberMax: number
): ThresholdStatus {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'neutral';
  }
  if (value <= greenMax) return 'green';
  if (value <= amberMax) return 'amber';
  return 'red';
}

export function evaluateHigherIsBetter(
  value: number | null | undefined,
  greenMin: number,
  amberMin: number
): ThresholdStatus {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'neutral';
  }
  if (value >= greenMin) return 'green';
  if (value >= amberMin) return 'amber';
  return 'red';
}

export interface ModeComparisonDeltas {
  firstPaintP95Pct: number | null;
  firstCandlesP95Pct: number | null;
  apiDurationP95Pct: number | null;
  reactCommitsP50Pct: number | null;
  cacheHitRatioPct: number | null;
  errorRatePct: number | null;
  avgTransferBytesPct: number | null;
}

export interface BaselineVsOptimizedResult {
  eligible: boolean;
  minSamples: number;
  baseline: AdminChartAnalyticsKpiSummary | null;
  optimized: AdminChartAnalyticsKpiSummary | null;
  baselineSamples: number;
  optimizedSamples: number;
  deltas: ModeComparisonDeltas | null;
}

export function percentChange(
  baselineValue: number | null | undefined,
  optimizedValue: number | null | undefined
): number | null {
  if (
    baselineValue === null ||
    baselineValue === undefined ||
    optimizedValue === null ||
    optimizedValue === undefined ||
    !Number.isFinite(baselineValue) ||
    !Number.isFinite(optimizedValue) ||
    baselineValue === 0
  ) {
    return null;
  }
  return ((optimizedValue - baselineValue) / Math.abs(baselineValue)) * 100;
}

/**
 * Computes baseline vs optimized percentage changes ONLY when BOTH modes have at least
 * {@code minSamples} (default 30) recorded samples. Prevents noisy or misleading deltas
 * from small sample sizes.
 */
export function computeBaselineVsOptimizedComparison(
  byPerfMode: AdminChartAnalyticsModeComparison[],
  minSamples = MIN_COMPARISON_SAMPLES
): BaselineVsOptimizedResult {
  const baseline = byPerfMode.find((m) => m.perfMode === 'baseline')?.summary ?? null;
  const optimized = byPerfMode.find((m) => m.perfMode === 'optimized')?.summary ?? null;

  const baselineSamples = baseline?.sampleCount ?? 0;
  const optimizedSamples = optimized?.sampleCount ?? 0;
  const eligible =
    baseline !== null &&
    optimized !== null &&
    baselineSamples >= minSamples &&
    optimizedSamples >= minSamples;

  if (!eligible || !baseline || !optimized) {
    return {
      eligible: false,
      minSamples,
      baseline,
      optimized,
      baselineSamples,
      optimizedSamples,
      deltas: null,
    };
  }

  return {
    eligible: true,
    minSamples,
    baseline,
    optimized,
    baselineSamples,
    optimizedSamples,
    deltas: {
      firstPaintP95Pct: percentChange(baseline.firstPaintP95Ms, optimized.firstPaintP95Ms),
      firstCandlesP95Pct: percentChange(baseline.firstCandlesP95Ms, optimized.firstCandlesP95Ms),
      apiDurationP95Pct: percentChange(baseline.apiDurationP95Ms, optimized.apiDurationP95Ms),
      reactCommitsP50Pct: percentChange(
        baseline.reactCommitsPerSecP50,
        optimized.reactCommitsPerSecP50
      ),
      cacheHitRatioPct: percentChange(baseline.cacheHitRatio, optimized.cacheHitRatio),
      errorRatePct: percentChange(baseline.errorRate, optimized.errorRate),
      avgTransferBytesPct: percentChange(baseline.avgTransferBytes, optimized.avgTransferBytes),
    },
  };
}

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)} ms`;
}

export function formatPercent(ratio: number | null | undefined, digits = 1): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatRate(value: number | null | undefined, unit = '/s'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}${unit}`;
}

export function formatPctChange(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}
