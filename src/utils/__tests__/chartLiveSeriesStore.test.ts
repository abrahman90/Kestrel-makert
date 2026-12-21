import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../../types/market';
import { ChartLiveSeriesStore, LiveSeriesFrameSnapshot } from '../chartLiveSeriesStore';

function createManualRaf() {
  let nextId = 1;
  const queue = new Map<number, () => void>();
  return {
    scheduler: {
      request(cb: () => void): number {
        const id = nextId++;
        queue.set(id, cb);
        return id;
      },
      cancel(id: number): void {
        queue.delete(id);
      },
    },
    pendingCount: () => queue.size,
    flushFrame() {
      const callbacks = Array.from(queue.values());
      queue.clear();
      for (const cb of callbacks) cb();
    },
  };
}

describe('chartLiveSeriesStore (B5 imperative rAF live-tick store)', () => {
  it('coalesces 500 live ticks into a single rAF redraw with zero structural React updates', () => {
    const raf = createManualRaf();
    const store = new ChartLiveSeriesStore({ scheduler: raf.scheduler });
    const frames: LiveSeriesFrameSnapshot[] = [];
    const structuralReasons: string[] = [];

    store.subscribeFrame((snap) => frames.push(snap));
    store.subscribeStructural((_candles, reason) => structuralReasons.push(reason));

    const initial: Candle[] = [
      { time: 1700000040, open: 100, high: 102, low: 99, close: 101, volume: 10 },
      { time: 1700000100, open: 101, high: 101.5, low: 100.5, close: 101, volume: 5 },
    ];
    store.replaceSeries(initial, 'replace');
    assert.equal(structuralReasons.length, 1);
    assert.equal(structuralReasons[0], 'replace');
    assert.equal(frames.length, 1);

    // Feed 500 ticks inside the same 1m bucket (1700000100..1700000159)
    for (let i = 0; i < 500; i++) {
      const price = 100 + ((i % 25) - 10) * 0.25; // ranges 97.5 .. 103.5
      store.applyTick({ price, time: 1700000105 + (i % 50), tickType: 'TRADE' }, '1m');
    }

    // Only ONE rAF queued, ZERO structural (setCandles) notifications!
    assert.equal(raf.pendingCount(), 1);
    assert.equal(structuralReasons.length, 1);
    assert.equal(frames.length, 1);

    // Flush animation frame -> exactly ONE redraw delivered with accurate OHLC
    raf.flushFrame();
    assert.equal(frames.length, 2);
    assert.equal(frames[1].lastBarMutatedOnly, true);
    const latest = store.getLatestCandle();
    assert.ok(latest);
    assert.equal(latest.open, 101);
    assert.equal(latest.high, 103.5);
    assert.equal(latest.low, 97.5);
    assert.equal(latest.close, 100 + ((499 % 25) - 10) * 0.25);
    assert.equal(store.getCandles().length, 2);
    store.dispose();
  });

  it('ignores QUOTE/stale ticks and emits structural rollover only when a new bar opens', () => {
    const raf = createManualRaf();
    const store = new ChartLiveSeriesStore({ scheduler: raf.scheduler });
    const structuralReasons: string[] = [];
    store.subscribeStructural((_c, reason) => structuralReasons.push(reason));

    store.replaceSeries(
      [{ time: 1700000100, open: 50, high: 52, low: 49, close: 51, volume: 8 }],
      'replace'
    );

    // QUOTE tick and stale tick ignored
    assert.equal(store.applyTick({ price: 999, time: 1700000110, tickType: 'QUOTE' }, '1m'), false);
    assert.equal(store.applyTick({ price: 999, time: 1700000050, tickType: 'TRADE' }, '1m'), false);
    assert.equal(store.getLatestCandle()?.close, 51);

    // Genuine interval rollover into next 1m bar: open = previous close (51), high = max(51, 53.5), low = min(51, 53.5), close = 53.5
    const rolled = store.applyTick({ price: 53.5, time: 1700000180, tickType: 'TRADE' }, '1m');
    assert.equal(rolled, true);
    assert.equal(store.getCandles().length, 2);
    assert.equal(structuralReasons.at(-1), 'rollover');
    assert.equal(store.getLatestCandle()?.open, 51);
    assert.equal(store.getLatestCandle()?.high, 53.5);
    assert.equal(store.getLatestCandle()?.low, 51);
    assert.equal(store.getLatestCandle()?.close, 53.5);

    // Authoritative WS candle update merges cleanly without extra structural event
    const structuralBefore = structuralReasons.length;
    store.applyCandle(
      { time: store.getLatestCandle()!.time, open: 53.5, high: 54.0, low: 53.0, close: 53.8, volume: 42 },
      { closed: true }
    );
    assert.equal(structuralReasons.length, structuralBefore);
    assert.equal(store.getLatestCandle()?.volume, 42);
    store.dispose();
  });
});
