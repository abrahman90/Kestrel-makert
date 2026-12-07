import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle, ChartDrawing, PositionDrawingData } from '../../types/market';
import {
  ensureDrawingTimestamps,
  indexToTimeSec,
  resolvePointFractionalIndex,
  resolvePositionForCandles,
  timeToFractionalIndex,
} from '../drawingTimeAnchor';
import { mergeRemoteAndLocalDrawings } from '../drawingStorage';
import { computeCandleCountdownState } from '../candleTimer';
import { decodeHtmlEntities } from '../newsSymbolMatcher';
import {
  applyTemplateConfigToDrawing,
  clearLastUsedToolStyle,
  DEFAULT_DRAWING_TEMPLATES,
  extractTemplateConfigFromDrawing,
  getDefaultConfigForTool,
  hasStyleChangeInPatch,
  sanitizeTemplateConfigForBackend,
  saveLastUsedToolStyle,
} from '../../data/drawingTemplatesCatalog';

function makeCandleSeries(startTimeSec: number, stepSec: number, count: number, basePrice = 208.2): Candle[] {
  return Array.from({ length: count }, (_, i) => ({
    time: startTimeSec + i * stepSec,
    open: basePrice,
    high: basePrice + 0.25,
    low: basePrice - 0.25,
    close: basePrice + 0.05,
    volume: 1000,
  }));
}

describe('drawingTimeAnchor — Long/Short Position stays anchored across timeframe changes', () => {
  const baseEpoch = 1764806400; // 2025-12-04T00:00:00Z
  const candles1h = makeCandleSeries(baseEpoch, 3600, 100);
  // 15m series covers the same end range with 4x granularity
  const candles15m = makeCandleSeries(baseEpoch, 900, 400);
  // 5m series covers the same range with 12x granularity
  const candles5m = makeCandleSeries(baseEpoch, 300, 1200);

  it('keeps exact entry/TP/SL prices and start/end times across 1H -> 15m -> 5m -> 1H', () => {
    // Place Long Position on 1H from bar 40 to bar 52 (12 hours wide)
    const startTime = candles1h[40].time;
    const endTime = candles1h[52].time;
    const origPos: PositionDrawingData = {
      entryPrice: 208.175,
      takeProfit: 208.888,
      stopLoss: 207.819,
      startTime,
      endTime,
      startIndex: 40,
      endIndex: 52,
      positionSize: 10000,
      profitColor: '#2962FF',
      lossColor: '#787B86',
      entryColor: '#2962FF',
    };
    const pts = [
      { index: 40, price: 208.175, time: startTime },
      { index: 52, price: 208.888, time: endTime },
    ];

    // Switch to 15m: bar indices must become 160..208 (4x wider in candles = 48 bars)
    const on15m = resolvePositionForCandles(origPos, pts, candles15m, '15m');
    assert.equal(on15m.entryPrice, 208.175);
    assert.equal(on15m.takeProfit, 208.888);
    assert.equal(on15m.stopLoss, 207.819);
    assert.equal(on15m.startTime, startTime);
    assert.equal(on15m.endTime, endTime);
    assert.equal(on15m.startIndex, 160);
    assert.equal(on15m.endIndex, 208);
    assert.equal(on15m.endIndex - on15m.startIndex, 48);

    // Switch to 5m: bar indices must become 480..624 (12x wider = 144 bars)
    const on5m = resolvePositionForCandles(origPos, pts, candles5m, '5m');
    assert.equal(on5m.startIndex, 480);
    assert.equal(on5m.endIndex, 624);
    assert.equal(on5m.entryPrice, 208.175);

    // Switch back to 1H: exact original 40..52 restored!
    const back1h = resolvePositionForCandles(on5m, pts, candles1h, '1h');
    assert.equal(back1h.startIndex, 40);
    assert.equal(back1h.endIndex, 52);
    assert.equal(back1h.startTime, startTime);
    assert.equal(back1h.endTime, endTime);
  });

  it('interpolates fractional index cleanly when a 15m timestamp sits between 1H bars', () => {
    const midTime = candles1h[40].time + 1800; // 30 minutes past bar 40
    const idx = timeToFractionalIndex(midTime, candles1h, '1h');
    assert.equal(idx, 40.5);
    assert.equal(indexToTimeSec(40.5, candles1h, '1h'), midTime);
  });

  it('projects smoothly into future right whitespace and past left boundary', () => {
    const lastIdx = candles1h.length - 1;
    const futureTime = candles1h[lastIdx].time + 3600 * 5;
    assert.equal(timeToFractionalIndex(futureTime, candles1h, '1h'), lastIdx + 5);
    assert.equal(indexToTimeSec(lastIdx + 5, candles1h, '1h'), futureTime);

    const pastTime = candles1h[0].time - 3600 * 3;
    assert.equal(timeToFractionalIndex(pastTime, candles1h, '1h'), -3);
  });

  it('prefers canonical point.time over stale point.index when resolving generic drawings', () => {
    const pt = { index: 40, price: 208.5, time: candles1h[40].time };
    assert.equal(resolvePointFractionalIndex(pt, candles15m, '15m'), 160);
  });

  it('stamps missing timestamps without clobbering existing canonical timestamps', () => {
    const drawing: ChartDrawing = {
      id: 'd1',
      symbol: 'GBP/JPY',
      tool: 'trendline',
      category: 'lines',
      name: 'Trendline 1',
      groupName: 'Default',
      points: [
        { index: 10, price: 208.1 },
        { index: 20, price: 208.9, time: candles1h[25].time },
      ],
      color: '#2962FF',
      lineWidth: 2,
      lineStyle: 'solid',
      opacity: 1,
      visible: true,
      locked: false,
    };
    const stamped = ensureDrawingTimestamps(drawing, candles1h, '1h');
    assert.equal(stamped.points[0].time, candles1h[10].time);
    assert.equal(stamped.points[1].time, candles1h[25].time); // preserved!
  });
});

describe('drawingStorage — drawings and edited colors persist across refresh until deleted', () => {
  const baseDrawing: ChartDrawing = {
    id: 'srv-1',
    symbol: 'GBP/JPY',
    tool: 'long_position',
    category: 'forecasting',
    name: 'Long Position 1',
    groupName: 'Trade Setups',
    points: [
      { index: 40, price: 208.175, time: 1764850000 },
      { index: 52, price: 208.888, time: 1764893200 },
    ],
    color: '#2962FF',
    lineWidth: 1.5,
    lineStyle: 'solid',
    opacity: 0.9,
    visible: true,
    locked: false,
    version: 1,
    positionData: {
      entryPrice: 208.175,
      takeProfit: 208.888,
      stopLoss: 207.819,
      startTime: 1764850000,
      endTime: 1764893200,
      startIndex: 40,
      endIndex: 52,
      positionSize: 10000,
      profitColor: '#089981',
      lossColor: '#F23645',
      entryColor: '#2962FF',
    },
  };

  it('preserves local color edits when remote still has the same version', () => {
    const editedLocal: ChartDrawing = {
      ...baseDrawing,
      color: '#A855F7',
      positionData: {
        ...baseDrawing.positionData!,
        profitColor: '#2962FF',
        lossColor: '#787B86',
      },
    };
    const merged = mergeRemoteAndLocalDrawings([baseDrawing], [editedLocal], new Set());
    assert.equal(merged.length, 1);
    assert.equal(merged[0].color, '#A855F7');
    assert.equal(merged[0].positionData?.profitColor, '#2962FF');
    assert.equal(merged[0].positionData?.lossColor, '#787B86');
  });

  it('removes explicitly deleted drawings and retains unsynced local drawings', () => {
    const unsyncedLocal: ChartDrawing = {
      ...baseDrawing,
      id: 'dr-local-temp-99',
      points: [
        { index: 50, price: 209.1, time: 1764900000 },
        { index: 60, price: 209.9, time: 1764936000 },
      ],
      positionData: {
        ...baseDrawing.positionData!,
        startTime: 1764900000,
        endTime: 1764936000,
      },
    };
    const merged = mergeRemoteAndLocalDrawings(
      [baseDrawing],
      [baseDrawing, unsyncedLocal],
      new Set(['srv-1'])
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'dr-local-temp-99');
  });
});

describe('computeCandleCountdownState — stops & hides countdown when market is closed', () => {
  it('returns inactive/null immediately when instrument status is Closed', () => {
    const nowMs = Date.UTC(2026, 11, 5, 3, 57, 40);
    const state = computeCandleCountdownState('1h', 'Closed', Math.floor(nowMs / 1000) - 600, nowMs);
    assert.equal(state.active, false);
    assert.equal(state.label, null);
    assert.equal(state.remainingSeconds, null);
  });

  it('returns inactive/null when latest candle is stale (>2 intervals old)', () => {
    const nowMs = Date.UTC(2026, 11, 5, 10, 0, 0);
    const staleCandleSec = Math.floor(nowMs / 1000) - 3600 * 5;
    const state = computeCandleCountdownState('1h', 'Open', staleCandleSec, nowMs);
    assert.equal(state.active, false);
    assert.equal(state.label, null);
  });

  it('ticks accurately against latest candle close time when market is Open', () => {
    const candleOpenSec = Math.floor(Date.UTC(2026, 11, 5, 10, 0, 0) / 1000);
    const nowMs = (candleOpenSec + 300) * 1000; // 5 minutes into a 15m candle => 10:00 left
    const state = computeCandleCountdownState('15m', 'Open', candleOpenSec, nowMs);
    assert.equal(state.active, true);
    assert.equal(state.remainingSeconds, 600);
    assert.equal(state.label, '10:00');
  });
});

describe('decodeHtmlEntities — cleans escaped news headlines', () => {
  it('decodes hex, decimal, and named HTML entities cleanly', () => {
    assert.equal(
      decodeHtmlEntities('UK&#x27;s PM warned of &quot;AI&quot; &amp; FX &#39;risks&#39;'),
      `UK's PM warned of "AI" & FX 'risks'`
    );
  });
});

describe('drawingTemplatesCatalog — auto-remembers last edited tool style', () => {
  it('reuses edited Long Position colors and stats settings on the next drawing automatically', () => {
    clearLastUsedToolStyle();
    const editedLong: ChartDrawing = {
      id: 'pos-1',
      symbol: 'GBP/JPY',
      tool: 'long_position',
      category: 'forecasting',
      name: 'Long Position 1',
      groupName: 'Trade Setups',
      points: [
        { index: 10, price: 208.175, time: 1764850000 },
        { index: 20, price: 209.208, time: 1764886000 },
      ],
      color: '#2962FF',
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 0.9,
      visible: true,
      locked: false,
      positionData: {
        entryPrice: 208.175,
        takeProfit: 209.208,
        stopLoss: 207.819,
        startTime: 1764850000,
        endTime: 1764886000,
        startIndex: 10,
        endIndex: 20,
        positionSize: 5000,
        profitColor: '#2962FF',
        lossColor: '#787B86',
        entryColor: '#787B86',
        showPriceLabels: true,
        compactStats: true,
        alwaysShowStats: false,
      },
    };

    assert.equal(
      hasStyleChangeInPatch({ positionData: editedLong.positionData }),
      true
    );
    assert.equal(
      hasStyleChangeInPatch({ points: editedLong.points }, editedLong),
      false
    );

    saveLastUsedToolStyle('long_position', extractTemplateConfigFromDrawing(editedLong));

    const nextCfg = getDefaultConfigForTool('long_position', DEFAULT_DRAWING_TEMPLATES, 'light');
    assert.equal(nextCfg.positionStyle?.profitColor, '#2962FF');
    assert.equal(nextCfg.positionStyle?.lossColor, '#787B86');
    assert.equal(nextCfg.positionStyle?.entryColor, '#787B86');
    assert.equal(nextCfg.positionStyle?.positionSize, 5000);
    assert.equal(nextCfg.positionStyle?.compactStats, true);
    assert.equal(nextCfg.positionStyle?.alwaysShowStats, false);

    clearLastUsedToolStyle();
  });

  it('saves and applies Trendline templates with label text (e.g. BOS / CHOCH) and sanitizes backend payload', () => {
    const bosTrendline: ChartDrawing = {
      id: 'tl-1',
      symbol: 'GBP/JPY',
      tool: 'trendline',
      category: 'lines',
      name: 'Trendline 1',
      groupName: 'Default',
      points: [
        { index: 10, price: 208.5, time: 1764850000 },
        { index: 22, price: 208.5, time: 1764860800 },
      ],
      color: '#131722',
      textColor: '#131722',
      lineWidth: 2,
      lineStyle: 'dashed',
      opacity: 1,
      fontFamily: 'Inter',
      fontSize: 12,
      textAlign: 'center',
      textVAlign: 'top',
      text: 'BOS',
      labelText: 'BOS',
      visible: true,
      locked: false,
    };

    const extracted = extractTemplateConfigFromDrawing(bosTrendline, { includeText: true });
    assert.equal(extracted.text, 'BOS');
    assert.equal(extracted.textVAlign, 'top');
    assert.equal(extracted.lineStyle, 'dashed');
    assert.equal(extracted.lineWidth, 2);

    const backendSafe = sanitizeTemplateConfigForBackend(extracted);
    assert.equal('text' in backendSafe, false);
    assert.equal('textVAlign' in backendSafe, false);
    assert.equal(backendSafe.color, '#131722');

    const freshTrendline: ChartDrawing = {
      ...bosTrendline,
      id: 'tl-2',
      color: '#2962FF',
      lineStyle: 'solid',
      text: '',
      labelText: '',
    };
    const patch = applyTemplateConfigToDrawing(freshTrendline, extracted);
    assert.equal(patch.text, 'BOS');
    assert.equal(patch.labelText, 'BOS');
    assert.equal(patch.lineStyle, 'dashed');
    assert.equal(patch.color, '#131722');
  });
});
