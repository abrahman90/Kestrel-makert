import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyLayoutSettingsToVisual,
  buildLayoutDataDocument,
  createAutosaveController,
  formatChartExportFilename,
  parseSharedLayoutRoute,
} from '../layoutHelpers';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('layoutHelpers (autosave debounce, 409 conflict handling, serialization)', () => {
  it('debounces rapid schedule() calls into a single save with the latest payload', async () => {
    const saved: string[] = [];
    const controller = createAutosaveController<string>({
      delayMs: 30,
      onSave: async (payload) => {
        saved.push(payload);
      },
    });

    controller.schedule('v1');
    controller.schedule('v2');
    controller.schedule('v3');
    assert.equal(controller.hasPending(), true);
    assert.equal(saved.length, 0);

    await wait(55);
    assert.deepEqual(saved, ['v3']);
    assert.equal(controller.hasPending(), false);
  });

  it('supports immediate flush() and cancel()', async () => {
    const saved: string[] = [];
    const controller = createAutosaveController<string>({
      delayMs: 200,
      onSave: async (payload) => {
        saved.push(payload);
      },
    });

    controller.schedule('draft-1');
    controller.cancel();
    assert.equal(controller.hasPending(), false);
    await wait(20);
    assert.deepEqual(saved, []);

    controller.schedule('draft-2');
    await controller.flush();
    assert.deepEqual(saved, ['draft-2']);
    assert.equal(controller.hasPending(), false);
  });

  it('detects HTTP 409 conflicts, notifies onConflict with serverVersion, and drops queued retries', async () => {
    const conflictVersions: number[] = [];
    const errors: unknown[] = [];
    let callCount = 0;

    const controller = createAutosaveController<string>({
      delayMs: 15,
      onSave: async () => {
        callCount += 1;
        await wait(25);
        throw { status: 409, currentVersion: 7, message: 'Version conflict' };
      },
      onConflict: (serverVersion) => {
        conflictVersions.push(serverVersion);
      },
      onError: (err) => {
        errors.push(err);
      },
    });

    // Start first save
    controller.schedule('stale-edit-1');
    await wait(20); // first save is now in-flight
    // Schedule another edit while the first save is in-flight
    controller.schedule('stale-edit-2');
    await wait(60); // wait for first save to reject with 409

    assert.deepEqual(conflictVersions, [7]);
    assert.equal(errors.length, 0);
    // Queued payload must be cleared on 409 so it does not keep hammering a stale version
    assert.equal(callCount, 1);
  });

  it('serializes layout documents safely and restores settings', () => {
    const doc = buildLayoutDataDocument({
      pairs: ['EUR/USD', 'BTC/USD', 'UNKNOWN', 'EUR/USD'],
      activePair: 'EUR/USD',
      pairStates: {
        'EUR/USD': {
          timeframe: '15m',
          visibleRange: { fromTime: 1700000000, toTime: 1700050000, visibleCount: 80, rightOffset: 12 },
        },
        UNKNOWN: { timeframe: '1h' },
      },
      chartType: 'candles',
      indicators: [{ id: 'ema20', label: 'EMA 20', shortName: 'EMA', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 20 } }],
      visualSettings: {
        showGrid: true,
        showPriceLine: true,
        showVolume: false,
        logScale: false,
        percentScale: true,
        autoScale: true,
        chartTheme: 'light',
        timezone: 'America/New_York',
        rightOffsetBars: 14,
        favoriteTimeframes: ['5m', '15m', '1h'],
      },
      ui: {
        rightPanelOpen: true,
        rightPanelTab: 'market',
        objectTreeOpen: false,
        hideAllDrawings: false,
        lockAllDrawings: false,
        crosshairEnabled: true,
      },
      validSymbols: new Set(['EUR/USD', 'BTC/USD']),
    });

    assert.deepEqual(doc.pairs, ['EUR/USD', 'BTC/USD']);
    assert.equal(doc.activePair, 'EUR/USD');
    assert.equal(doc.pairStates?.['UNKNOWN'], undefined);
    assert.equal(doc.settings?.scaleMode, 'percent');
    assert.equal(doc.settings?.chartTheme, 'light');
    assert.equal(doc.settings?.timezone, 'America/New_York');

    const restored = applyLayoutSettingsToVisual(doc, {
      showGrid: false,
      showPriceLine: false,
      showVolume: true,
      logScale: true,
      percentScale: false,
      autoScale: false,
      chartTheme: 'dark',
      timezone: 'UTC',
      rightOffsetBars: 10,
    });
    assert.equal(restored.chartTheme, 'light');
    assert.equal(restored.percentScale, true);
    assert.equal(restored.logScale, false);
    assert.equal(restored.timezone, 'America/New_York');
  });

  it('formats PNG export filenames and parses /shared/:token routes', () => {
    const dt = new Date(Date.UTC(2026, 11, 3, 10, 0, 0));
    assert.equal(formatChartExportFilename('EUR/USD', '15m', dt), 'EUR-USD_15m_2026-12-03.png');
    assert.equal(parseSharedLayoutRoute('/shared/AbCdEfGh12345678'), 'AbCdEfGh12345678');
    assert.equal(parseSharedLayoutRoute('/shared/short'), null);
    assert.equal(parseSharedLayoutRoute('/admin/users'), null);
  });
});
