import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computePortfolioLedger, INITIAL_SIMULATED_CASH_USD } from '../services/portfolioLedger.js';
import { filterAndSortScreener } from '../routes/screener.js';
import {
  buildKpiSummaryFromRows,
  computeApproxPercentile,
  incrementBin,
  LATENCY_EDGES_MS,
  mergeHistograms,
  HistogramBins,
} from '../services/chartAnalyticsService.js';
import { validateAdminUserMutation } from '../routes/admin.js';
import {
  effectiveBiquotePrice,
  parseBiquoteLatestJson,
  parseBiquoteOhlcJson,
  supportsBiquoteSymbol,
  toBiquoteInterval,
  toBiquoteSymbol,
} from '../services/marketData/biquoteClient.js';
import {
  assertSafeWebhookUrl,
  isPrivateOrReservedIp,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../services/webhookService.js';

describe('Phase 2: Portfolio Ledger Calculator', () => {
  it('computes cash, weighted avg entry, realized and unrealized P&L accurately', () => {
    const txs = [
      {
        id: '1',
        accountType: 'Simulated' as const,
        symbol: 'USD',
        side: 'Deposit' as const,
        quantity: 10_000,
        price: 1,
        totalUsd: 10_000,
        feeUsd: 0,
        executedAt: '2026-12-01T10:00:00Z',
      },
      {
        id: '2',
        accountType: 'Simulated' as const,
        symbol: 'AAPL',
        side: 'Buy' as const,
        quantity: 10,
        price: 200,
        totalUsd: 2000,
        feeUsd: 2,
        executedAt: '2026-12-02T10:00:00Z',
      },
      {
        id: '3',
        accountType: 'Simulated' as const,
        symbol: 'AAPL',
        side: 'Buy' as const,
        quantity: 10,
        price: 220,
        totalUsd: 2200,
        feeUsd: 2.2,
        executedAt: '2026-12-03T10:00:00Z',
      },
      // Average cost is $210/share for 20 shares. Sell 5 shares at $250 -> proceeds $1250 - $1.25 fee, cost removed $1050 -> realized = $198.75
      {
        id: '4',
        accountType: 'Simulated' as const,
        symbol: 'AAPL',
        side: 'Sell' as const,
        quantity: 5,
        price: 250,
        totalUsd: 1250,
        feeUsd: 1.25,
        executedAt: '2026-12-04T10:00:00Z',
      },
    ];

    const ledger = computePortfolioLedger(
      txs,
      { AAPL: 260 },
      [{ accountType: 'Simulated', symbol: 'AAPL', targetPct: 25 }]
    );

    assert.equal(ledger.holdings.length, 1);
    const aapl = ledger.holdings[0];
    assert.equal(aapl.symbol, 'AAPL');
    assert.equal(aapl.quantity, 15);
    assert.equal(aapl.avgEntryPrice, 210);
    assert.equal(aapl.allocationTargetPct, 25);
    assert.equal(aapl.marketValueUsd, 3900);
    assert.equal(aapl.unrealizedPnlUsd, 750);

    const expectedCash = INITIAL_SIMULATED_CASH_USD + 10_000 - 2002 - 2202.2 + 1248.75;
    assert.equal(ledger.simulated.cashUsd, expectedCash);
    assert.equal(ledger.simulated.realizedPnlUsd, 198.75);
    assert.equal(ledger.simulated.unrealizedPnlUsd, 750);
    assert.equal(ledger.simulated.totalFeesUsd, 5.45);
    assert.equal(
      ledger.simulated.totalEquityUsd,
      Math.round((ledger.simulated.cashUsd + 3900) * 100) / 100
    );
  });

  it('removes closed positions completely when sold down to zero', () => {
    const ledger = computePortfolioLedger(
      [
        {
          id: 'b1',
          accountType: 'Real',
          symbol: 'USD',
          side: 'Deposit',
          quantity: 5000,
          price: 1,
          totalUsd: 5000,
          feeUsd: 0,
          executedAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'b2',
          accountType: 'Real',
          symbol: 'BTC/USD',
          side: 'Buy',
          quantity: 0.05,
          price: 80_000,
          totalUsd: 4000,
          feeUsd: 4,
          executedAt: '2026-12-02T00:00:00Z',
        },
        {
          id: 's1',
          accountType: 'Real',
          symbol: 'BTC/USD',
          side: 'Sell',
          quantity: 0.05,
          price: 90_000,
          totalUsd: 4500,
          feeUsd: 4.5,
          executedAt: '2026-12-03T00:00:00Z',
        },
      ],
      { 'BTC/USD': 95_000 }
    );

    assert.equal(ledger.holdings.length, 0);
    assert.equal(ledger.real.realizedPnlUsd, 495.5);
    assert.equal(ledger.real.cashUsd, 5491.5);
  });
});

describe('Phase 2: Screener Engine', () => {
  const sample = [
    { symbol: 'BTC/USD', name: 'Bitcoin', category: 'Crypto', price: 96000, changePercent: 2.5, volume24h: 900_000, rsi14: 66, maSignal: 'Strong Buy' },
    { symbol: 'ETH/USD', name: 'Ethereum', category: 'Crypto', price: 3600, changePercent: 0.8, volume24h: 500_000, rsi14: 55, maSignal: 'Buy' },
    { symbol: 'EUR/USD', name: 'Euro', category: 'Forex', price: 1.075, changePercent: -0.4, volume24h: 700_000, rsi14: 44, maSignal: 'Sell' },
    { symbol: 'AAPL', name: 'Apple', category: 'Stocks', price: 245, changePercent: -1.6, volume24h: 800_000, rsi14: 35, maSignal: 'Strong Sell' },
  ];

  it('filters by category, price, RSI, MA signal, and sorts with pagination', () => {
    const res = filterAndSortScreener(sample, {
      category: 'Crypto',
      minRsi: '50',
      minPrice: '1000',
      sortBy: 'changePercent',
      sortDir: 'desc',
      page: 0,
      size: 1,
    });

    assert.equal(res.totalElements, 2);
    assert.equal(res.totalPages, 2);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].symbol, 'BTC/USD');

    const maOnly = filterAndSortScreener(sample, { maFilter: 'Strong Sell' });
    assert.deepEqual(
      maOnly.items.map((i) => i.symbol),
      ['AAPL']
    );
  });
});

describe('Phase 2: Chart Performance Analytics Merged Histograms', () => {
  it('computes p95 from merged histogram bins across two hourly buckets rather than averaging bucket percentiles', () => {
    const bucket1Bins: HistogramBins = {};
    for (let i = 0; i < 99; i++) incrementBin(bucket1Bins, 80, LATENCY_EDGES_MS);

    const bucket2Bins: HistogramBins = {};
    incrementBin(bucket2Bins, 2500, LATENCY_EDGES_MS);

    const p95Bucket1 = computeApproxPercentile(bucket1Bins, LATENCY_EDGES_MS, 95)!;
    const p95Bucket2 = computeApproxPercentile(bucket2Bins, LATENCY_EDGES_MS, 95)!;
    const naiveAverage = (p95Bucket1 + p95Bucket2) / 2;

    const merged = mergeHistograms([bucket1Bins, bucket2Bins]);
    const trueMergedP95 = computeApproxPercentile(merged, LATENCY_EDGES_MS, 95)!;

    assert.ok(trueMergedP95 <= 100, `Expected merged p95 <= 100ms, got ${trueMergedP95}`);
    assert.ok(naiveAverage > 1000, `Expected naive average > 1000ms, got ${naiveAverage}`);

    const summary = buildKpiSummaryFromRows([
      {
        bucket: '2026-12-15T10:00:00Z',
        symbol: 'BTC/USD',
        timeframe: '15m',
        perf_mode: 'optimized',
        build_version: '2.0.0',
        sample_count: 99,
        sample_rate_sum: 99,
        api_request_count: 99,
        cache_hit_count: 90,
        cache_miss_count: 9,
        cold_start_count: 0,
        compact_count: 99,
        transfer_bytes_sum: 99_000,
        decoded_bytes_sum: 297_000,
        api_error_count: 0,
        api_aborted_count: 0,
        ws_reconnect_count: 0,
        ws_subs_sum: 99,
        ws_subs_samples: 99,
        ws_msgs_sum: 198,
        ws_msgs_samples: 99,
        js_heap_max_mb: 110,
        first_paint_bins: bucket1Bins,
        first_candles_bins: bucket1Bins,
        api_duration_bins: bucket1Bins,
        cold_start_refresh_bins: {},
        react_commits_bins: {},
        platform_commits_bins: {},
        ws_msgs_bins: {},
        js_heap_bins: {},
      },
      {
        bucket: '2026-12-15T11:00:00Z',
        symbol: 'BTC/USD',
        timeframe: '15m',
        perf_mode: 'optimized',
        build_version: '2.0.0',
        sample_count: 1,
        sample_rate_sum: 1,
        api_request_count: 1,
        cache_hit_count: 0,
        cache_miss_count: 1,
        cold_start_count: 1,
        compact_count: 1,
        transfer_bytes_sum: 2_000,
        decoded_bytes_sum: 6_000,
        api_error_count: 0,
        api_aborted_count: 0,
        ws_reconnect_count: 0,
        ws_subs_sum: 1,
        ws_subs_samples: 1,
        ws_msgs_sum: 2,
        ws_msgs_samples: 1,
        js_heap_max_mb: 145,
        first_paint_bins: bucket2Bins,
        first_candles_bins: bucket2Bins,
        api_duration_bins: bucket2Bins,
        cold_start_refresh_bins: {},
        react_commits_bins: {},
        platform_commits_bins: {},
        ws_msgs_bins: {},
        js_heap_bins: {},
      },
    ]);

    assert.equal(summary.sampleCount, 100);
    assert.equal(summary.cacheHitRatio, 0.9);
    assert.equal(summary.coldStartRate, 0.01);
    assert.equal(summary.jsHeapMaxMb, 145);
    assert.ok(summary.firstCandlesP95Ms !== null && summary.firstCandlesP95Ms <= 100);
  });
});

describe('Phase 2: Admin User Safety Guards', () => {
  it('blocks self-disable, self-demote, and disabling/demoting the last enabled admin', () => {
    assert.throws(
      () =>
        validateAdminUserMutation({
          actorUserId: 'admin-1',
          targetUserId: 'admin-1',
          currentRole: 'ADMIN',
          currentEnabled: true,
          nextRole: 'ADMIN',
          nextEnabled: false,
          enabledAdminCount: 2,
        }),
      /disable your own/i
    );

    assert.throws(
      () =>
        validateAdminUserMutation({
          actorUserId: 'admin-1',
          targetUserId: 'admin-1',
          currentRole: 'ADMIN',
          currentEnabled: true,
          nextRole: 'USER',
          nextEnabled: true,
          enabledAdminCount: 2,
        }),
      /demote your own/i
    );

    assert.throws(
      () =>
        validateAdminUserMutation({
          actorUserId: 'admin-2',
          targetUserId: 'admin-1',
          currentRole: 'ADMIN',
          currentEnabled: true,
          nextRole: 'USER',
          nextEnabled: true,
          enabledAdminCount: 1,
        }),
      /last enabled administrator/i
    );

    assert.doesNotThrow(() =>
      validateAdminUserMutation({
        actorUserId: 'admin-2',
        targetUserId: 'admin-1',
        currentRole: 'ADMIN',
        currentEnabled: true,
        nextRole: 'USER',
        nextEnabled: true,
        enabledAdminCount: 2,
      })
    );
  });
});

describe('Java Parity: Biquote Live FX/Metals Client', () => {
  it('maps Forex/Metals/Indices symbols and intervals while excluding Crypto', () => {
    assert.equal(supportsBiquoteSymbol('EUR/USD'), true);
    assert.equal(supportsBiquoteSymbol('XAU/USD'), true);
    assert.equal(supportsBiquoteSymbol('SPX'), true);
    assert.equal(supportsBiquoteSymbol('BTC/USD'), false);
    assert.equal(toBiquoteSymbol('EUR/USD'), 'EURUSD');
    assert.equal(toBiquoteSymbol('SPX'), 'US500');
    assert.equal(toBiquoteInterval('15m'), '15m');
    assert.equal(toBiquoteInterval('1D'), '1d');
    assert.equal(toBiquoteInterval('1W'), null);
  });

  it('parses /api/latest quotes using BID for Forex and MID for Gold, and parses OHLC bars', () => {
    const ticks = parseBiquoteLatestJson(
      {
        ticks: [
          { symbol: 'EURUSD', bid: 1.0745, ask: 1.0749, mid: 1.0747, marketState: 'open', timestamp: 1734250000 },
          { symbol: 'XAUUSD', bid: 2660.0, ask: 2661.0, mid: 2660.5, marketState: 'open', timestamp: 1734250000 },
        ],
      },
      { EURUSD: 'EUR/USD', XAUUSD: 'XAU/USD' }
    );

    assert.equal(ticks.length, 2);
    assert.equal(effectiveBiquotePrice(ticks[0], true), 1.0745); // Forex prefers BID
    assert.equal(effectiveBiquotePrice(ticks[1], false), 2660.5); // Gold prefers MID

    const bars = parseBiquoteOhlcJson(
      {
        bars: [
          { time: 1734250060, open: 1.075, high: 1.076, low: 1.074, close: 1.0755, volume: 120 },
          { time: 1734250000, open: 1.074, high: 1.0752, low: 1.0738, close: 1.075, volume: 95 },
        ],
      },
      5
    );
    assert.equal(bars.length, 2);
    assert.equal(bars[0].time, 1734250000); // sorted ascending
    assert.equal(bars[0].dataSource, 'biquote');
    assert.equal(bars[1].close, 1.0755);
  });
});

describe('Java Parity: Signed Alert Webhooks & SSRF Protection', () => {
  it('signs and verifies HMAC-SHA256 signatures matching Java WebhookSigner format', () => {
    const secret = 'whsec_test_secret_123';
    const ts = 1734250000;
    const body = '{"event":"alert.triggered","symbol":"EUR/USD"}';
    const sig = signWebhookPayload(secret, ts, body);

    assert.match(sig, /^sha256=[0-9a-f]{64}$/);
    assert.equal(verifyWebhookSignature(secret, ts, body, sig), true);
    assert.equal(verifyWebhookSignature(secret, ts + 1, body, sig), false);
    assert.equal(verifyWebhookSignature('wrong-secret', ts, body, sig), false);
  });

  it('blocks private, loopback, link-local metadata, and localhost SSRF targets', async () => {
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
    assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
    assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('::1'), true);
    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

    await assert.rejects(() => assertSafeWebhookUrl('http://127.0.0.1:8080/hook'), /private|reserved/i);
    await assert.rejects(() => assertSafeWebhookUrl('http://localhost:3000/hook'), /local|internal/i);
    await assert.rejects(() => assertSafeWebhookUrl('http://169.254.169.254/latest/meta-data/'), /private|reserved/i);
    await assert.rejects(() => assertSafeWebhookUrl('file:///etc/passwd'), /http or https/i);
  });
});
