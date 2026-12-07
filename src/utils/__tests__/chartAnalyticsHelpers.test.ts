import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AdminChartAnalyticsKpiSummary } from '../../api/kestrelApi';
import {
  computeBaselineVsOptimizedComparison,
  DEFAULT_CHART_PERF_THRESHOLDS,
  evaluateHigherIsBetter,
  evaluateLowerIsBetter,
  formatBytes,
  formatMs,
  formatPctChange,
  formatPercent,
  formatRate,
  MIN_COMPARISON_SAMPLES,
  resolveChartPerfThresholds,
} from '../chartAnalyticsHelpers';

function makeSummary(overrides: Partial<AdminChartAnalyticsKpiSummary> = {}): AdminChartAnalyticsKpiSummary {
  return {
    sampleCount: 50,
    avgSampleRate: 1.0,
    apiRequestCount: 50,
    firstPaintP50Ms: 180,
    firstPaintP95Ms: 420,
    firstPaintP99Ms: 510,
    firstCandlesP50Ms: 450,
    firstCandlesP95Ms: 1200,
    firstCandlesP99Ms: 1500,
    apiDurationP50Ms: 110,
    apiDurationP95Ms: 280,
    apiDurationP99Ms: 360,
    coldStartRefreshP50Ms: 900,
    coldStartRefreshP95Ms: 1800,
    cacheHitCount: 30,
    cacheMissCount: 20,
    cacheHitRatio: 0.6,
    coldStartCount: 2,
    coldStartRate: 0.04,
    compactFormatShare: 1.0,
    avgTransferBytes: 8000,
    avgDecodedBytes: 32000,
    reactCommitsPerSecP50: 12,
    reactCommitsPerSecP95: 25,
    platformCommitsPerSecP50: 14,
    wsMsgsPerSecAvg: 24,
    wsMsgsPerSecP95: 45,
    avgWsSubscriptions: 31,
    jsHeapMedianMb: 120,
    jsHeapMaxMb: 165,
    apiErrorCount: 0,
    apiAbortedCount: 1,
    wsReconnectCount: 0,
    errorRate: 0.02,
    ...overrides,
  };
}

describe('chartAnalyticsHelpers', () => {
  it('evaluates green, amber, red, and neutral thresholds accurately', () => {
    assert.equal(evaluateLowerIsBetter(250, 300, 500), 'green');
    assert.equal(evaluateLowerIsBetter(450, 300, 500), 'amber');
    assert.equal(evaluateLowerIsBetter(501, 300, 500), 'red');
    assert.equal(evaluateLowerIsBetter(null, 300, 500), 'neutral');

    assert.equal(evaluateHigherIsBetter(0.85, 0.7, 0.4), 'green');
    assert.equal(evaluateHigherIsBetter(0.55, 0.7, 0.4), 'amber');
    assert.equal(evaluateHigherIsBetter(0.39, 0.7, 0.4), 'red');
    assert.equal(evaluateHigherIsBetter(undefined, 0.7, 0.4), 'neutral');
  });

  it('supports configurable threshold overrides', () => {
    const custom = resolveChartPerfThresholds({
      firstCandlesP95AmberMs: 800,
      firstCandlesP95GreenMs: 400,
    });
    assert.equal(custom.firstCandlesP95AmberMs, 800);
    assert.equal(custom.firstCandlesP95GreenMs, 400);
    assert.equal(custom.firstPaintP95AmberMs, DEFAULT_CHART_PERF_THRESHOLDS.firstPaintP95AmberMs);
  });

  it('withholds baseline vs optimized percentage change unless BOTH modes have at least 30 samples', () => {
    assert.equal(MIN_COMPARISON_SAMPLES, 30);

    // Baseline has 40, optimized has 29 -> NOT eligible
    const insufficient = computeBaselineVsOptimizedComparison([
      { perfMode: 'baseline', summary: makeSummary({ sampleCount: 40, firstCandlesP95Ms: 1200 }) },
      { perfMode: 'optimized', summary: makeSummary({ sampleCount: 29, firstCandlesP95Ms: 480 }) },
    ]);
    assert.equal(insufficient.eligible, false);
    assert.equal(insufficient.deltas, null);
    assert.equal(insufficient.baselineSamples, 40);
    assert.equal(insufficient.optimizedSamples, 29);

    // Only baseline present -> NOT eligible
    const baselineOnly = computeBaselineVsOptimizedComparison([
      { perfMode: 'baseline', summary: makeSummary({ sampleCount: 100 }) },
    ]);
    assert.equal(baselineOnly.eligible, false);
    assert.equal(baselineOnly.deltas, null);

    // Both >= 30 -> eligible and computes accurate deltas
    const eligible = computeBaselineVsOptimizedComparison([
      {
        perfMode: 'baseline',
        summary: makeSummary({
          sampleCount: 30,
          firstPaintP95Ms: 500,
          firstCandlesP95Ms: 1000,
          apiDurationP95Ms: 200,
          reactCommitsPerSecP50: 20,
          cacheHitRatio: 0.5,
          avgTransferBytes: 10000,
        }),
      },
      {
        perfMode: 'optimized',
        summary: makeSummary({
          sampleCount: 30,
          firstPaintP95Ms: 200,
          firstCandlesP95Ms: 400,
          apiDurationP95Ms: 100,
          reactCommitsPerSecP50: 4,
          cacheHitRatio: 0.8,
          avgTransferBytes: 4000,
        }),
      },
    ]);
    assert.equal(eligible.eligible, true);
    assert.ok(eligible.deltas);
    assert.equal(eligible.deltas.firstPaintP95Pct, -60);
    assert.equal(eligible.deltas.firstCandlesP95Pct, -60);
    assert.equal(eligible.deltas.apiDurationP95Pct, -50);
    assert.equal(eligible.deltas.reactCommitsP50Pct, -80);
    assert.ok(Math.abs((eligible.deltas.cacheHitRatioPct ?? 0) - 60) < 0.0001);
    assert.equal(eligible.deltas.avgTransferBytesPct, -60);
  });

  it('formats durations, percentages, bytes, rates, and percentage deltas cleanly', () => {
    assert.equal(formatMs(420.4), '420 ms');
    assert.equal(formatMs(1250), '1.25s');
    assert.equal(formatMs(null), '—');

    assert.equal(formatPercent(0.842), '84.2%');
    assert.equal(formatPercent(null), '—');

    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');

    assert.equal(formatRate(12.34), '12.3/s');
    assert.equal(formatPctChange(-42.5), '-42.5%');
    assert.equal(formatPctChange(15.2), '+15.2%');
  });
});
