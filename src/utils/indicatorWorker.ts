import type { Candle, ChartStyle, IndicatorConfig } from '../types/market';
import {
  IncrementalIndicatorEngine,
  IndicatorEngineSnapshot,
  IndicatorSeriesBundle,
} from './incrementalIndicators';

export interface IndicatorWorkerRequest {
  requestId: number;
  candles: Candle[];
  chartStyle: ChartStyle;
  indicators: IndicatorConfig[];
}

export interface IndicatorWorkerResponse {
  requestId: number;
  displayCandles: Candle[];
  indicatorSeries: IndicatorSeriesBundle;
  snapshot: IndicatorEngineSnapshot | null;
  durationMs: number;
}

const engine = new IncrementalIndicatorEngine();

self.onmessage = (event: MessageEvent<IndicatorWorkerRequest>) => {
  const { requestId, candles, chartStyle, indicators } = event.data;
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const result = engine.compute(candles, chartStyle, indicators);
  const durationMs =
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start;

  const payload: IndicatorWorkerResponse = {
    requestId,
    displayCandles: result.displayCandles,
    indicatorSeries: result.indicatorSeries,
    snapshot: engine.exportSnapshot(),
    durationMs: Math.round(durationMs * 100) / 100,
  };
  (self as unknown as { postMessage: (msg: IndicatorWorkerResponse) => void }).postMessage(payload);
};
