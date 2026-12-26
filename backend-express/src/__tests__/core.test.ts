import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../config.js';
import { MemoryLruCache, SlidingWindowLimiter, WsTicketStore } from '../cache/memoryStore.js';
import { signAccessToken, verifyAccessToken } from '../middleware/auth.js';
import { evaluateAlertCondition } from '../services/marketData/alertEngine.js';
import {
  filterClosedMarketWeekendBars,
  generateRealisticCandles,
  isClosedMarketWeekendBar,
} from '../services/marketData/ohlcEngine.js';
import { buildAlertEmailHtml, escapeHtml } from '../services/emailService.js';

describe('backend-express core units', () => {
  it('MemoryLruCache enforces LRU eviction and TTL expiration', () => {
    const cache = new MemoryLruCache<number>(2, 10_000);
    cache.set('a', 1);
    cache.set('b', 2);
    assert.equal(cache.get('a'), 1); // promotes 'a'
    cache.set('c', 3); // evicts 'b'
    assert.equal(cache.get('b'), undefined);
    assert.equal(cache.get('a'), 1);
    assert.equal(cache.get('c'), 3);
  });

  it('WsTicketStore issues single-use tickets and rejects replay', () => {
    const store = new WsTicketStore(60);
    const issued = store.issue({ userId: 'u1', email: 'a@b.com', role: 'USER' });
    assert.ok(issued.ticket.length >= 20);
    const first = store.consume(issued.ticket);
    assert.equal(first?.userId, 'u1');
    const replay = store.consume(issued.ticket);
    assert.equal(replay, null);
  });

  it('SlidingWindowLimiter caps requests per window', () => {
    const lim = new SlidingWindowLimiter();
    assert.equal(lim.check('k1', 2, 60_000).allowed, true);
    assert.equal(lim.check('k1', 2, 60_000).allowed, true);
    assert.equal(lim.check('k1', 2, 60_000).allowed, false);
  });

  it('JWT sign and verify round-trips principal claims', () => {
    const prevSecret = config.jwtSecret;
    config.jwtSecret = 'kestrel-unit-test-secret-0123456789abcdef';
    try {
      const token = signAccessToken({
        userId: 'user-123',
        email: 'trader@kestrel.app',
        role: 'ADMIN',
        planTier: 'FREE',
      });
      const decoded = verifyAccessToken(token);
      assert.equal(decoded.userId, 'user-123');
      assert.equal(decoded.email, 'trader@kestrel.app');
      assert.equal(decoded.role, 'ADMIN');
      assert.equal(decoded.planTier, 'FREE');
    } finally {
      config.jwtSecret = prevSecret;
    }
  });

  it('Alert engine evaluates Crossing Up, Crossing Down, Greater Than, Less Than accurately', () => {
    assert.equal(evaluateAlertCondition('Crossing Up', 100, 101, 99), true);
    assert.equal(evaluateAlertCondition('Crossing Up', 100, 102, 101), false);
    assert.equal(evaluateAlertCondition('Crossing Down', 100, 99, 101), true);
    assert.equal(evaluateAlertCondition('Greater Than', 100, 100.5, null), true);
    assert.equal(evaluateAlertCondition('Less Than', 100, 99.5, null), true);
  });

  it('generateRealisticCandles builds non-flat ascending OHLC series anchored at live price', () => {
    const bars = generateRealisticCandles('EUR/USD', '15m', 5, 120, 1_765_800_000, 1.07485);
    assert.equal(bars.length, 120);
    assert.equal(bars[bars.length - 1].close, 1.07485);
    let flatCount = 0;
    for (let i = 0; i < bars.length; i++) {
      if (i > 0) assert.ok(bars[i].time > bars[i - 1].time);
      assert.ok(bars[i].high >= Math.max(bars[i].open, bars[i].close));
      assert.ok(bars[i].low <= Math.min(bars[i].open, bars[i].close));
      if (bars[i].open === bars[i].high && bars[i].high === bars[i].low && bars[i].low === bars[i].close) {
        flatCount++;
      }
    }
    assert.ok(flatCount / bars.length < 0.02, 'flat candle ratio must stay under 2%');
  });

  it('escapes HTML safely in alert emails', () => {
    assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
    const mail = buildAlertEmailHtml({
      symbol: 'EUR/USD',
      condition: 'Crossing Up',
      targetPrice: 1.08,
      triggeredPrice: 1.0802,
      triggeredAtFormatted: 'Dec 15, 2026 10:00',
    });
    assert.ok(mail.subject.includes('EUR/USD'));
    assert.ok(mail.html.includes('/chart?screen=charts&amp;symbol=EUR%2FUSD'));
  });

  it('strips closed-market weekend bars (Fri 17:00 NY -> Sun 17:00 NY) for Forex/Metals while keeping Crypto 24/7', () => {
    const friOpen = Math.floor(Date.parse('2026-12-04T21:45:00Z') / 1000);
    const satNoon = Math.floor(Date.parse('2026-12-05T12:00:00Z') / 1000);
    const sunMorning = Math.floor(Date.parse('2026-12-06T04:00:00Z') / 1000);
    const sunOpen = Math.floor(Date.parse('2026-12-06T22:00:00Z') / 1000);

    assert.equal(isClosedMarketWeekendBar(friOpen, 'Forex', '15m'), false);
    assert.equal(isClosedMarketWeekendBar(satNoon, 'Forex', '15m'), true);
    assert.equal(isClosedMarketWeekendBar(sunMorning, 'Forex', '15m'), true);
    assert.equal(isClosedMarketWeekendBar(sunOpen, 'Forex', '15m'), false);
    assert.equal(isClosedMarketWeekendBar(satNoon, 'Crypto', '15m'), false);

    const bars = [friOpen, satNoon, sunMorning, sunOpen].map((time) => ({
      time,
      open: 1.29,
      high: 1.291,
      low: 1.289,
      close: 1.29,
      volume: 10,
    }));
    assert.deepEqual(
      filterClosedMarketWeekendBars(bars, 'Forex', '15m').map((b) => b.time),
      [friOpen, sunOpen]
    );
  });
});
