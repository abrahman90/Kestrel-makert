import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ChartMetricsBatchPayload,
  ChartTelemetryCollector,
  normalizeBackfillStatus,
  normalizeCacheHeader,
} from '../chartTelemetry';

describe('chartTelemetry', () => {
  it('defaults perfMode to baseline and respects admin vs non-admin sample rates', () => {
    const collector = new ChartTelemetryCollector({
      buildVersion: '1.0.0-test',
      nonAdminSampleRate: 0.1,
      randomSeed: 0.5,
    });

    assert.equal(collector.getPerfMode(), 'baseline');

    collector.configureUser({ authenticated: true, isAdmin: false });
    assert.equal(collector.isEnabled(), false);

    collector.configureUser({ authenticated: true, isAdmin: true });
    assert.equal(collector.isEnabled(), true);

    collector.configureUser({ authenticated: false, isAdmin: true });
    assert.equal(collector.isEnabled(), false);
    collector.dispose();
  });

  it('sends sampleRate with every flushed batch for both admin and sampled non-admin sessions', () => {
    const sent: ChartMetricsBatchPayload[] = [];
    const collector = new ChartTelemetryCollector({
      perfMode: 'baseline',
      buildVersion: '1.2.3',
      nonAdminSampleRate: 0.25,
      randomSeed: 0.1,
      transport: {
        send(batch) {
          sent.push(batch);
        },
      },
    });

    // Non-admin sampled in (0.1 < 0.25) -> sampleRate should be 0.25
    collector.configureUser({ authenticated: true, isAdmin: false });
    assert.equal(collector.isEnabled(), true);
    collector.recordError('ws_reconnect', { symbol: 'BTC/USD', timeframe: '1m' });
    collector.flush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].sampleRate, 0.25);

    // Admin session -> sampleRate should be 1.0
    collector.configureUser({ authenticated: true, isAdmin: true });
    collector.recordError('ws_reconnect', { symbol: 'BTC/USD', timeframe: '1m' });
    collector.flush();
    assert.equal(sent.length, 2);
    assert.equal(sent[1].sampleRate, 1.0);
    collector.dispose();
  });

  it('skips runtime_window sampling while document.hidden is true and resumes when visible', () => {
    let hidden = true;
    const collector = new ChartTelemetryCollector({
      perfMode: 'baseline',
      isDocumentHidden: () => hidden,
    });
    collector.configureUser({ authenticated: true, isAdmin: true });
    collector.beginChartLoad('GBP/JPY', '15m');
    collector.setWsSubscriptionCount(12);

    // While hidden, tick/commit counters accumulate then get skipped & reset
    collector.onWsMessage('tick');
    collector.onChartProfilerRender();
    collector.sampleRuntimeWindowNow();
    assert.equal(collector.getBufferedEvents().length, 0);

    // Once visible again, runtime_window sampling resumes cleanly
    hidden = false;
    collector.onWsMessage('tick');
    collector.onChartProfilerRender();
    collector.sampleRuntimeWindowNow();
    const events = collector.getBufferedEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'runtime_window');
    assert.equal(events[0].symbol, 'GBP/JPY');
    assert.equal(events[0].timeframe, '15m');
    collector.dispose();
  });

  it('records load lifecycle, cold-start resolution, and flushes in batches without PII or tokens', () => {
    const sent: Array<{ batch: ChartMetricsBatchPayload; keepalive: boolean }> = [];
    const collector = new ChartTelemetryCollector({
      perfMode: 'baseline',
      buildVersion: '2026.12.06',
      transport: {
        send(batch, options) {
          sent.push({ batch, keepalive: options.keepalive });
        },
      },
    });
    collector.configureUser({ authenticated: true, isAdmin: true });

    // 1. Cold-start load (empty candles + PENDING)
    const coldLoadId = collector.beginChartLoad('GBP/JPY', '15m');
    collector.markFirstCanvasPaint(coldLoadId);
    collector.recordCandlesApi({
      symbol: 'GBP/JPY',
      timeframe: '15m',
      format: 'compact',
      durationMs: 42.5,
      httpStatus: 200,
      cacheHeader: 'MISS',
      backfillStatus: 'PENDING',
      candleCount: 0,
      transferSizeBytes: 120,
      decodedSizeBytes: 2,
    });

    // Cold-start resolution on candles_refreshed
    collector.recordColdStartResolved('GBP/JPY', '15m');

    // 2. Normal cached load
    const cachedLoadId = collector.beginChartLoad('BTC/USD', '1m');
    collector.markFirstCanvasPaint(cachedLoadId);
    collector.recordCandlesApi({
      symbol: 'BTC/USD',
      timeframe: '1m',
      format: 'compact',
      durationMs: 18.2,
      httpStatus: 200,
      cacheHeader: 'HIT',
      backfillStatus: 'NONE',
      candleCount: 500,
      transferSizeBytes: 5120,
      decodedSizeBytes: 18500,
    });
    collector.markFirstCandlesDrawn(cachedLoadId);

    collector.recordError('candle_request_aborted', { symbol: 'ETH/USD', timeframe: '5m' });
    assert.equal(collector.getBufferedEvents().length, 4);

    collector.flush({ keepalive: true });
    assert.equal(collector.getBufferedEvents().length, 0);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].keepalive, true);
    assert.equal(sent[0].batch.perfMode, 'baseline');
    assert.equal(sent[0].batch.buildVersion, '2026.12.06');
    assert.equal(sent[0].batch.sampleRate, 1.0);

    const [coldEv, resolvedEv, cachedEv, errEv] = sent[0].batch.events;
    assert.equal(coldEv.kind, 'load');
    assert.equal(coldEv.coldStart, true);
    assert.equal(coldEv.cacheHeader, 'MISS');
    assert.equal(resolvedEv.kind, 'cold_start_resolved');
    assert.equal(typeof resolvedEv.coldStartRefreshMs, 'number');
    assert.equal(cachedEv.kind, 'load');
    assert.equal(cachedEv.coldStart, false);
    assert.equal(cachedEv.cacheHeader, 'HIT');
    assert.equal(typeof cachedEv.tClickToFirstPaintMs, 'number');
    assert.equal(typeof cachedEv.tClickToFirstCandlesMs, 'number');
    assert.equal(errEv.kind, 'error');
    assert.equal(errEv.errorType, 'candle_request_aborted');

    // Verify no PII/token fields exist in serialized JSON
    const serialized = JSON.stringify(sent[0].batch);
    assert.equal(serialized.includes('token'), false);
    assert.equal(serialized.includes('email'), false);
    collector.dispose();
  });

  it('keeps telemetry overhead below 1% CPU and does zero per-tick buffering or React commits', () => {
    const flushedBatches: ChartMetricsBatchPayload[] = [];
    const collector = new ChartTelemetryCollector({
      perfMode: 'baseline',
      isDocumentHidden: () => false,
      transport: {
        send(batch) {
          flushedBatches.push(batch);
        },
      },
    });
    collector.configureUser({ authenticated: true, isAdmin: true });
    collector.beginChartLoad('BTC/USD', '1m');
    collector.setWsSubscriptionCount(31);

    // Simulate a heavy 10-second workload: 10,000 ticks + 1,000 candle msgs + 1,000 profiler renders + 20 chart loads
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) {
      collector.onWsMessage('tick');
    }
    for (let i = 0; i < 1_000; i++) {
      collector.onWsMessage('candle');
      collector.onChartProfilerRender();
      collector.onPlatformProfilerRender();
    }
    // Zero events buffered during hot-path increments
    assert.equal(collector.getBufferedEvents().length, 0);

    for (let i = 0; i < 20; i++) {
      const id = collector.beginChartLoad('BTC/USD', '1m');
      collector.markFirstCanvasPaint(id);
      collector.recordCandlesApi({
        symbol: 'BTC/USD',
        timeframe: '1m',
        format: 'compact',
        durationMs: 25,
        httpStatus: 200,
        cacheHeader: 'HIT',
        backfillStatus: 'NONE',
        candleCount: 500,
      });
      collector.markFirstCandlesDrawn(id);
    }
    collector.sampleRuntimeWindowNow();
    collector.flush();
    const elapsedMs = performance.now() - t0;

    // 1% of a 10,000ms window is 100ms; telemetry should take well under 100ms
    assert.ok(
      elapsedMs < 100,
      `Expected telemetry overhead < 1% of 10s window (<100ms), took ${elapsedMs.toFixed(2)}ms`
    );
    assert.equal(flushedBatches.length, 1);
    const runtimeEv = flushedBatches[0].events.find((e) => e.kind === 'runtime_window');
    assert.ok(runtimeEv);
    assert.equal(runtimeEv.wsSubscriptionCount, 31);
    assert.ok((runtimeEv.wsTickMsgsPerSec ?? 0) > 0);
    assert.ok((runtimeEv.chartCommitsPerSec ?? 0) > 0);
    assert.ok((runtimeEv.platformCommitsPerSec ?? 0) > 0);
    collector.dispose();
  });

  it('never throws if transport fails synchronously or asynchronously', () => {
    const throwingSync = new ChartTelemetryCollector({
      transport: {
        send() {
          throw new Error('network boom');
        },
      },
    });
    throwingSync.configureUser({ authenticated: true, isAdmin: true });
    throwingSync.recordError('ws_reconnect', { symbol: 'BTC/USD', timeframe: '1m' });
    assert.doesNotThrow(() => throwingSync.flush());
    throwingSync.dispose();

    const rejectingAsync = new ChartTelemetryCollector({
      transport: {
        send() {
          return Promise.reject(new Error('503 unavailable'));
        },
      },
    });
    rejectingAsync.configureUser({ authenticated: true, isAdmin: true });
    rejectingAsync.recordError('candle_request_failed', { symbol: 'BTC/USD', timeframe: '1m', httpStatus: 503 });
    assert.doesNotThrow(() => rejectingAsync.flush());
    rejectingAsync.dispose();
  });

  it('normalizes cache and backfill headers safely', () => {
    assert.equal(normalizeCacheHeader('hit'), 'HIT');
    assert.equal(normalizeCacheHeader('MISS'), 'MISS');
    assert.equal(normalizeCacheHeader(null), 'NONE');
    assert.equal(normalizeBackfillStatus('pending'), 'PENDING');
    assert.equal(normalizeBackfillStatus('refreshing'), 'REFRESHING');
    assert.equal(normalizeBackfillStatus('unknown'), 'NONE');
  });
});
