import { Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { wsTicketStore } from '../cache/memoryStore.js';
import { eventBus, Timeframe, VALID_TIMEFRAMES } from './eventBus.js';

interface ClientMeta {
  userId: string;
  email: string;
  tickSymbols: Set<string>;
  candleKeys: Set<string>; // `${symbol}|${timeframe}`
}

const VALID_TF_SET = new Set<string>(VALID_TIMEFRAMES);

export class MarketWsHub {
  private wss: WebSocketServer | null = null;
  private clients = new Map<WebSocket, ClientMeta>();

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      try {
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        if (url.pathname !== '/ws/market') {
          socket.destroy();
          return;
        }
        const ticket = url.searchParams.get('ticket') || '';
        const principal = wsTicketStore.consume(ticket);
        if (!principal) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        this.wss!.handleUpgrade(req, socket, head, (ws) => {
          this.onConnection(ws, principal);
        });
      } catch {
        socket.destroy();
      }
    });

    eventBus.onTick((tick) => {
      const frame = JSON.stringify({
        type: 'tick',
        symbol: tick.symbol,
        price: tick.price,
        bid: tick.bid,
        ask: tick.ask,
        time: tick.time,
        receivedTime: tick.receivedTime,
        provider: tick.provider,
        tickType: tick.tickType,
      });
      for (const [ws, meta] of this.clients.entries()) {
        if (ws.readyState === WebSocket.OPEN && meta.tickSymbols.has(tick.symbol)) {
          ws.send(frame);
        }
      }
    });

    eventBus.onCandle((ev) => {
      const key = `${ev.symbol}|${ev.timeframe}`;
      const frame = JSON.stringify({
        type: 'candle',
        symbol: ev.symbol,
        timeframe: ev.timeframe,
        candle: ev.candle,
        closed: ev.closed,
      });
      for (const [ws, meta] of this.clients.entries()) {
        if (ws.readyState === WebSocket.OPEN && meta.candleKeys.has(key)) {
          ws.send(frame);
        }
      }
    });

    eventBus.onCandlesRefreshed((ev) => {
      const key = `${ev.symbol}|${ev.timeframe}`;
      const frame = JSON.stringify({
        type: 'candles_refreshed',
        symbol: ev.symbol,
        timeframe: ev.timeframe,
        count: ev.count,
        dataSource: ev.dataSource,
      });
      for (const [ws, meta] of this.clients.entries()) {
        if (ws.readyState === WebSocket.OPEN && meta.candleKeys.has(key)) {
          ws.send(frame);
        }
      }
    });

    eventBus.onAlertTriggered((al) => {
      const frame = JSON.stringify({
        type: 'alert',
        triggerEventId: al.triggerEventId,
        alertId: al.alertId,
        symbol: al.symbol,
        condition: al.condition,
        targetPrice: al.targetPrice,
        triggeredPrice: al.triggeredPrice,
        triggeredAt: al.triggeredAt,
        message: al.message,
      });
      for (const [ws, meta] of this.clients.entries()) {
        if (ws.readyState === WebSocket.OPEN && meta.userId === al.userId) {
          ws.send(frame);
        }
      }
    });
  }

  activeConnectionCount(): number {
    return this.clients.size;
  }

  private onConnection(ws: WebSocket, principal: { userId: string; email: string }): void {
    const meta: ClientMeta = {
      userId: principal.userId,
      email: principal.email,
      tickSymbols: new Set(),
      candleKeys: new Set(),
    };
    this.clients.set(ws, meta);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          action?: string;
          symbols?: string[];
          timeframes?: string[];
        };
        if (msg.action === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }
        const syms = Array.isArray(msg.symbols)
          ? msg.symbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
          : [];
        const tfs = Array.isArray(msg.timeframes)
          ? msg.timeframes.filter((tf): tf is Timeframe => VALID_TF_SET.has(String(tf)))
          : [];

        if (msg.action === 'subscribe') {
          if (tfs.length === 0) {
            for (const s of syms.slice(0, 120)) meta.tickSymbols.add(s);
          } else {
            for (const s of syms.slice(0, 10)) {
              meta.tickSymbols.add(s);
              for (const tf of tfs) meta.candleKeys.add(`${s}|${tf}`);
            }
          }
        } else if (msg.action === 'unsubscribe') {
          if (tfs.length === 0) {
            for (const s of syms) meta.tickSymbols.delete(s);
          } else {
            for (const s of syms) {
              for (const tf of tfs) meta.candleKeys.delete(`${s}|${tf}`);
            }
          }
        }
      } catch {
        // ignore malformed client messages
      }
    });

    ws.on('close', () => {
      this.clients.delete(ws);
    });
  }
}

export const marketWsHub = new MarketWsHub();
