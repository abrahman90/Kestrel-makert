import type { Candle, ChartStyle, IndicatorConfig } from '../types/market';
import {
  IncrementalIndicatorEngine,
  IndicatorEngineSnapshot,
  IndicatorSeriesBundle,
} from './incrementalIndicators';
import type { IndicatorWorkerRequest, IndicatorWorkerResponse } from './indicatorWorker';

export interface IndicatorComputeOutput {
  displayCandles: Candle[];
  indicatorSeries: IndicatorSeriesBundle;
  snapshot: IndicatorEngineSnapshot | null;
  usedWorker: boolean;
  durationMs: number;
}

export interface MinimalWorkerLike {
  onmessage: ((ev: { data: IndicatorWorkerResponse }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  postMessage(msg: IndicatorWorkerRequest): void;
  terminate(): void;
}

export interface IndicatorComputeClientOptions {
  workerThresholdBars?: number;
  workerFactory?: () => MinimalWorkerLike | null;
}

export const DEFAULT_WORKER_THRESHOLD_BARS = 1000;

function defaultViteWorkerFactory(): MinimalWorkerLike | null {
  if (typeof Worker === 'undefined') {
    return null;
  }
  try {
    return new Worker(new URL('./indicatorWorker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as MinimalWorkerLike;
  } catch {
    return null;
  }
}

/**
 * Off-critical-path indicator compute client backed by a Vite-bundled Web Worker
 * for large historical series (> 1000 bars), with automatic main-thread fallback
 * using {@link IncrementalIndicatorEngine} when Workers are unavailable or fail.
 */
export class IndicatorComputeClient {
  private readonly thresholdBars: number;
  private readonly workerFactory: () => MinimalWorkerLike | null;
  private readonly fallbackEngine = new IncrementalIndicatorEngine();
  private worker: MinimalWorkerLike | null = null;
  private workerBroken = false;
  private nextRequestId = 0;
  private latestRequestId = 0;
  private pending = new Map<
    number,
    {
      resolve: (output: IndicatorComputeOutput) => void;
      candles: Candle[];
      chartStyle: ChartStyle;
      indicators: IndicatorConfig[];
    }
  >();

  constructor(options: IndicatorComputeClientOptions = {}) {
    this.thresholdBars = Math.max(100, options.workerThresholdBars ?? DEFAULT_WORKER_THRESHOLD_BARS);
    this.workerFactory = options.workerFactory ?? defaultViteWorkerFactory;
  }

  shouldUseWorker(barCount: number): boolean {
    return !this.workerBroken && barCount > this.thresholdBars;
  }

  computeSyncMainThread(
    candles: Candle[],
    chartStyle: ChartStyle,
    indicators: IndicatorConfig[]
  ): IndicatorComputeOutput {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const res = this.fallbackEngine.compute(candles, chartStyle, indicators);
    const durationMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start;
    return {
      displayCandles: res.displayCandles,
      indicatorSeries: res.indicatorSeries,
      snapshot: this.fallbackEngine.exportSnapshot(),
      usedWorker: false,
      durationMs: Math.round(durationMs * 100) / 100,
    };
  }

  computeAsync(
    candles: Candle[],
    chartStyle: ChartStyle,
    indicators: IndicatorConfig[]
  ): Promise<IndicatorComputeOutput> {
    const requestId = ++this.nextRequestId;
    this.latestRequestId = requestId;

    if (!this.shouldUseWorker(candles.length)) {
      return Promise.resolve(this.computeSyncMainThread(candles, chartStyle, indicators));
    }

    const worker = this.ensureWorker();
    if (!worker) {
      return Promise.resolve(this.computeSyncMainThread(candles, chartStyle, indicators));
    }

    return new Promise<IndicatorComputeOutput>((resolve) => {
      this.pending.set(requestId, { resolve, candles, chartStyle, indicators });
      try {
        worker.postMessage({ requestId, candles, chartStyle, indicators });
      } catch {
        this.pending.delete(requestId);
        this.handleWorkerFailure();
        resolve(this.computeSyncMainThread(candles, chartStyle, indicators));
      }
    });
  }

  isLatestRequest(requestId: number): boolean {
    return requestId === this.latestRequestId;
  }

  dispose(): void {
    this.pending.clear();
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }

  private ensureWorker(): MinimalWorkerLike | null {
    if (this.workerBroken) return null;
    if (this.worker) return this.worker;
    const created = this.workerFactory();
    if (!created) {
      this.workerBroken = true;
      return null;
    }
    created.onmessage = (event) => {
      const data = event.data;
      const entry = this.pending.get(data.requestId);
      if (!entry) return;
      this.pending.delete(data.requestId);
      entry.resolve({
        displayCandles: data.displayCandles,
        indicatorSeries: data.indicatorSeries,
        snapshot: data.snapshot ?? null,
        usedWorker: true,
        durationMs: data.durationMs,
      });
    };
    created.onerror = () => {
      this.handleWorkerFailure();
    };
    this.worker = created;
    return created;
  }

  private handleWorkerFailure(): void {
    this.workerBroken = true;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    // Seamlessly resolve any pending requests on the main thread
    const inflight = Array.from(this.pending.entries());
    this.pending.clear();
    for (const [, entry] of inflight) {
      entry.resolve(this.computeSyncMainThread(entry.candles, entry.chartStyle, entry.indicators));
    }
  }
}

export function createIndicatorComputeClient(
  options: IndicatorComputeClientOptions = {}
): IndicatorComputeClient {
  return new IndicatorComputeClient(options);
}
