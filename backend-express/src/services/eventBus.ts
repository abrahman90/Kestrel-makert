import { EventEmitter } from 'node:events';

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1D' | '1W' | '1M';

export const VALID_TIMEFRAMES: readonly Timeframe[] = [
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1D',
  '1W',
  '1M',
];

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
};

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
