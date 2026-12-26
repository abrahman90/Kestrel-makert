import { EventEmitter } from 'node:events';

export type Timeframe =
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '45m'
  | '1h'
  | '2h'
  | '3h'
  | '4h'
  | '1D'
  | '1W'
  | '1M'
  | '3M'
  | '6M'
  | '12M';

export const VALID_TIMEFRAMES: readonly Timeframe[] = [
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '45m',
  '1h',
  '2h',
  '3h',
  '4h',
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '12M',
];

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '2m': 120,
  '3m': 180,
  '5m': 300,
  '10m': 600,
  '15m': 900,
  '30m': 1800,
  '45m': 2700,
  '1h': 3600,
  '2h': 7200,
  '3h': 10800,
  '4h': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
  '3M': 7776000,
  '6M': 15552000,
  '12M': 31536000,
};

/**
 * Returns the UTC epoch-second start of the candle bucket containing `timeSec`.
 * Weekly bars align to UTC Monday 00:00; monthly/quarterly/half-year/yearly bars
 * align to UTC calendar month/quarter/half/year starts.
 */
export function getBucketStartSeconds(timeSec: number, tf: Timeframe): number {
  const sec = Math.floor(timeSec);
  if (tf === '1W') {
    const d = new Date(sec * 1000);
    const daysSinceMonday = (d.getUTCDay() + 6) % 7;
    return Math.floor(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday, 0, 0, 0) / 1000
    );
  }
  if (tf === '1M' || tf === '3M' || tf === '6M' || tf === '12M') {
    const d = new Date(sec * 1000);
    const monthsPerBucket = tf === '1M' ? 1 : tf === '3M' ? 3 : tf === '6M' ? 6 : 12;
    const startMonth = Math.floor(d.getUTCMonth() / monthsPerBucket) * monthsPerBucket;
    return Math.floor(Date.UTC(d.getUTCFullYear(), startMonth, 1, 0, 0, 0) / 1000);
  }
  const tfSec = TIMEFRAME_SECONDS[tf];
  return Math.floor(sec / tfSec) * tfSec;
}

export interface CandleDto {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  dataSource?: string;
}

export interface TickEventPayload {
  symbol: string;
  price: number;
  bid: number;
  ask: number;
  volume: number;
  time: number; // Unix seconds
  receivedTime: number; // Unix seconds
  provider: string;
  tickType: 'TRADE' | 'QUOTE';
}

export interface CandleEventPayload {
  symbol: string;
  timeframe: Timeframe;
  candle: CandleDto;
  closed: boolean;
}

export interface CandlesRefreshedPayload {
  symbol: string;
  timeframe: Timeframe;
  count: number;
  dataSource: string;
}

export interface AlertTriggeredPayload {
  userId: string;
  triggerEventId: string;
  alertId: string;
  symbol: string;
  condition: string;
  targetPrice: string;
  triggeredPrice: string;
  triggeredAt: string;
  message: string;
}

class KestrelEventBus extends EventEmitter {
  emitTick(ev: TickEventPayload): void {
    this.emit('tick', ev);
  }
  onTick(fn: (ev: TickEventPayload) => void): void {
    this.on('tick', fn);
  }

  emitCandle(ev: CandleEventPayload): void {
    this.emit('candle', ev);
  }
  onCandle(fn: (ev: CandleEventPayload) => void): void {
    this.on('candle', fn);
  }

  emitCandlesRefreshed(ev: CandlesRefreshedPayload): void {
    this.emit('candles_refreshed', ev);
  }
  onCandlesRefreshed(fn: (ev: CandlesRefreshedPayload) => void): void {
    this.on('candles_refreshed', fn);
  }

  emitAlertTriggered(ev: AlertTriggeredPayload): void {
    this.emit('alert_triggered', ev);
  }
  onAlertTriggered(fn: (ev: AlertTriggeredPayload) => void): void {
    this.on('alert_triggered', fn);
  }
}

export const eventBus = new KestrelEventBus();
eventBus.setMaxListeners(50);
