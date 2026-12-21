import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../../types/market';
import { evaluatePineScript, extractPineInputs, parsePineHeader } from '../pineScriptEngine';

function makeHourlyCandles(days = 3): Candle[] {
  // Start Monday 2026-12-14 00:00 UTC
  const startSec = Math.floor(Date.UTC(2026, 11, 14, 0, 0, 0) / 1000);
  const total = days * 24;
  const out: Candle[] = [];
  let price = 207.5;
  for (let i = 0; i < total; i++) {
    const open = price;
    const delta = Math.sin(i * 0.45) * 0.25;
    const close = Number((open + delta).toFixed(3));
    const high = Number((Math.max(open, close) + 0.12).toFixed(3));
    const low = Number((Math.min(open, close) - 0.12).toFixed(3));
    out.push({
      time: startSec + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + i * 25,
    });
    price = close;
  }
  return out;
}

const LUXALGO_SESSIONS_SCRIPT = `
//@version=6
indicator("Sessions [LuxAlgo]", "LuxAlgo - Sessions", overlay = true, max_bars_back = 500)
string TOP_RIGHT = "Top Right"
string SMALL = "Small"
bool showSessionAInput = input.bool(true, "Enable")
string sessionANameInput = input.string("New York", "Name")
string sessionATimeInput = input.session("1300-2200", "Hours")
bool sessionARangeInput = input.bool(true, "Range")
bool sessionATrendlineInput = input.bool(true, "Trendline")
bool sessionAMeanInput = input.bool(true, "Mean")
bool sessionAVwapInput = input.bool(true, "VWAP")
bool sessionAMaxMinInput = input.bool(true, "Max/Min")

bool showSessionBInput = input.bool(true, "Enable")
string sessionBNameInput = input.string("London", "Name")
string sessionBTimeInput = input.session("0700-1600", "Hours")
bool sessionBRangeInput = input.bool(true, "Range")

bool showSessionCInput = input.bool(true, "Enable")
string sessionCNameInput = input.string("Tokyo", "Name")
string sessionCTimeInput = input.session("0000-0900", "Hours")
bool sessionCRangeInput = input.bool(true, "Range")

bool showSessionDInput = input.bool(true, "Enable")
string sessionDNameInput = input.string("Sydney", "Name")
string sessionDTimeInput = input.session("2100-0600", "Hours")
bool sessionDRangeInput = input.bool(true, "Range")

int timezoneOffsetInput = input.int(0, "UTC (+/-)")
bool useExchangeTimezoneInput = input.bool(false, "Use Exchange Timezone")
int rangeTransparencyInput = input.int(90, "Range Area Transparency")
bool showRangeOutlineInput = input.bool(true, "Range Outline")
bool showRangeLabelInput = input.bool(true, "Range Label")
color sessionAColorInput = input.color(#ff5d00, "New York")
color sessionBColorInput = input.color(#2157f3, "London")
color sessionCColorInput = input.color(#e91e63, "Tokyo")
color sessionDColorInput = input.color(#ffeb3b, "Sydney")
bool dashboardInput = input.bool(true, "Dashboard")
bool advancedDashboardInput = input.bool(true, "Advanced")
string dashboardPositionInput = input.string(TOP_RIGHT, "Position")
string dashboardSizeInput = input.string(SMALL, "Size")
bool showSessionDividerInput = input.bool(true, "Show Sessions Divider")
bool showDayDividerInput = input.bool(true, "Show Daily Divider")
`;

describe('pineScriptEngine', () => {
  it('parses Pine indicator headers accurately', () => {
    const h = parsePineHeader(LUXALGO_SESSIONS_SCRIPT);
    assert.equal(h.title, 'Sessions [LuxAlgo]');
    assert.equal(h.shortTitle, 'LuxAlgo - Sessions');
    assert.equal(h.overlay, true);
  });

  it('evaluates LuxAlgo Sessions v6 into session boxes (including overnight Sydney), daily dividers, lines, VWAP, Max/Min, and dashboard', () => {
    const candles = makeHourlyCandles(3);
    const res = evaluatePineScript(LUXALGO_SESSIONS_SCRIPT, candles, 'UTC');

    assert.equal(res.ok, true);
    assert.equal(res.shortTitle, 'LuxAlgo - Sessions');

    // Every one of the 4 sessions must produce range boxes with its exact color and label
    const labels = new Set(res.boxes.map((b) => b.label));
    assert.ok(labels.has('New York'));
    assert.ok(labels.has('London'));
    assert.ok(labels.has('Tokyo'));
    assert.ok(labels.has('Sydney'));

    const nyBoxes = res.boxes.filter((b) => b.label === 'New York');
    assert.equal(nyBoxes.length, 3);
    assert.equal(nyBoxes[0].fillColor, '#ff5d00');
    assert.equal(nyBoxes[0].borderStyle, 'dotted');
    assert.ok(nyBoxes[0].top > nyBoxes[0].bottom);

    // Daily dividers + weekday labels (3 days -> 2 day boundaries: Tuesday, Wednesday)
    const dayLines = res.lines.filter((l) => l.extend === 'both');
    assert.equal(dayLines.length, 2);
    assert.deepEqual(
      res.topLabels.map((t) => t.text),
      ['Tuesday', 'Wednesday']
    );

    // Session A had Trendline + Mean + VWAP + Max/Min enabled
    const nonExtendedLines = res.lines.filter((l) => l.extend !== 'both');
    assert.ok(nonExtendedLines.length >= 6, 'Expected NY trendlines + means');
    assert.ok(res.series.some((s) => s.name === 'New York VWAP'));
    assert.ok(res.series.some((s) => s.name === 'New York High'));
    assert.ok(res.series.some((s) => s.name === 'New York Low'));

    // Dashboard rendered with 4 session rows and 5 advanced columns
    assert.ok(res.dashboard);
    assert.equal(res.dashboard.headers.length, 5);
    assert.equal(res.dashboard.rows.length, 4);
    assert.equal(res.dashboard.position, 'top_right');

    // Bottom session dividers present
    assert.ok(res.bottomMarkers.length > 0);
  });

  it('evaluates general Pine scripts with ta.ema, ta.highest, ta.lowest, plot, and hline', () => {
    const candles = makeHourlyCandles(3);
    const emaScript = `
//@version=5
indicator("Kestrel EMA 20/50 Cross", overlay=true)
fastLen = input.int(10, "Fast EMA")
slowLen = input.int(20, "Slow EMA")
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast EMA", color=color.new(#2962FF, 0), linewidth=2)
plot(slow, "Slow EMA", color=color.new(#F59E0B, 0), linewidth=2)
hline(207.5, "Pivot", color=#787B86)
`;
    const res = evaluatePineScript(emaScript, candles, 'UTC');
    assert.equal(res.ok, true);
    assert.equal(res.series.length, 2);
    assert.equal(res.series[0].name, 'Fast EMA');
    assert.equal(res.series[0].color, '#2962FF');
    assert.equal(res.series[1].name, 'Slow EMA');
    assert.ok(res.series[0].values[candles.length - 1] !== null);
    assert.ok(res.series[1].values[candles.length - 1] !== null);
    assert.equal(res.hlines.length, 1);
    assert.equal(res.hlines[0].price, 207.5);
  });

  it('extracts grouped Pine inputs and applies live Settings inputOverrides without editing source code', () => {
    const candles = makeHourlyCandles(3);
    const extracted = extractPineInputs(LUXALGO_SESSIONS_SCRIPT);
    assert.ok(extracted.length >= 20);
    const nyColorInput = extracted.find((i) => i.varName === 'sessionAColorInput');
    assert.ok(nyColorInput);
    assert.equal(nyColorInput.kind, 'color');
    assert.equal(nyColorInput.defaultValue, '#ff5d00');

    // Override New York color, disable London, and turn off Dashboard live
    const overridden = evaluatePineScript(LUXALGO_SESSIONS_SCRIPT, candles, 'UTC', {
      sessionAColorInput: '#00ff88',
      showSessionBInput: 'false',
      dashboardInput: 'false',
    });

    assert.equal(overridden.ok, true);
    const nyBoxes = overridden.boxes.filter((b) => b.label === 'New York');
    assert.equal(nyBoxes.length, 3);
    assert.equal(nyBoxes[0].fillColor, '#00ff88');
    assert.equal(overridden.boxes.filter((b) => b.label === 'London').length, 0);
    assert.equal(overridden.dashboard, undefined);
  });
});
