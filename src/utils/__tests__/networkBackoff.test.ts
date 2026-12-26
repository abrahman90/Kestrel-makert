import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeFallbackPollDelayMs,
  computeWsReconnectDelayMs,
  isLikelyServerlessWsUrl,
} from '../networkBackoff';

describe('Phase 4: networkBackoff (WS backoff & smart fallback polling)', () => {
  it('identifies Vercel Serverless WS hosts while allowing always-on hosts', () => {
    assert.equal(
      isLikelyServerlessWsUrl('wss://backend-express-one-ruby.vercel.app/ws/market?ticket=abc'),
      true
    );
    assert.equal(isLikelyServerlessWsUrl('wss://api.kestrel.railway.app/ws/market?ticket=abc'), false);
    assert.equal(isLikelyServerlessWsUrl('ws://localhost:8080/ws/market?ticket=abc'), false);
  });

  it('computes bounded exponential WebSocket reconnect delays with jitter', () => {
    // Deterministic midpoint random (0.5 -> multiplier 1.0)
    const mid = () => 0.5;
    assert.equal(computeWsReconnectDelayMs(0, { randomFn: mid }), 2_000);
    assert.equal(computeWsReconnectDelayMs(1, { randomFn: mid }), 4_000);
    assert.equal(computeWsReconnectDelayMs(2, { randomFn: mid }), 8_000);
    assert.equal(computeWsReconnectDelayMs(5, { randomFn: mid }), 60_000);
    assert.equal(computeWsReconnectDelayMs(10, { randomFn: mid }), 60_000);

    // Lower & upper jitter bounds (0.8x .. 1.2x)
    const low = computeWsReconnectDelayMs(1, { randomFn: () => 0 });
    const high = computeWsReconnectDelayMs(1, { randomFn: () => 1 });
    assert.equal(low, 3_200);
    assert.equal(high, 4_800);
  });

  it('pauses fallback polling completely when tab is hidden and backs off exponentially on errors', () => {
    // Hidden tab -> always paused (null)
    assert.equal(computeFallbackPollDelayMs('activeQuote', 0, true), null);
    assert.equal(computeFallbackPollDelayMs('watchlist', 0, true), null);
    assert.equal(computeFallbackPollDelayMs('alerts', 0, true), null);

    // Visible tab healthy cadences (much slower than old 450ms / 4s / 2.5s)
    assert.equal(computeFallbackPollDelayMs('activeQuote', 0, false), 5_000);
    assert.equal(computeFallbackPollDelayMs('watchlist', 0, false), 20_000);
    assert.equal(computeFallbackPollDelayMs('alerts', 0, false, false), 15_000);
    assert.equal(computeFallbackPollDelayMs('alerts', 0, false, true), 30_000);

    // Consecutive errors back off exponentially up to cap
    assert.equal(computeFallbackPollDelayMs('activeQuote', 1, false), 10_000);
    assert.equal(computeFallbackPollDelayMs('activeQuote', 2, false), 20_000);
    assert.equal(computeFallbackPollDelayMs('activeQuote', 5, false), 60_000);

    assert.equal(computeFallbackPollDelayMs('watchlist', 1, false), 40_000);
    assert.equal(computeFallbackPollDelayMs('watchlist', 3, false), 120_000);

    assert.equal(computeFallbackPollDelayMs('alerts', 1, false), 30_000);
    assert.equal(computeFallbackPollDelayMs('alerts', 4, false), 120_000);
  });
});
