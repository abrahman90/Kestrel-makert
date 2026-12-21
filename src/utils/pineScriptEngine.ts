import type { Candle } from '../types/market';

export interface ActivePineScript {
  id: string;
  name: string;
  shortTitle: string;
  code: string;
  overlay: boolean;
  visible: boolean;
  updatedAt: number;
  inputOverrides?: Record<string, string>;
}

export interface PineInputDescriptor {
  varName: string;
  kind: 'bool' | 'int' | 'float' | 'string' | 'session' | 'color';
  defaultValue: string;
  label: string;
  group: string;
  options?: string[];
  minval?: number;
  maxval?: number;
  tooltip?: string;
}

export interface PineBoxPrimitive {
  startIndex: number;
  endIndex: number;
  top: number;
  bottom: number;
  fillColor: string;
  fillAlpha: number;
  borderColor: string | null;
  borderStyle: 'solid' | 'dashed' | 'dotted';
  label?: string;
  labelColor?: string;
}

export interface PineLinePrimitive {
  x1Index: number;
  y1: number;
  x2Index: number;
  y2: number;
  color: string;
  width: number;
  style: 'solid' | 'dashed' | 'dotted';
  extend?: 'none' | 'both' | 'right';
}

export interface PineSeriesPrimitive {
  name: string;
  values: Array<number | null>;
  color: string;
  width: number;
  style: 'solid' | 'stepline' | 'linebr';
}

export interface PineHLinePrimitive {
  price: number;
  label?: string;
  color: string;
  style: 'solid' | 'dashed' | 'dotted';
}

export interface PineTopLabelPrimitive {
  index: number;
  text: string;
  color: string;
}

export interface PineBottomMarkerPrimitive {
  index: number;
  text: string;
  color: string;
}

export interface PineDashboardCell {
  text: string;
  color?: string;
  bgColor?: string;
  align?: 'left' | 'center' | 'right';
}

export interface PineDashboardPrimitive {
  title: string;
  position: 'top_right' | 'bottom_right' | 'bottom_left';
  size: 'tiny' | 'small' | 'normal' | 'large' | 'huge';
  headers: string[];
  rows: PineDashboardCell[][];
}

export interface PineEvaluationResult {
  ok: boolean;
  error?: string;
  title: string;
  shortTitle: string;
  overlay: boolean;
  summary: string;
  subtitleParams: string;
  boxes: PineBoxPrimitive[];
  lines: PineLinePrimitive[];
  series: PineSeriesPrimitive[];
  hlines: PineHLinePrimitive[];
  topLabels: PineTopLabelPrimitive[];
  bottomMarkers: PineBottomMarkerPrimitive[];
  dashboard?: PineDashboardPrimitive;
}

const NAMED_PINE_COLORS: Record<string, string> = {
  'color.red': '#F23645',
  'color.green': '#089981',
  'color.blue': '#2962FF',
  'color.orange': '#FF9800',
  'color.yellow': '#FFEB3B',
  'color.purple': '#A855F7',
  'color.fuchsia': '#E91E63',
  'color.aqua': '#00BCD4',
  'color.teal': '#00897B',
  'color.lime': '#00E676',
  'color.gray': '#787B86',
  'color.silver': '#B2B5BE',
  'color.white': '#FFFFFF',
  'color.black': '#131722',
  'color.maroon': '#880E4F',
  'color.navy': '#1A237E',
  'color.olive': '#808000',
};

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function stripLineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '/' && line[i + 1] === '/' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitTopLevelArgs(argStr: string): string[] {
  const args: string[] = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        args.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

function unquote(val: string): string {
  const t = val.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function resolveColorToken(
  raw: string | undefined,
  consts: Map<string, string>,
  fallback = '#2962FF'
): { color: string; alpha: number } {
  if (!raw) return { color: fallback, alpha: 1 };
  const trimmed = raw.trim();
  if (trimmed === 'na') return { color: fallback, alpha: 0 };

  const newMatch = /^color\.new\((.+)\)$/.exec(trimmed);
  if (newMatch) {
    const parts = splitTopLevelArgs(newMatch[1]);
    const base = resolveColorToken(parts[0], consts, fallback);
    const transp = Number(parts[1]);
    const alpha = Number.isFinite(transp) ? Math.max(0, Math.min(1, 1 - transp / 100)) : 1;
    return { color: base.color, alpha };
  }

  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(trimmed)) {
    if (trimmed.length === 9) {
      const hex = trimmed.slice(0, 7);
      const a = parseInt(trimmed.slice(7, 9), 16) / 255;
      return { color: hex, alpha: a };
    }
    return { color: trimmed, alpha: 1 };
  }
  if (NAMED_PINE_COLORS[trimmed]) {
    return { color: NAMED_PINE_COLORS[trimmed], alpha: 1 };
  }
  if (consts.has(trimmed)) {
    return resolveColorToken(consts.get(trimmed), consts, fallback);
  }
  return { color: fallback, alpha: 1 };
}

export function parsePineHeader(code: string): {
  title: string;
  shortTitle: string;
  overlay: boolean;
} {
  const lines = code.split(/\r?\n/);
  for (const raw of lines) {
    const line = stripLineComment(raw).trim();
    const m = /^(?:indicator|study|strategy)\s*\((.*)\)\s*$/.exec(line);
    if (!m) continue;
    const args = splitTopLevelArgs(m[1]);
    let title = 'Custom Pine Script';
    let shortTitle = '';
    let overlay = true;

    const positional: string[] = [];
    for (const arg of args) {
      const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(arg);
      if (kv) {
        const [, k, v] = kv;
        if (k === 'title') title = unquote(v);
        else if (k === 'shorttitle') shortTitle = unquote(v);
        else if (k === 'overlay') overlay = v.trim() === 'true';
      } else {
        positional.push(arg);
      }
    }
    if (positional[0]) title = unquote(positional[0]);
    if (positional[1] && !shortTitle) shortTitle = unquote(positional[1]);
    return { title: title || 'Custom Pine Script', shortTitle: shortTitle || title || 'Custom Pine Script', overlay };
  }
  return { title: 'Custom Pine Script', shortTitle: 'Custom Pine Script', overlay: true };
}

type ParsedPineInput = PineInputDescriptor;

function parseInputsAndConstants(
  code: string,
  inputOverrides?: Record<string, string>
): {
  inputs: Map<string, ParsedPineInput>;
  constants: Map<string, string>;
} {
  const inputs = new Map<string, ParsedPineInput>();
  const constants = new Map<string, string>();
  const lines = code.split(/\r?\n/);

  for (const raw of lines) {
    const line = stripLineComment(raw).trim();
    if (!line) continue;

    // Constant declarations: color BULL_COLOR = #089981, string TOP_RIGHT = "Top Right", int foo = 10
    const constMatch =
      /^(?:(?:var|varip)\s+)?(?:(?:bool|int|float|string|color)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(
        line
      );
    if (!constMatch) continue;
    const [, varName, rhsRaw] = constMatch;
    const rhs = rhsRaw.trim();

    const inpMatch = /^input\.(bool|int|float|string|session|color)\s*\((.*)\)$/.exec(rhs);
    if (inpMatch) {
      const kind = inpMatch[1] as ParsedPineInput['kind'];
      const args = splitTopLevelArgs(inpMatch[2]);
      let defval = '';
      let label = varName;
      let group = '';
      let tooltip = '';
      let minval: number | undefined;
      let maxval: number | undefined;
      let options: string[] | undefined;
      const pos: string[] = [];
      for (const a of args) {
        const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(a);
        if (kv) {
          const [, k, v] = kv;
          if (k === 'defval') defval = v.trim();
          else if (k === 'title') label = unquote(v);
          else if (k === 'group') group = unquote(v);
          else if (k === 'tooltip') tooltip = constants.has(v.trim()) ? unquote(constants.get(v.trim())!) : unquote(v);
          else if (k === 'minval') {
            const n = Number(v);
            if (Number.isFinite(n)) minval = n;
          } else if (k === 'maxval') {
            const n = Number(v);
            if (Number.isFinite(n)) maxval = n;
          } else if (k === 'options') {
            const listMatch = /^\[(.*)\]$/.exec(v.trim());
            if (listMatch) {
              options = splitTopLevelArgs(listMatch[1]).map((tok) => {
                const trimmedTok = tok.trim();
                return constants.has(trimmedTok)
                  ? unquote(constants.get(trimmedTok)!)
                  : unquote(trimmedTok);
              });
            }
          }
        } else {
          pos.push(a);
        }
      }
      if (!defval && pos[0]) defval = pos[0].trim();
      if (pos[1]) label = unquote(pos[1]);

      // Resolve constant references inside defval/group (e.g., TOP_RIGHT, SESSION_A_GROUP)
      let resolvedDef = constants.has(defval) ? constants.get(defval)! : defval;
      if (kind === 'color') {
        resolvedDef = resolveColorToken(resolvedDef, constants, '#2962FF').color;
      }
      if (inputOverrides && Object.prototype.hasOwnProperty.call(inputOverrides, varName)) {
        const ov = inputOverrides[varName];
        if (kind === 'string' || kind === 'session') {
          resolvedDef = `"${unquote(ov)}"`;
        } else {
          resolvedDef = ov;
        }
      }
      const resolvedGroup = constants.has(group) ? unquote(constants.get(group)!) : group;
      inputs.set(varName, {
        varName,
        kind,
        defaultValue: resolvedDef,
        label,
        group: resolvedGroup,
        options,
        minval,
        maxval,
        tooltip: tooltip || undefined,
      });
      constants.set(varName, resolvedDef);
      continue;
    }

    // Simple literal constant (string, number, bool, hex color)
    if (
      /^["'].*["']$/.test(rhs) ||
      /^-?\d+(\.\d+)?$/.test(rhs) ||
      rhs === 'true' ||
      rhs === 'false' ||
      /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(rhs) ||
      NAMED_PINE_COLORS[rhs]
    ) {
      constants.set(varName, rhs);
    }
  }

  return { inputs, constants };
}

export function extractPineInputs(code: string): PineInputDescriptor[] {
  const { inputs } = parseInputsAndConstants(code);
  return Array.from(inputs.values()).map((inp) => ({
    ...inp,
    defaultValue:
      inp.kind === 'string' || inp.kind === 'session' ? unquote(inp.defaultValue) : inp.defaultValue,
  }));
}

function getBoolInput(inputs: Map<string, ParsedPineInput>, name: string, fallback: boolean): boolean {
  const inp = inputs.get(name);
  if (!inp) return fallback;
  return inp.defaultValue.trim() === 'true';
}

function getNumInput(inputs: Map<string, ParsedPineInput>, name: string, fallback: number): number {
  const inp = inputs.get(name);
  if (!inp) return fallback;
  const n = Number(inp.defaultValue);
  return Number.isFinite(n) ? n : fallback;
}

function getStrInput(inputs: Map<string, ParsedPineInput>, name: string, fallback: string): string {
  const inp = inputs.get(name);
  if (!inp) return fallback;
  return unquote(inp.defaultValue);
}

interface ParsedSessionSpec {
  key: string;
  enabled: boolean;
  name: string;
  hours: string;
  startMinutes: number;
  endMinutes: number;
  color: string;
  showRange: boolean;
  showTrendline: boolean;
  showMean: boolean;
  showVwap: boolean;
  showMaxMin: boolean;
}

function parseSessionHours(raw: string): { startMinutes: number; endMinutes: number } | null {
  const m = /(\d{2})(\d{2})\s*-\s*(\d{2})(\d{2})/.exec(raw);
  if (!m) return null;
  const sh = Number(m[1]);
  const sm = Number(m[2]);
  const eh = Number(m[3]);
  const em = Number(m[4]);
  if (sh > 24 || eh > 24 || sm > 59 || em > 59) return null;
  return {
    startMinutes: sh * 60 + sm,
    endMinutes: eh * 60 + em,
  };
}

function isMinuteInSession(minuteOfDay: number, startMinutes: number, endMinutes: number): boolean {
  if (startMinutes === endMinutes) return true;
  if (startMinutes < endMinutes) {
    return minuteOfDay >= startMinutes && minuteOfDay < endMinutes;
  }
  // Overnight wraparound (e.g., Sydney 2100-0600)
  return minuteOfDay >= startMinutes || minuteOfDay < endMinutes;
}

function getBarClockParts(
  timeSec: number,
  useChartTimeZone: boolean,
  chartTimeZone: string,
  utcOffsetHours: number
): { minuteOfDay: number; dayKey: string; weekdayIndex: number } {
  if (useChartTimeZone) {
    try {
      const dt = new Date(timeSec * 1000);
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: chartTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hour12: false,
      }).formatToParts(dt);
      const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
      const h = Number(get('hour')) % 24;
      const min = Number(get('minute')) || 0;
      const dayKey = `${get('year')}-${get('month')}-${get('day')}`;
      const wdMap: Record<string, number> = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
      };
      return {
        minuteOfDay: h * 60 + min,
        dayKey,
        weekdayIndex: wdMap[get('weekday')] ?? dt.getUTCDay(),
      };
    } catch {
      // fall through to fixed UTC offset
    }
  }

  const shiftedMs = (timeSec + utcOffsetHours * 3600) * 1000;
  const d = new Date(shiftedMs);
  const minuteOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  const dayKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  return {
    minuteOfDay,
    dayKey,
    weekdayIndex: d.getUTCDay(),
  };
}

function extractSessionsFromInputs(
  inputs: Map<string, ParsedPineInput>,
  constants: Map<string, string>
): ParsedSessionSpec[] {
  const sessionInputs = Array.from(inputs.values()).filter((inp) => inp.kind === 'session');
  if (sessionInputs.length === 0) return [];

  const defaultPalette = ['#ff5d00', '#2157f3', '#e91e63', '#ffeb3b', '#00bcd4', '#a855f7'];
  const specs: ParsedSessionSpec[] = [];

  sessionInputs.forEach((sessInp, idx) => {
    const hours = unquote(sessInp.defaultValue);
    const parsedHours = parseSessionHours(hours);
    if (!parsedHours) return;

    // Detect LuxAlgo-style letter suffix (sessionATimeInput -> A, sessionBTimeInput -> B, ...)
    const letterMatch = /session([A-Z0-9]+)Time/i.exec(sessInp.varName);
    const key = letterMatch ? letterMatch[1].toUpperCase() : String(idx + 1);

    const enabled =
      inputs.has(`showSession${key}Input`)
        ? getBoolInput(inputs, `showSession${key}Input`, true)
        : inputs.has(`showSession${key}`)
        ? getBoolInput(inputs, `showSession${key}`, true)
        : true;

    const name =
      inputs.has(`session${key}NameInput`)
        ? getStrInput(inputs, `session${key}NameInput`, `Session ${key}`)
        : inputs.has(`session${key}Name`)
        ? getStrInput(inputs, `session${key}Name`, `Session ${key}`)
        : sessInp.group || sessInp.label || `Session ${key}`;

    const colorInputName = inputs.has(`session${key}ColorInput`)
      ? `session${key}ColorInput`
      : inputs.has(`session${key}Color`)
      ? `session${key}Color`
      : '';
    const color = colorInputName
      ? resolveColorToken(inputs.get(colorInputName)?.defaultValue, constants, defaultPalette[idx % defaultPalette.length]).color
      : defaultPalette[idx % defaultPalette.length];

    const showRange = inputs.has(`session${key}RangeInput`)
      ? getBoolInput(inputs, `session${key}RangeInput`, true)
      : true;
    const showTrendline = inputs.has(`session${key}TrendlineInput`)
      ? getBoolInput(inputs, `session${key}TrendlineInput`, false)
      : false;
    const showMean = inputs.has(`session${key}MeanInput`)
      ? getBoolInput(inputs, `session${key}MeanInput`, false)
      : false;
    const showVwap = inputs.has(`session${key}VwapInput`)
      ? getBoolInput(inputs, `session${key}VwapInput`, false)
      : false;
    const showMaxMin = inputs.has(`session${key}MaxMinInput`)
      ? getBoolInput(inputs, `session${key}MaxMinInput`, false)
      : false;

    specs.push({
      key,
      enabled,
      name,
      hours,
      startMinutes: parsedHours.startMinutes,
      endMinutes: parsedHours.endMinutes,
      color,
      showRange,
      showTrendline,
      showMean,
      showVwap,
      showMaxMin,
    });
  });

  return specs;
}

// ---------- Standard TA helpers for general Pine scripts ----------

function computeEmaSeries(source: number[], length: number): Array<number | null> {
  const n = Math.max(1, Math.round(length));
  const out: Array<number | null> = new Array(source.length).fill(null);
  if (source.length < n) return out;
  const k = 2 / (n + 1);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += source[i];
  let ema = sum / n;
  out[n - 1] = ema;
  for (let i = n; i < source.length; i++) {
    ema = source[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeSmaSeries(source: number[], length: number): Array<number | null> {
  const n = Math.max(1, Math.round(length));
  const out: Array<number | null> = new Array(source.length).fill(null);
  let sum = 0;
  for (let i = 0; i < source.length; i++) {
    sum += source[i];
    if (i >= n) sum -= source[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function computeRsiSeries(source: number[], length: number): Array<number | null> {
  const n = Math.max(1, Math.round(length));
  const out: Array<number | null> = new Array(source.length).fill(null);
  if (source.length <= n) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= n; i++) {
    const diff = source[i] - source[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / n;
  let avgLoss = lossSum / n;
  out[n] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = n + 1; i < source.length; i++) {
    const diff = source[i] - source[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (n - 1) + gain) / n;
    avgLoss = (avgLoss * (n - 1) + loss) / n;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeHighestSeries(source: number[], length: number): Array<number | null> {
  const n = Math.max(1, Math.round(length));
  const out: Array<number | null> = new Array(source.length).fill(null);
  for (let i = n - 1; i < source.length; i++) {
    let hi = -Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      if (source[j] > hi) hi = source[j];
    }
    out[i] = hi;
  }
  return out;
}

function computeLowestSeries(source: number[], length: number): Array<number | null> {
  const n = Math.max(1, Math.round(length));
  const out: Array<number | null> = new Array(source.length).fill(null);
  for (let i = n - 1; i < source.length; i++) {
    let lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      if (source[j] < lo) lo = source[j];
    }
    out[i] = lo;
  }
  return out;
}

function computeVwapSeries(candles: readonly Candle[]): Array<number | null> {
  let num = 0;
  let den = 0;
  let prevDay = -1;
  return candles.map((c) => {
    const day = Math.floor(c.time / 86400);
    if (day !== prevDay) {
      num = 0;
      den = 0;
      prevDay = day;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.volume || 1);
    num += typical * vol;
    den += vol;
    return den > 0 ? num / den : typical;
  });
}

function resolveSourceArray(
  token: string,
  candles: readonly Candle[],
  seriesVars: Map<string, Array<number | null>>
): number[] {
  const t = token.trim();
  if (t === 'open') return candles.map((c) => c.open);
  if (t === 'high') return candles.map((c) => c.high);
  if (t === 'low') return candles.map((c) => c.low);
  if (t === 'hl2') return candles.map((c) => (c.high + c.low) / 2);
  if (t === 'hlc3') return candles.map((c) => (c.high + c.low + c.close) / 3);
  if (t === 'ohlc4') return candles.map((c) => (c.open + c.high + c.low + c.close) / 4);
  if (t === 'volume') return candles.map((c) => c.volume);
  if (seriesVars.has(t)) {
    return seriesVars.get(t)!.map((v) => v ?? NaN);
  }
  return candles.map((c) => c.close);
}

function evaluateTaExpr(
  expr: string,
  candles: readonly Candle[],
  numVars: Map<string, number>,
  seriesVars: Map<string, Array<number | null>>
): Array<number | null> | null {
  const trimmed = expr.trim();
  if (seriesVars.has(trimmed)) return seriesVars.get(trimmed)!;
  if (trimmed === 'ta.vwap' || /^ta\.vwap\s*\(/.test(trimmed)) {
    return computeVwapSeries(candles);
  }

  const fnMatch = /^ta\.(ema|sma|rma|wma|rsi|highest|lowest)\s*\((.*)\)$/.exec(trimmed);
  if (!fnMatch) return null;
  const [, fn, rawArgs] = fnMatch;
  const args = splitTopLevelArgs(rawArgs);
  const srcToken = args[0] ?? 'close';
  const lenToken = (args[1] ?? '14').trim();
  const len = numVars.has(lenToken) ? numVars.get(lenToken)! : Number(lenToken);
  if (!Number.isFinite(len) || len <= 0) return null;

  const src = resolveSourceArray(srcToken, candles, seriesVars);
  switch (fn) {
    case 'ema':
    case 'rma':
    case 'wma':
      return computeEmaSeries(src, len);
    case 'sma':
      return computeSmaSeries(src, len);
    case 'rsi':
      return computeRsiSeries(src, len);
    case 'highest':
      return computeHighestSeries(src, len);
    case 'lowest':
      return computeLowestSeries(src, len);
    default:
      return null;
  }
}

/**
 * Evaluates a Pine Script (v4/v5/v6) against the live candle array and outputs
 * concrete canvas primitives (session boxes, labels, trendlines, VWAPs, daily dividers,
 * dashboard table, and TA plot series / hlines) ready to draw on TradingChartCanvas.
 */
export function evaluatePineScript(
  code: string,
  candles: readonly Candle[],
  chartTimeZone = 'UTC',
  inputOverrides?: Record<string, string>
): PineEvaluationResult {
  const trimmed = code.trim();
  const header = parsePineHeader(trimmed);

  if (!trimmed) {
    return {
      ok: false,
      error: 'Pine script is empty.',
      title: header.title,
      shortTitle: header.shortTitle,
      overlay: header.overlay,
      summary: 'Empty script',
      subtitleParams: '',
      boxes: [],
      lines: [],
      series: [],
      hlines: [],
      topLabels: [],
      bottomMarkers: [],
    };
  }

  const { inputs, constants } = parseInputsAndConstants(trimmed, inputOverrides);
  const boxes: PineBoxPrimitive[] = [];
  const lines: PineLinePrimitive[] = [];
  const series: PineSeriesPrimitive[] = [];
  const hlines: PineHLinePrimitive[] = [];
  const topLabels: PineTopLabelPrimitive[] = [];
  const bottomMarkers: PineBottomMarkerPrimitive[] = [];
  let dashboard: PineDashboardPrimitive | undefined;

  // 1. Evaluate Session-based Pine Scripts (e.g., LuxAlgo Sessions)
  const sessions = extractSessionsFromInputs(inputs, constants);
  if (sessions.length > 0 && candles.length > 0) {
    const utcOffsetHours = getNumInput(inputs, 'timezoneOffsetInput', 0);
    const useExchangeTz = getBoolInput(inputs, 'useExchangeTimezoneInput', false);
    const rangeTransparency = Math.max(
      0,
      Math.min(100, getNumInput(inputs, 'rangeTransparencyInput', 90))
    );
    const fillAlpha = Math.max(0.04, Math.min(0.85, 1 - rangeTransparency / 100));
    const showRangeOutline = getBoolInput(inputs, 'showRangeOutlineInput', true);
    const showRangeLabel = getBoolInput(inputs, 'showRangeLabelInput', true);
    const showSessionDivider = getBoolInput(inputs, 'showSessionDividerInput', false);
    const showDayDivider = getBoolInput(inputs, 'showDayDividerInput', true);
    const showDashboard = getBoolInput(inputs, 'dashboardInput', false);
    const advancedDashboard = getBoolInput(inputs, 'advancedDashboardInput', false);
    const rawDashPos = getStrInput(inputs, 'dashboardPositionInput', 'Top Right').toLowerCase();
    const dashPos: PineDashboardPrimitive['position'] = rawDashPos.includes('bottom left')
      ? 'bottom_left'
      : rawDashPos.includes('bottom right')
      ? 'bottom_right'
      : 'top_right';
    const rawDashSize = getStrInput(inputs, 'dashboardSizeInput', 'Small').toLowerCase();
    const dashSize: PineDashboardPrimitive['size'] =
      rawDashSize === 'tiny' ||
      rawDashSize === 'small' ||
      rawDashSize === 'normal' ||
      rawDashSize === 'large' ||
      rawDashSize === 'huge'
        ? rawDashSize
        : 'small';

    const clockPerBar = candles.map((c) =>
      getBarClockParts(c.time, useExchangeTz, chartTimeZone, utcOffsetHours)
    );

    // Daily dividers + Weekday labels
    if (showDayDivider) {
      let prevDayKey = '';
      for (let i = 0; i < candles.length; i++) {
        const { dayKey, weekdayIndex } = clockPerBar[i];
        if (prevDayKey && dayKey !== prevDayKey) {
          lines.push({
            x1Index: i,
            y1: candles[i].close,
            x2Index: i,
            y2: candles[i].close,
            color: '#787B86',
            width: 1,
            style: 'dashed',
            extend: 'both',
          });
          topLabels.push({
            index: i,
            text: WEEKDAY_NAMES[weekdayIndex] ?? '',
            color: '#787B86',
          });
        }
        prevDayKey = dayKey;
      }
    }

    const dashboardRows: PineDashboardCell[][] = [];

    for (const sess of sessions) {
      const activeFlags = clockPerBar.map((clk) =>
        isMinuteInSession(clk.minuteOfDay, sess.startMinutes, sess.endMinutes)
      );
      const isLastActive = activeFlags[activeFlags.length - 1] ?? false;

      // Track last session stats for optional Advanced Dashboard
      let lastCorrelation = NaN;
      let lastDeviation = NaN;
      let lastCumVolume = 0;

      if (sess.enabled) {
        const maxSeries: Array<number | null> = new Array(candles.length).fill(null);
        const minSeries: Array<number | null> = new Array(candles.length).fill(null);
        const vwapSeries: Array<number | null> = new Array(candles.length).fill(null);

        let curStartIdx = -1;
        let curHigh = -Infinity;
        let curLow = Infinity;
        let completedHigh: number | null = null;
        let completedLow: number | null = null;
        let sumClose = 0;
        let sumWeightedClose = 0;
        let sumSqClose = 0;
        let barLen = 0;
        let vwapNum = 0;
        let vwapDen = 0;

        const flushSessionSegment = (endIdx: number) => {
          if (curStartIdx < 0 || endIdx < curStartIdx) return;

          if (sess.showRange && Number.isFinite(curHigh) && Number.isFinite(curLow)) {
            boxes.push({
              startIndex: curStartIdx,
              endIndex: endIdx,
              top: curHigh,
              bottom: curLow,
              fillColor: sess.color,
              fillAlpha,
              borderColor: showRangeOutline ? sess.color : null,
              borderStyle: 'dotted',
              label: showRangeLabel ? sess.name : undefined,
              labelColor: sess.color,
            });
          }

          if (barLen > 0) {
            const avg = sumClose / barLen;
            if (sess.showMean) {
              lines.push({
                x1Index: curStartIdx,
                y1: avg,
                x2Index: endIdx,
                y2: avg,
                color: sess.color,
                width: 1.2,
                style: 'solid',
                extend: 'none',
              });
            }

            if (sess.showTrendline || (showDashboard && advancedDashboard)) {
              const weightedAvg = sumWeightedClose / ((barLen * (barLen + 1)) / 2);
              const firstVal = 4 * avg - 3 * weightedAvg;
              const lastVal = 3 * weightedAvg - 2 * avg;
              const variance = Math.max(sumSqClose / barLen - avg * avg, 0);
              const deviation = Math.sqrt(variance);
              const cov = (weightedAvg - avg) * ((barLen + 1) / 2);
              const corrDen =
                deviation * (Math.sqrt(Math.max(0, barLen * barLen - 1)) / (2 * Math.sqrt(3)));
              lastDeviation = deviation;
              lastCorrelation = corrDen > 0 ? cov / corrDen : NaN;
              lastCumVolume = vwapDen;

              if (sess.showTrendline && Number.isFinite(firstVal) && Number.isFinite(lastVal)) {
                lines.push({
                  x1Index: curStartIdx,
                  y1: firstVal,
                  x2Index: endIdx,
                  y2: lastVal,
                  color: sess.color,
                  width: 1.4,
                  style: 'solid',
                  extend: 'none',
                });
              }
            }
          }

          completedHigh = Number.isFinite(curHigh) ? curHigh : completedHigh;
          completedLow = Number.isFinite(curLow) ? curLow : completedLow;
        };

        for (let i = 0; i < candles.length; i++) {
          const active = activeFlags[i];
          const prevActive = i > 0 ? activeFlags[i - 1] : false;
          const started = active && !prevActive;
          const ended = !active && prevActive;
          const c = candles[i];

          if (showSessionDivider) {
            if (active !== prevActive) {
              bottomMarkers.push({ index: i, text: '❚', color: sess.color });
            } else if (active) {
              bottomMarkers.push({ index: i, text: '.', color: sess.color });
            }
          }

          if (started) {
            curStartIdx = i;
            curHigh = c.high;
            curLow = c.low;
            barLen = 1;
            sumClose = c.close;
            sumWeightedClose = c.close;
            sumSqClose = c.close * c.close;
            const vol = Math.max(0, c.volume || 0);
            vwapNum = c.close * vol;
            vwapDen = vol;
            if (sess.showVwap && vwapDen > 0) vwapSeries[i] = vwapNum / vwapDen;
          } else if (active) {
            curHigh = Math.max(curHigh, c.high);
            curLow = Math.min(curLow, c.low);
            barLen += 1;
            sumClose += c.close;
            sumWeightedClose += c.close * barLen;
            sumSqClose += c.close * c.close;
            const vol = Math.max(0, c.volume || 0);
            vwapNum += c.close * vol;
            vwapDen += vol;
            if (sess.showVwap && vwapDen > 0) vwapSeries[i] = vwapNum / vwapDen;
          } else {
            if (ended) {
              flushSessionSegment(i - 1);
              curStartIdx = -1;
            }
            if (sess.showMaxMin && completedHigh !== null && completedLow !== null) {
              maxSeries[i] = completedHigh;
              minSeries[i] = completedLow;
            }
          }
        }

        // Flush currently open session up to the latest bar
        if (curStartIdx >= 0) {
          flushSessionSegment(candles.length - 1);
        }

        if (sess.showMaxMin) {
          series.push({
            name: `${sess.name} High`,
            values: maxSeries,
            color: sess.color,
            width: 1,
            style: 'linebr',
          });
          series.push({
            name: `${sess.name} Low`,
            values: minSeries,
            color: sess.color,
            width: 1,
            style: 'linebr',
          });
        }
        if (sess.showVwap) {
          series.push({
            name: `${sess.name} VWAP`,
            values: vwapSeries,
            color: sess.color,
            width: 1.2,
            style: 'linebr',
          });
        }
      }

      if (showDashboard) {
        const statusText = sess.enabled ? (isLastActive ? 'Active' : 'Inactive') : 'Disabled';
        const statusBg = sess.enabled ? (isLastActive ? '#089981' : '#f23645') : '#808080';
        const row: PineDashboardCell[] = [
          { text: sess.name, color: sess.color, align: 'left' },
          { text: statusText, color: '#DBDBDB', bgColor: statusBg, align: 'right' },
        ];
        if (advancedDashboard) {
          row.push({
            text: Number.isFinite(lastCorrelation) ? lastCorrelation.toFixed(2) : '—',
            color: '#DBDBDB',
            bgColor: Number.isFinite(lastCorrelation)
              ? lastCorrelation >= 0
                ? '#089981'
                : '#f23645'
              : undefined,
            align: 'right',
          });
          row.push({
            text: lastCumVolume > 0 ? Math.round(lastCumVolume).toLocaleString() : '0',
            color: '#DBDBDB',
            align: 'right',
          });
          row.push({
            text: Number.isFinite(lastDeviation) ? lastDeviation.toFixed(4) : '—',
            color: '#DBDBDB',
            align: 'right',
          });
        }
        dashboardRows.push(row);
      }
    }

    if (showDashboard) {
      dashboard = {
        title: header.title,
        position: dashPos,
        size: dashSize,
        headers: advancedDashboard
          ? ['Session', 'Status', 'Trend', 'Volume', 'σ']
          : ['Session', 'Status'],
        rows: dashboardRows,
      };
    }

    const subtitleParts = sessions
      .filter((s) => s.enabled)
      .map((s) => `${s.name} ${s.hours}`);
    const summaryParts: string[] = [
      `${sessions.filter((s) => s.enabled).length} sessions`,
      `${boxes.length} range boxes`,
    ];
    if (topLabels.length > 0) summaryParts.push(`${topLabels.length} daily dividers`);

    return {
      ok: true,
      title: header.title,
      shortTitle: header.shortTitle,
      overlay: header.overlay,
      summary: summaryParts.join(' · '),
      subtitleParams: subtitleParts.join(' '),
      boxes,
      lines,
      series,
      hlines,
      topLabels,
      bottomMarkers,
      dashboard,
    };
  }

  // 2. General Pine Script Evaluator (ta.ema / ta.sma / ta.rsi / ta.highest / ta.lowest / ta.vwap + plot + hline)
  const numVars = new Map<string, number>();
  inputs.forEach((inp, name) => {
    if (inp.kind === 'int' || inp.kind === 'float') {
      const n = Number(inp.defaultValue);
      if (Number.isFinite(n)) numVars.set(name, n);
    }
  });
  constants.forEach((val, name) => {
    const n = Number(val);
    if (Number.isFinite(n)) numVars.set(name, n);
  });

  const seriesVars = new Map<string, Array<number | null>>();
  const rawLines = trimmed.split(/\r?\n/);

  for (const raw of rawLines) {
    const line = stripLineComment(raw).trim();
    if (!line) continue;

    // Variable assignment with TA expression
    const assignMatch =
      /^(?:(?:var|varip)\s+)?(?:(?:float|int)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (assignMatch && !assignMatch[2].startsWith('input.')) {
      const [, varName, rhs] = assignMatch;
      const evaluated = evaluateTaExpr(rhs, candles, numVars, seriesVars);
      if (evaluated) {
        seriesVars.set(varName, evaluated);
        continue;
      }
    }

    // plot(...)
    const plotMatch = /^plot\s*\((.*)\)$/.exec(line);
    if (plotMatch) {
      const args = splitTopLevelArgs(plotMatch[1]);
      let exprStr = '';
      let plotTitle = `Plot ${series.length + 1}`;
      let colorRaw: string | undefined;
      let width = 1.5;
      let style: PineSeriesPrimitive['style'] = 'solid';
      const pos: string[] = [];

      for (const a of args) {
        const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(a);
        if (kv) {
          const [, k, v] = kv;
          if (k === 'series') exprStr = v.trim();
          else if (k === 'title') plotTitle = unquote(v);
          else if (k === 'color') colorRaw = v.trim();
          else if (k === 'linewidth') width = Math.max(1, Math.min(4, Number(v) || 1.5));
          else if (k === 'style') {
            if (v.includes('stepline')) style = 'stepline';
            else if (v.includes('linebr')) style = 'linebr';
          }
        } else {
          pos.push(a);
        }
      }
      if (!exprStr && pos[0]) exprStr = pos[0].trim();
      if (pos[1] && plotTitle.startsWith('Plot ')) plotTitle = unquote(pos[1]);
      if (!colorRaw && pos[2]) colorRaw = pos[2].trim();
      if (pos[3] && Number.isFinite(Number(pos[3]))) width = Math.max(1, Math.min(4, Number(pos[3])));

      const values = evaluateTaExpr(exprStr, candles, numVars, seriesVars);
      if (values) {
        const resolvedColor = resolveColorToken(colorRaw, constants, '#2962FF');
        series.push({
          name: plotTitle,
          values,
          color: resolvedColor.color,
          width,
          style,
        });
      }
      continue;
    }

    // hline(...)
    const hlineMatch = /^hline\s*\((.*)\)$/.exec(line);
    if (hlineMatch) {
      const args = splitTopLevelArgs(hlineMatch[1]);
      let priceVal = NaN;
      let label: string | undefined;
      let colorRaw: string | undefined;
      const pos: string[] = [];
      for (const a of args) {
        const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(a);
        if (kv) {
          if (kv[1] === 'price') priceVal = Number(kv[2]);
          else if (kv[1] === 'title') label = unquote(kv[2]);
          else if (kv[1] === 'color') colorRaw = kv[2].trim();
        } else {
          pos.push(a);
        }
      }
      if (!Number.isFinite(priceVal) && pos[0]) priceVal = Number(pos[0]);
      if (!label && pos[1]) label = unquote(pos[1]);
      if (!colorRaw && pos[2]) colorRaw = pos[2].trim();
      if (Number.isFinite(priceVal)) {
        hlines.push({
          price: priceVal,
          label,
          color: resolveColorToken(colorRaw, constants, '#787B86').color,
          style: 'dashed',
        });
      }
    }
  }

  const summaryParts: string[] = [];
  if (series.length > 0) summaryParts.push(`${series.length} plot${series.length === 1 ? '' : 's'}`);
  if (hlines.length > 0) summaryParts.push(`${hlines.length} hline${hlines.length === 1 ? '' : 's'}`);

  return {
    ok: true,
    title: header.title,
    shortTitle: header.shortTitle,
    overlay: header.overlay,
    summary: summaryParts.length > 0 ? summaryParts.join(' · ') : 'Compiled (0 visual plots detected)',
    subtitleParams: series.map((s) => s.name).slice(0, 3).join(' · '),
    boxes,
    lines,
    series,
    hlines,
    topLabels,
    bottomMarkers,
  };
}
