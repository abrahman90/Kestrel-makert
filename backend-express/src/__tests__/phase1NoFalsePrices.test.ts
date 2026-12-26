import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../config.js';
import { eventBus } from '../services/eventBus.js';
import {
  buildPersistCandlesUpsertSql,
  filterClosedMarketWeekendBars,
  HIDDEN_NO_LIVE_SOURCE_SYMBOLS,
  isCandleBarClosed,
  isSymbolHiddenInLiveMode,
  MarketDataEngine,
  persistCandlesWithQuery,
  STALE_QUOTE_THRESHOLD_SEC,
} from '../services/marketData/ohlcEngine.js';
import { isQuoteEligibleForAlert } from '../services/marketData/alertEngine.js';
import { shouldSeedPlaceholderNewsAndCalendar } from '../routes/news.js';
import { isOhlcMismatch } from '../scripts/auditCandles.js';

function createEngineWithSymbols(symbols: Array<{ id: number; symbol: string; assetClass: string; category: 'Forex' | 'Crypto' | 'Stocks' | 'Indices' | 'Commodities'; decimals: number }>) {
  const engine = new MarketDataEngine();
  const map = (engine as unknown as { symbolsByName: Map<string, unknown> }).symbolsByName;
  for (const s of symbols) {
    map.set(s.symbol, {
      id: s.id,
      symbol: s.symbol,
      name: s.symbol,
      exchange: s.category === 'Crypto' ? 'BINANCE' : 'FX Spot',
      assetClass: s.assetClass,
      category: s.category,
      sector: 'Test',
      decimals: s.decimals,
      active: true,
    });
  }
  return engine;
}

describe('Phase 1: Remove false prices & real-only alert evaluation', () => {
  it('emitFallbackTicks creates zero ticks in live mode and never broadcasts simulated ticks', () => {
    const prevMode = config.marketData.mode;
    config.marketData.mode = 'live';
    const received: unknown[] = [];
    const listener = (t: unknown) => received.push(t);
    eventBus.onTick(listener);

    try {
      const engine = createEngineWithSymbols([
        { id: 1, symbol: 'EUR/USD', assetClass: 'FOREX', category: 'Forex', decimals: 5 },
        { id: 2, symbol: 'NVDA', assetClass: 'STOCK', category: 'Stocks', decimals: 2 },
      ]);

      // Even if a quote existed, live mode must emit 0 fallback ticks
      const count = engine.emitFallbackTicks('live');
      assert.equal(count, 0);
      assert.equal(received.length, 0);

      // Direct simulated ingestTick must also be dropped in live mode
      engine.ingestTick('EUR/USD', 1.075, 1, Math.floor(Date.now() / 1000), 'simulated');
      assert.equal(received.length, 0);
      assert.equal(engine.getLivePrice('EUR/USD'), null);
    } finally {
      eventBus.off('tick', listener);
      config.marketData.mode = prevMode;
    }
  });

  it('hides the 6 US stocks in live mode and never presents DEFAULT_PRICES as a market price', () => {
    const prevMode = config.marketData.mode;
    config.marketData.mode = 'live';

    try {
      for (const stock of ['NVDA', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'META']) {
        assert.equal(HIDDEN_NO_LIVE_SOURCE_SYMBOLS.has(stock), true);
        assert.equal(isSymbolHiddenInLiveMode(stock, 'live'), true);
        assert.equal(isSymbolHiddenInLiveMode(stock, 'simulated'), false);
      }

      const engine = createEngineWithSymbols([
        { id: 1, symbol: 'EUR/USD', assetClass: 'FOREX', category: 'Forex', decimals: 5 },
        { id: 2, symbol: 'BTC/USD', assetClass: 'CRYPTO', category: 'Crypto', decimals: 2 },
        { id: 3, symbol: 'NVDA', assetClass: 'STOCK', category: 'Stocks', decimals: 2 },
        { id: 4, symbol: 'AAPL', assetClass: 'STOCK', category: 'Stocks', decimals: 2 },
      ]);

      // Hidden US stocks excluded from live instrument lists
      const listed = engine.listInstruments();
      const listedSyms = listed.map((i) => i.symbol);
      assert.deepEqual(listedSyms, ['EUR/USD', 'BTC/USD']);

      // Unseeded live symbols must return "no data" with price: null (never DEFAULT_PRICES!)
      const eurDto = listed.find((i) => i.symbol === 'EUR/USD')!;
      assert.equal(eurDto.price, null);
      assert.equal(eurDto.dataStatus, 'NO_DATA');
      assert.equal(eurDto.noData, true);
      assert.equal(eurDto.lastUpdatedAt, null);

      // Direct /quotes lookup for a hidden stock also returns NO_DATA with price: null
      const nvdaDtos = engine.getQuotes(['NVDA']);
      assert.equal(nvdaDtos.length, 1);
      assert.equal(nvdaDtos[0].price, null);
      assert.equal(nvdaDtos[0].dataStatus, 'NO_DATA');
      assert.equal(nvdaDtos[0].noData, true);
    } finally {
      config.marketData.mode = prevMode;
    }
  });

  it('keeps the last real price and timestamp when a real feed stops and marks it STALE', () => {
    const prevMode = config.marketData.mode;
    config.marketData.mode = 'live';

    try {
      const engine = createEngineWithSymbols([
        { id: 1, symbol: 'BTC/USD', assetClass: 'CRYPTO', category: 'Crypto', decimals: 2 },
      ]);
      const realTs = Math.floor(Date.now() / 1000);
      engine.ingestTick('BTC/USD', 95432.1, 2.5, realTs, 'binance');

      // Fresh immediately after real tick
      const freshQuote = engine.getQuotes(['BTC/USD'])[0];
      assert.equal(freshQuote.price, 95432.1);
      assert.equal(freshQuote.dataStatus, 'LIVE');
      assert.ok(freshQuote.lastUpdatedAt);

      // Simulate feed stopping for > STALE_QUOTE_THRESHOLD_SEC
      const quotesMap = (engine as unknown as { quotes: Map<string, { lastTickAtSec: number }> }).quotes;
      const staleTs = realTs - (STALE_QUOTE_THRESHOLD_SEC + 30);
      quotesMap.get('BTC/USD')!.lastTickAtSec = staleTs;

      const staleDto = engine.getQuotes(['BTC/USD'])[0];
      assert.equal(staleDto.price, 95432.1); // keeps last real price
      assert.equal(staleDto.dataStatus, 'STALE'); // explicitly marked STALE
      assert.equal(staleDto.lastUpdatedAt, new Date(staleTs * 1000).toISOString());
      assert.equal(engine.getFreshRealQuote('BTC/USD', STALE_QUOTE_THRESHOLD_SEC, realTs), null);
    } finally {
      config.marketData.mode = prevMode;
    }
  });

  it('alerts reject simulated, stale, closed, missing, and hidden-stock prices while accepting fresh real quotes', () => {
    const nowSec = 1_760_000_000;

    // 1. Simulated price in live mode -> rejected
    const sim = isQuoteEligibleForAlert({
      symbol: 'EUR/USD',
      price: 1.08,
      provider: 'simulated',
      quoteTimeSec: nowSec - 2,
      mode: 'live',
      maxAgeSec: 60,
      nowSec,
    });
    assert.equal(sim.eligible, false);
    assert.equal(sim.reason, 'SIMULATED_OR_UNREAL_PRICE');

    // 2. Stale real price (> 60s old) -> rejected
    const stale = isQuoteEligibleForAlert({
      symbol: 'BTC/USD',
      price: 95000,
      provider: 'binance',
      quoteTimeSec: nowSec - 95,
      mode: 'live',
      maxAgeSec: 60,
      nowSec,
    });
    assert.equal(stale.eligible, false);
    assert.equal(stale.reason, 'STALE_PRICE');

    // 3. Hidden US stock in live mode -> rejected
    const hiddenStock = isQuoteEligibleForAlert({
      symbol: 'NVDA',
      price: 140,
      provider: 'twelvedata',
      quoteTimeSec: nowSec - 1,
      mode: 'live',
      maxAgeSec: 60,
      nowSec,
    });
    assert.equal(hiddenStock.eligible, false);
    assert.equal(hiddenStock.reason, 'NO_LIVE_SOURCE');

    // 4. Closed market -> rejected
    const closed = isQuoteEligibleForAlert({
      symbol: 'EUR/USD',
      price: 1.08,
      provider: 'biquote',
      quoteTimeSec: nowSec - 5,
      mode: 'live',
      maxAgeSec: 60,
      isClosed: true,
      nowSec,
    });
    assert.equal(closed.eligible, false);
    assert.equal(closed.reason, 'MARKET_CLOSED');

    // 5. Missing price -> rejected
    const missing = isQuoteEligibleForAlert({
      symbol: 'EUR/USD',
      price: null,
      provider: 'biquote',
      quoteTimeSec: nowSec - 5,
      mode: 'live',
      maxAgeSec: 60,
      nowSec,
    });
    assert.equal(missing.eligible, false);
    assert.equal(missing.reason, 'NO_PRICE');

    // 6. Fresh real quote -> eligible
    const fresh = isQuoteEligibleForAlert({
      symbol: 'BTC/USD',
      price: 95123.45,
      provider: 'binance',
      quoteTimeSec: nowSec - 3,
      mode: 'live',
      maxAgeSec: 60,
      nowSec,
    });
    assert.equal(fresh.eligible, true);
  });

  it('persistCandles overwrites stored values for complete provider history, but never lets a partial tick candle overwrite a complete one', async () => {
    // Verify SQL clauses explicitly
    const historySql = buildPersistCandlesUpsertSql('($1)', 'provider_history');
    assert.match(historySql, /open = EXCLUDED\.open/);
    assert.match(historySql, /high = EXCLUDED\.high/);
    assert.match(historySql, /low = EXCLUDED\.low/);
    assert.match(historySql, /close = EXCLUDED\.close/);
    assert.match(historySql, /is_complete = TRUE/);
    assert.doesNotMatch(historySql, /GREATEST\(candles\.high/);

    const tickSql = buildPersistCandlesUpsertSql('($1)', 'tick_aggregated');
    assert.match(tickSql, /WHERE candles\.is_complete = FALSE/);
    assert.match(tickSql, /is_complete = FALSE/);

    // Simulate PostgreSQL table upsert behavior end-to-end across BOTH cases
    interface StoredRow {
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      dataSource: string;
      isComplete: boolean;
    }
    const table = new Map<string, StoredRow>();

    const mockQuery = async (sql: string, args: unknown[] = []) => {
      const [symId, tf, timeSec, open, high, low, close, volume, dataSource, isComplete] = args as [
        number,
        string,
        number,
        number,
        number,
        number,
        number,
        number,
        string,
        boolean,
      ];
      const key = `${symId}|${tf}|${timeSec}`;
      const existing = table.get(key);
      if (!existing) {
        table.set(key, { open, high, low, close, volume, dataSource, isComplete });
        return;
      }
      if (sql.includes('is_complete = TRUE')) {
        // provider_history: unconditionally overwrite stored OHLC (repairs corrupted highs/lows)
        table.set(key, { open, high, low, close, volume, dataSource, isComplete: true });
      } else if (sql.includes('WHERE candles.is_complete = FALSE')) {
        // tick_aggregated: only update if stored row is incomplete; NEVER overwrite complete row
        if (!existing.isComplete) {
          table.set(key, {
            open: existing.open,
            high: Math.max(existing.high, high),
            low: Math.min(existing.low, low),
            close,
            volume: Math.max(existing.volume, volume),
            dataSource,
            isComplete: false,
          });
        }
      }
    };

    const barTime = 1_760_000_400;

    // Seed a corrupted bar (e.g., artificially widened high/low from old simulated ticks)
    table.set(`1|1h|${barTime}`, {
      open: 1.07,
      high: 1.0999,
      low: 1.0501,
      close: 1.08,
      volume: 500,
      dataSource: 'biquote',
      isComplete: false,
    });

    // Case 1: Complete provider history MUST overwrite corrupted stored values
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: barTime, open: 1.071, high: 1.074, low: 1.069, close: 1.073, volume: 120 }],
      'biquote',
      'provider_history'
    );
    const afterProvider = table.get(`1|1h|${barTime}`)!;
    assert.equal(afterProvider.open, 1.071);
    assert.equal(afterProvider.high, 1.074); // corrupted 1.0999 cleanly overwritten!
    assert.equal(afterProvider.low, 1.069); // corrupted 1.0501 cleanly overwritten!
    assert.equal(afterProvider.close, 1.073);
    assert.equal(afterProvider.isComplete, true);

    // Case 2: Partial tick-built candle (e.g. after server restart) MUST NOT overwrite the complete bar
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: barTime, open: 1.073, high: 1.0732, low: 1.0728, close: 1.0731, volume: 4 }],
      'biquote',
      'tick_aggregated'
    );
    const afterRestartTick = table.get(`1|1h|${barTime}`)!;
    assert.deepEqual(afterRestartTick, afterProvider);

    // Case 3: Partial tick-built candle on a NEW bar still inserts & merges with subsequent tick updates
    const newBarTime = barTime + 3600;
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: newBarTime, open: 1.073, high: 1.074, low: 1.0725, close: 1.0735, volume: 10 }],
      'biquote',
      'tick_aggregated'
    );
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: newBarTime, open: 1.0735, high: 1.075, low: 1.073, close: 1.0745, volume: 22 }],
      'biquote',
      'tick_aggregated'
    );
    const mergedTickBar = table.get(`1|1h|${newBarTime}`)!;
    assert.equal(mergedTickBar.open, 1.073);
    assert.equal(mergedTickBar.high, 1.075);
    assert.equal(mergedTickBar.low, 1.0725);
    assert.equal(mergedTickBar.close, 1.0745);
    assert.equal(mergedTickBar.isComplete, false);
  });

  it('marks still-forming provider history bars is_complete = FALSE so the final tick-built bar updates high, low, and close', async () => {
    // 2026-12-26 10:15:00 UTC (midway through the 10:00 1h candle)
    const closedBarTime = Math.floor(Date.UTC(2026, 11, 26, 9, 0, 0) / 1000);
    const formingBarTime = Math.floor(Date.UTC(2026, 11, 26, 10, 0, 0) / 1000);
    const midBarNowSec = Math.floor(Date.UTC(2026, 11, 26, 10, 15, 0) / 1000);

    assert.equal(isCandleBarClosed(closedBarTime, '1h', midBarNowSec), true);
    assert.equal(isCandleBarClosed(formingBarTime, '1h', midBarNowSec), false);
    // Monthly boundary check (31-day January)
    const janStart = Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000);
    const jan31 = Math.floor(Date.UTC(2026, 0, 31, 12, 0, 0) / 1000);
    const feb1 = Math.floor(Date.UTC(2026, 1, 1, 0, 0, 0) / 1000);
    assert.equal(isCandleBarClosed(janStart, '1M', jan31), false);
    assert.equal(isCandleBarClosed(janStart, '1M', feb1), true);

    interface StoredRow {
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      dataSource: string;
      isComplete: boolean;
    }
    const table = new Map<string, StoredRow>();

    const mockQuery = async (sql: string, args: unknown[] = []) => {
      // Handle batched rows (10 params per row)
      for (let i = 0; i < args.length; i += 10) {
        const symId = args[i] as number;
        const tf = args[i + 1] as string;
        const timeSec = args[i + 2] as number;
        const open = args[i + 3] as number;
        const high = args[i + 4] as number;
        const low = args[i + 5] as number;
        const close = args[i + 6] as number;
        const volume = args[i + 7] as number;
        const dataSource = args[i + 8] as string;
        const isComplete = args[i + 9] as boolean;
        const key = `${symId}|${tf}|${timeSec}`;
        const existing = table.get(key);
        if (!existing) {
          table.set(key, { open, high, low, close, volume, dataSource, isComplete });
          continue;
        }
        if (sql.includes('WHERE candles.is_complete = FALSE')) {
          if (!existing.isComplete) {
            table.set(key, {
              open: existing.open,
              high: Math.max(existing.high, high),
              low: Math.min(existing.low, low),
              close,
              volume: Math.max(existing.volume, volume),
              dataSource,
              isComplete: false,
            });
          }
        } else if (sql.includes('is_complete = TRUE')) {
          table.set(key, { open, high, low, close, volume, dataSource, isComplete: true });
        } else {
          // provider_forming
          table.set(key, { open, high, low, close, volume, dataSource, isComplete: false });
        }
      }
    };

    // 1. At 10:15, provider history returns closed 09:00 bar + still-forming 10:00 bar
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [
        { time: closedBarTime, open: 1.07, high: 1.073, low: 1.069, close: 1.072, volume: 300 },
        { time: formingBarTime, open: 1.072, high: 1.0735, low: 1.0715, close: 1.0725, volume: 40 },
      ],
      'biquote',
      'provider_history',
      midBarNowSec
    );

    const storedClosed = table.get(`1|1h|${closedBarTime}`)!;
    const storedForming = table.get(`1|1h|${formingBarTime}`)!;
    assert.equal(storedClosed.isComplete, true);
    assert.equal(storedForming.isComplete, false);

    // 2. At 11:00 rollover, ticks have pushed 10:00 bar to higher high, lower low, and new close
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: formingBarTime, open: 1.072, high: 1.078, low: 1.0702, close: 1.0765, volume: 210 }],
      'biquote',
      'tick_aggregated',
      formingBarTime + 3600
    );

    const afterRollover = table.get(`1|1h|${formingBarTime}`)!;
    assert.equal(afterRollover.open, 1.072);
    assert.equal(afterRollover.high, 1.078);
    assert.equal(afterRollover.low, 1.0702);
    assert.equal(afterRollover.close, 1.0765);
    assert.equal(afterRollover.volume, 210);
    assert.equal(afterRollover.isComplete, false);

    // 3. Meanwhile, a partial tick bar for the closed 09:00 bar is STILL blocked from overwriting it
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: closedBarTime, open: 1.072, high: 1.0721, low: 1.0719, close: 1.072, volume: 2 }],
      'biquote',
      'tick_aggregated',
      formingBarTime + 3600
    );
    assert.deepEqual(table.get(`1|1h|${closedBarTime}`), storedClosed);

    // 4. After 11:00, a fresh provider_history fetch promotes the now-closed 10:00 bar to is_complete = TRUE
    await persistCandlesWithQuery(
      mockQuery,
      1,
      '1h',
      [{ time: formingBarTime, open: 1.072, high: 1.0782, low: 1.0701, close: 1.0764, volume: 215 }],
      'biquote',
      'provider_history',
      formingBarTime + 3660
    );
    const finalized = table.get(`1|1h|${formingBarTime}`)!;
    assert.equal(finalized.high, 1.0782);
    assert.equal(finalized.low, 1.0701);
    assert.equal(finalized.close, 1.0764);
    assert.equal(finalized.isComplete, true);
  });

  it('auditCandles mismatch detector flags simulated-widened bars stored under real provider names', () => {
    const clean = isOhlcMismatch(
      { open: 1.07485, high: 1.0752, low: 1.0741, close: 1.0749 },
      { open: 1.07485, high: 1.07521, low: 1.0741, close: 1.0749 },
      5
    );
    assert.equal(clean.mismatch, false);

    const corrupted = isOhlcMismatch(
      { open: 1.07485, high: 1.0795, low: 1.0741, close: 1.0749 },
      { open: 1.07485, high: 1.0752, low: 1.0741, close: 1.0749 },
      5
    );
    assert.equal(corrupted.mismatch, true);
  });

  it('filters stored weekend candles on read for Forex/Metals/Indices while preserving 24/7 Crypto (without DB deletes)', async () => {
    // 2026-12-18 is Friday (EST = UTC-5):
    //   15:00 NY = 20:00 UTC (OPEN)
    //   18:00 NY = 23:00 UTC (CLOSED weekend)
    // 2026-12-19 Saturday 12:00 NY = 17:00 UTC (CLOSED weekend)
    // 2026-12-20 Sunday 10:00 NY = 15:00 UTC (CLOSED weekend)
    // 2026-12-20 Sunday 18:00 NY = 23:00 UTC (OPEN)
    const friOpen = Math.floor(Date.UTC(2026, 11, 18, 20, 0, 0) / 1000);
    const friClosed = Math.floor(Date.UTC(2026, 11, 18, 23, 0, 0) / 1000);
    const satClosed = Math.floor(Date.UTC(2026, 11, 19, 17, 0, 0) / 1000);
    const sunClosed = Math.floor(Date.UTC(2026, 11, 20, 15, 0, 0) / 1000);
    const sunOpen = Math.floor(Date.UTC(2026, 11, 20, 23, 0, 0) / 1000);

    const rawStoredBars = [friOpen, friClosed, satClosed, sunClosed, sunOpen].map((t) => ({
      time: t,
      open: 1.08,
      high: 1.081,
      low: 1.079,
      close: 1.0805,
      volume: 50,
      dataSource: 'biquote',
    }));

    // Direct filter check
    const fxFiltered = filterClosedMarketWeekendBars(rawStoredBars, 'Forex', '1h');
    assert.deepEqual(
      fxFiltered.map((b) => b.time),
      [friOpen, sunOpen]
    );
    const cryptoFiltered = filterClosedMarketWeekendBars(rawStoredBars, 'Crypto', '1h');
    assert.equal(cryptoFiltered.length, 5);

    // End-to-end MarketDataEngine.getCandles() read path check with stubbed stored query
    const engine = createEngineWithSymbols([
      { id: 1, symbol: 'EUR/USD', assetClass: 'FOREX', category: 'Forex', decimals: 5 },
      { id: 2, symbol: 'BTC/USD', assetClass: 'CRYPTO', category: 'Crypto', decimals: 2 },
    ]);
    const internal = engine as unknown as {
      newestTimeCache: { set: (k: string, v: number) => void };
      queryStoredCandles: () => Promise<typeof rawStoredBars>;
      fetchExternalCandles: () => Promise<typeof rawStoredBars>;
    };
    internal.newestTimeCache.set('EUR/USD|1h', sunOpen);
    internal.newestTimeCache.set('BTC/USD|1h', sunOpen);
    internal.queryStoredCandles = async () => rawStoredBars;
    internal.fetchExternalCandles = async () => [];

    const fxRead = await engine.getCandles({
      symbol: 'EUR/USD',
      timeframe: '1h',
      limit: 50,
      before: sunOpen + 3600,
      maxHistoryBars: 5000,
    });
    assert.deepEqual(
      fxRead.candles.map((c) => c.time),
      [friOpen, sunOpen]
    );

    const btcRead = await engine.getCandles({
      symbol: 'BTC/USD',
      timeframe: '1h',
      limit: 50,
      before: sunOpen + 3600,
      maxHistoryBars: 5000,
    });
    assert.equal(btcRead.candles.length, 5);
  });

  it('disables placeholder news articles and economic calendar seeding in live mode', () => {
    assert.equal(shouldSeedPlaceholderNewsAndCalendar('live'), false);
    assert.equal(shouldSeedPlaceholderNewsAndCalendar('LIVE'), false);
    assert.equal(shouldSeedPlaceholderNewsAndCalendar('simulated'), true);
  });
});
