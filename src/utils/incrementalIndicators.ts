import type { Candle, ChartStyle, IndicatorConfig } from '../types/market';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateHeikinAshi,
  calculateMACD,
  calculateRSI,
  calculateSMA,
} from './indicators';

export interface IndicatorSeriesBundle {
  ema20: (number | null)[] | null;
  ema50: (number | null)[] | null;
  sma200: (number | null)[] | null;
  bb: { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] } | null;
  rsi: (number | null)[] | null;
  macd: { macd: (number | null)[]; signal: (number | null)[]; histogram: (number | null)[] } | null;
  volumeEnabled: boolean;
}

interface EnabledFlags {
  ema20: boolean;
  ema50: boolean;
  sma200: boolean;
  bb: boolean;
  rsi: boolean;
  macd: boolean;
  volume: boolean;
}

interface RsiPriorState {
  avgGain: number;
  avgLoss: number;
}

interface MacdPriorState {
  fastEma: (number | null)[];
  slowEma: (number | null)[];
  validMacdStart: number;
}

function readFlags(indicators: IndicatorConfig[]): EnabledFlags {
  let ema20 = false;
  let ema50 = false;
  let sma200 = false;
  let bb = false;
  let rsi = false;
  let macd = false;
  let volume = true;
  for (const ind of indicators) {
    if (ind.id === 'ema20') ema20 = ind.enabled;
    else if (ind.id === 'ema50') ema50 = ind.enabled;
    else if (ind.id === 'sma200') sma200 = ind.enabled;
    else if (ind.id === 'bb') bb = ind.enabled;
    else if (ind.id === 'rsi') rsi = ind.enabled;
    else if (ind.id === 'macd') macd = ind.enabled;
    else if (ind.id === 'volume') volume = ind.enabled;
  }
  return { ema20, ema50, sma200, bb, rsi, macd, volume };
}

function flagsEqual(a: EnabledFlags | null, b: EnabledFlags): boolean {
  if (!a) return false;
  return (
    a.ema20 === b.ema20 &&
    a.ema50 === b.ema50 &&
    a.sma200 === b.sma200 &&
    a.bb === b.bb &&
    a.rsi === b.rsi &&
    a.macd === b.macd &&
    a.volume === b.volume
  );
}

export interface IndicatorEngineSnapshot {
  chartStyle: ChartStyle;
  flags: EnabledFlags;
  len: number;
  firstTime: number | null;
  prevBarTime: number | null;
  prevBarClose: number | null;
  lastTime: number | null;
  displayCandles: Candle[];
  closes: number[];
  bundle: IndicatorSeriesBundle;
  rsiPriorState: RsiPriorState | null;
  macdState: MacdPriorState | null;
}

/**
 * Incremental indicator & Heikin-Ashi computation cache.
 *
 * When live ticks mutate only the final forming candle (same bar count, same prefix),
 * recalculates ONLY index `n - 1` in O(1) / O(period) instead of scanning all 500+ bars.
 * When a new bar rolls over (`n === prevLen + 1`), advances prior-bar state in O(1) / O(period).
 * Mathematically identical to full recomputation (within floating-point epsilon).
 */
export class IncrementalIndicatorEngine {
  private cachedStyle: ChartStyle | null = null;
  private cachedFlags: EnabledFlags | null = null;
  private cachedLen = 0;
  private cachedFirstTime: number | null = null;
  private cachedPrevBarTime: number | null = null;
  private cachedPrevBarClose: number | null = null;
  private cachedLastTime: number | null = null;

  private displayCandles: Candle[] = [];
  private closes: number[] = [];
  private bundle: IndicatorSeriesBundle = {
    ema20: null,
    ema50: null,
    sma200: null,
    bb: null,
    rsi: null,
    macd: null,
    volumeEnabled: true,
  };

  // State immediately BEFORE the last bar (at index n - 2) so repeated mutations of bar n - 1
  // are exact and never drift!
  private rsiPriorState: RsiPriorState | null = null;
  private macdState: MacdPriorState | null = null;

  private fullRecomputes = 0;
  private incrementalUpdates = 0;

  getStats(): { fullRecomputes: number; incrementalUpdates: number } {
    return {
      fullRecomputes: this.fullRecomputes,
      incrementalUpdates: this.incrementalUpdates,
    };
  }

  exportSnapshot(): IndicatorEngineSnapshot | null {
    if (!this.cachedStyle || !this.cachedFlags) return null;
    return {
      chartStyle: this.cachedStyle,
      flags: { ...this.cachedFlags },
      len: this.cachedLen,
      firstTime: this.cachedFirstTime,
      prevBarTime: this.cachedPrevBarTime,
      prevBarClose: this.cachedPrevBarClose,
      lastTime: this.cachedLastTime,
      displayCandles: this.displayCandles,
      closes: this.closes,
      bundle: this.bundle,
      rsiPriorState: this.rsiPriorState,
      macdState: this.macdState,
    };
  }

  adoptSnapshot(snapshot: IndicatorEngineSnapshot): void {
    this.cachedStyle = snapshot.chartStyle;
    this.cachedFlags = snapshot.flags;
    this.cachedLen = snapshot.len;
    this.cachedFirstTime = snapshot.firstTime;
    this.cachedPrevBarTime = snapshot.prevBarTime;
    this.cachedPrevBarClose = snapshot.prevBarClose;
    this.cachedLastTime = snapshot.lastTime;
    this.displayCandles = snapshot.displayCandles;
    this.closes = snapshot.closes;
    this.bundle = snapshot.bundle;
    this.rsiPriorState = snapshot.rsiPriorState;
    this.macdState = snapshot.macdState;
  }

  reset(): void {
    this.cachedStyle = null;
    this.cachedFlags = null;
    this.cachedLen = 0;
    this.cachedFirstTime = null;
    this.cachedPrevBarTime = null;
    this.cachedPrevBarClose = null;
    this.cachedLastTime = null;
    this.displayCandles = [];
    this.closes = [];
    this.rsiPriorState = null;
    this.macdState = null;
  }

  compute(
    candles: Candle[],
    chartStyle: ChartStyle,
    indicators: IndicatorConfig[]
  ): { displayCandles: Candle[]; indicatorSeries: IndicatorSeriesBundle } {
    const flags = readFlags(indicators);
    const n = candles.length;
    const styleIsHA = chartStyle === 'heikin_ashi';
    const prevStyleIsHA = this.cachedStyle === 'heikin_ashi';

    const canIncrementalLastBar =
      n >= 2 &&
      n === this.cachedLen &&
      styleIsHA === prevStyleIsHA &&
      flagsEqual(this.cachedFlags, flags) &&
      candles[0].time === this.cachedFirstTime &&
      candles[n - 2].time === this.cachedPrevBarTime &&
      candles[n - 2].close === this.cachedPrevBarClose &&
      candles[n - 1].time === this.cachedLastTime;

    if (canIncrementalLastBar) {
      this.incrementalUpdates += 1;
      this.updateLastBarInPlace(candles, styleIsHA, flags);
      return {
        displayCandles: this.displayCandles,
        indicatorSeries: this.bundle,
      };
    }

    const canIncrementalAppend =
      n >= 3 &&
      n === this.cachedLen + 1 &&
      styleIsHA === prevStyleIsHA &&
      flagsEqual(this.cachedFlags, flags) &&
      candles[0].time === this.cachedFirstTime &&
      candles[n - 2].time === this.cachedLastTime &&
      candles[n - 1].time > (this.cachedLastTime ?? 0);

    if (canIncrementalAppend) {
      this.incrementalUpdates += 1;
      this.appendBarInPlace(candles, styleIsHA, flags);
      return {
        displayCandles: this.displayCandles,
        indicatorSeries: this.bundle,
      };
    }

    // Full recompute (symbol switch, timeframe change, prepend, indicator toggle, or small series)
    this.fullRecomputes += 1;
    this.recomputeFull(candles, chartStyle, flags);
    return {
      displayCandles: this.displayCandles,
      indicatorSeries: this.bundle,
    };
  }

  private recomputeFull(candles: Candle[], chartStyle: ChartStyle, flags: EnabledFlags): void {
    const n = candles.length;
    this.cachedStyle = chartStyle;
    this.cachedFlags = flags;
    this.cachedLen = n;
    this.cachedFirstTime = n > 0 ? candles[0].time : null;
    this.cachedPrevBarTime = n >= 2 ? candles[n - 2].time : null;
    this.cachedPrevBarClose = n >= 2 ? candles[n - 2].close : null;
    this.cachedLastTime = n > 0 ? candles[n - 1].time : null;

    this.displayCandles = chartStyle === 'heikin_ashi' ? calculateHeikinAshi(candles) : candles;
    this.closes = this.displayCandles.map((c) => c.close);

    const ema20 = flags.ema20 ? calculateEMA(this.closes, 20) : null;
    const ema50 = flags.ema50 ? calculateEMA(this.closes, 50) : null;
    const sma200 = flags.sma200 ? calculateSMA(this.closes, 100) : null;
    const bb = flags.bb ? calculateBollingerBands(this.closes, 20, 2) : null;

    let rsi: (number | null)[] | null = null;
    this.rsiPriorState = null;
    if (flags.rsi) {
      const computed = this.computeRsiWithPriorState(this.closes, 14);
      rsi = computed.values;
      this.rsiPriorState = computed.priorBeforeLast;
    }

    let macd: IndicatorSeriesBundle['macd'] = null;
    this.macdState = null;
    if (flags.macd) {
      const fastEma = calculateEMA(this.closes, 12);
      const slowEma = calculateEMA(this.closes, 26);
      const fullMacd = calculateMACD(this.closes, 12, 26, 9);
      const validMacdStart = fullMacd.macd.findIndex((v) => v !== null);
      macd = fullMacd;
      this.macdState = { fastEma, slowEma, validMacdStart };
    }

    this.bundle = {
      ema20,
      ema50,
      sma200,
      bb,
      rsi,
      macd,
      volumeEnabled: flags.volume,
    };
  }

  private updateLastBarInPlace(candles: Candle[], styleIsHA: boolean, flags: EnabledFlags): void {
    const idx = candles.length - 1;
    if (styleIsHA) {
      const c = candles[idx];
      const prevHa = this.displayCandles[idx - 1];
      const close = (c.open + c.high + c.low + c.close) / 4;
      const open = (prevHa.open + prevHa.close) / 2;
      const high = Math.max(c.high, open, close);
      const low = Math.min(c.low, open, close);
      this.displayCandles[idx] = { time: c.time, open, high, low, close, volume: c.volume };
    } else {
      this.displayCandles = candles;
    }

    const lastClose = this.displayCandles[idx].close;
    this.closes[idx] = lastClose;

    if (flags.ema20 && this.bundle.ema20) {
      this.updateEmaAtIndex(this.bundle.ema20, this.closes, idx, 20);
    }
    if (flags.ema50 && this.bundle.ema50) {
      this.updateEmaAtIndex(this.bundle.ema50, this.closes, idx, 50);
    }
    if (flags.sma200 && this.bundle.sma200) {
      this.updateSmaAtIndex(this.bundle.sma200, this.closes, idx, 100);
    }
    if (flags.bb && this.bundle.bb) {
      this.updateBollingerAtIndex(this.bundle.bb, this.closes, idx, 20, 2);
    }
    if (flags.rsi && this.bundle.rsi) {
      this.updateRsiLastBar(this.bundle.rsi, this.closes, idx, 14);
    }
    if (flags.macd && this.bundle.macd && this.macdState) {
      this.updateMacdAtIndex(this.bundle.macd, this.macdState, this.closes, idx, 12, 26, 9);
    }
  }

  private appendBarInPlace(candles: Candle[], styleIsHA: boolean, flags: EnabledFlags): void {
    const idx = candles.length - 1;
    // Advance cached metadata
    this.cachedLen = candles.length;
    this.cachedPrevBarTime = candles[idx - 1].time;
    this.cachedPrevBarClose = candles[idx - 1].close;
    this.cachedLastTime = candles[idx].time;

    // Advance prior RSI state to include index idx - 1 before computing idx
    if (flags.rsi && this.rsiPriorState && idx - 1 > 14) {
      const diffPrev = this.closes[idx - 1] - this.closes[idx - 2];
      const gainPrev = diffPrev > 0 ? diffPrev : 0;
      const lossPrev = diffPrev < 0 ? Math.abs(diffPrev) : 0;
      this.rsiPriorState = {
        avgGain: (this.rsiPriorState.avgGain * 13 + gainPrev) / 14,
        avgLoss: (this.rsiPriorState.avgLoss * 13 + lossPrev) / 14,
      };
    } else if (flags.rsi && idx - 1 === 14) {
      // Just hit exact period boundary: compute initial avgGain/avgLoss cleanly
      const recomputed = this.computeRsiWithPriorState(this.closes, 14);
      this.rsiPriorState = recomputed.finalState;
    }

    if (styleIsHA) {
      const c = candles[idx];
      const prevHa = this.displayCandles[idx - 1];
      const close = (c.open + c.high + c.low + c.close) / 4;
      const open = (prevHa.open + prevHa.close) / 2;
      const high = Math.max(c.high, open, close);
      const low = Math.min(c.low, open, close);
      this.displayCandles.push({ time: c.time, open, high, low, close, volume: c.volume });
    } else {
      this.displayCandles = candles;
    }

    this.closes.push(this.displayCandles[idx].close);

    if (flags.ema20 && this.bundle.ema20) {
      this.bundle.ema20.push(null);
      this.updateEmaAtIndex(this.bundle.ema20, this.closes, idx, 20);
    }
    if (flags.ema50 && this.bundle.ema50) {
      this.bundle.ema50.push(null);
      this.updateEmaAtIndex(this.bundle.ema50, this.closes, idx, 50);
    }
    if (flags.sma200 && this.bundle.sma200) {
      this.bundle.sma200.push(null);
      this.updateSmaAtIndex(this.bundle.sma200, this.closes, idx, 100);
    }
    if (flags.bb && this.bundle.bb) {
      this.bundle.bb.upper.push(null);
      this.bundle.bb.middle.push(null);
      this.bundle.bb.lower.push(null);
      this.updateBollingerAtIndex(this.bundle.bb, this.closes, idx, 20, 2);
    }
    if (flags.rsi && this.bundle.rsi) {
      this.bundle.rsi.push(null);
      this.updateRsiLastBar(this.bundle.rsi, this.closes, idx, 14);
    }
    if (flags.macd && this.bundle.macd && this.macdState) {
      this.macdState.fastEma.push(null);
      this.macdState.slowEma.push(null);
      this.bundle.macd.macd.push(null);
      this.bundle.macd.signal.push(null);
      this.bundle.macd.histogram.push(null);
      this.updateMacdAtIndex(this.bundle.macd, this.macdState, this.closes, idx, 12, 26, 9);
    }
  }

  private updateEmaAtIndex(
    series: (number | null)[],
    closes: number[],
    idx: number,
    period: number
  ): void {
    if (idx < period - 1) {
      series[idx] = null;
      return;
    }
    if (idx === period - 1) {
      let sum = 0;
      for (let i = 0; i < period; i++) sum += closes[i];
      series[idx] = sum / period;
      return;
    }
    const prev = series[idx - 1];
    if (prev === null) {
      series[idx] = null;
      return;
    }
    const k = 2 / (period + 1);
    series[idx] = closes[idx] * k + prev * (1 - k);
  }

  private updateSmaAtIndex(
    series: (number | null)[],
    closes: number[],
    idx: number,
    period: number
  ): void {
    if (idx < period - 1) {
      series[idx] = null;
      return;
    }
    let sum = 0;
    for (let i = idx - period + 1; i <= idx; i++) {
      sum += closes[i];
    }
    series[idx] = sum / period;
  }

  private updateBollingerAtIndex(
    bb: { upper: (number | null)[]; middle: (number | null)[]; lower: (number | null)[] },
    closes: number[],
    idx: number,
    period: number,
    mult: number
  ): void {
    if (idx < period - 1) {
      bb.middle[idx] = null;
      bb.upper[idx] = null;
      bb.lower[idx] = null;
      return;
    }
    let sum = 0;
    for (let i = idx - period + 1; i <= idx; i++) {
      sum += closes[i];
    }
    const mean = sum / period;
    let sqSum = 0;
    for (let i = idx - period + 1; i <= idx; i++) {
      const diff = closes[i] - mean;
      sqSum += diff * diff;
    }
    const std = Math.sqrt(sqSum / period);
    bb.middle[idx] = mean;
    bb.upper[idx] = mean + mult * std;
    bb.lower[idx] = mean - mult * std;
  }

  private computeRsiWithPriorState(
    values: number[],
    period: number
  ): {
    values: (number | null)[];
    priorBeforeLast: RsiPriorState | null;
    finalState: RsiPriorState | null;
  } {
    const result: (number | null)[] = new Array(values.length).fill(null);
    if (values.length <= period) {
      return { values: result, priorBeforeLast: null, finalState: null };
    }

    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = values[i] - values[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum += Math.abs(diff);
    }

    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

    let priorBeforeLast: RsiPriorState | null = null;
    if (values.length === period + 1) {
      // Only index `period` exists, no prior Wilder step
      return {
        values: result,
        priorBeforeLast: null,
        finalState: { avgGain, avgLoss },
      };
    }

    for (let i = period + 1; i < values.length; i++) {
      if (i === values.length - 1) {
        priorBeforeLast = { avgGain, avgLoss };
      }
      const diff = values[i] - values[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }

    return {
      values: result,
      priorBeforeLast,
      finalState: { avgGain, avgLoss },
    };
  }

  private updateRsiLastBar(
    series: (number | null)[],
    closes: number[],
    idx: number,
    period: number
  ): void {
    if (idx < period) {
      series[idx] = null;
      return;
    }
    if (idx === period || !this.rsiPriorState) {
      const recomputed = this.computeRsiWithPriorState(closes, period);
      series[idx] = recomputed.values[idx];
      this.rsiPriorState = recomputed.priorBeforeLast;
      return;
    }
    const diff = closes[idx] - closes[idx - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    const avgGain = (this.rsiPriorState.avgGain * (period - 1) + gain) / period;
    const avgLoss = (this.rsiPriorState.avgLoss * (period - 1) + loss) / period;
    series[idx] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  private updateMacdAtIndex(
    macdBundle: { macd: (number | null)[]; signal: (number | null)[]; histogram: (number | null)[] },
    state: MacdPriorState,
    closes: number[],
    idx: number,
    fastPeriod: number,
    slowPeriod: number,
    signalPeriod: number
  ): void {
    this.updateEmaAtIndex(state.fastEma, closes, idx, fastPeriod);
    this.updateEmaAtIndex(state.slowEma, closes, idx, slowPeriod);
    const f = state.fastEma[idx];
    const s = state.slowEma[idx];
    const macdVal = f !== null && s !== null ? f - s : null;
    macdBundle.macd[idx] = macdVal;

    if (macdVal === null) {
      macdBundle.signal[idx] = null;
      macdBundle.histogram[idx] = null;
      return;
    }

    if (state.validMacdStart === -1) {
      state.validMacdStart = idx;
    }

    const offset = idx - state.validMacdStart;
    if (offset < signalPeriod - 1) {
      macdBundle.signal[idx] = null;
      macdBundle.histogram[idx] = null;
      return;
    }

    if (offset === signalPeriod - 1) {
      let sum = 0;
      for (let i = state.validMacdStart; i <= idx; i++) {
        sum += macdBundle.macd[i] as number;
      }
      const sig = sum / signalPeriod;
      macdBundle.signal[idx] = sig;
      macdBundle.histogram[idx] = macdVal - sig;
      return;
    }

    const prevSig = macdBundle.signal[idx - 1];
    if (prevSig === null) {
      macdBundle.signal[idx] = null;
      macdBundle.histogram[idx] = null;
      return;
    }

    const k = 2 / (signalPeriod + 1);
    const sig = macdVal * k + prevSig * (1 - k);
    macdBundle.signal[idx] = sig;
    macdBundle.histogram[idx] = macdVal - sig;
  }
}
