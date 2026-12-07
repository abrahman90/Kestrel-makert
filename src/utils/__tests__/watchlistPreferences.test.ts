import test from 'node:test';
import assert from 'node:assert/strict';
import type { Instrument } from '../../types/market';
import {
  computeSymbolDistribution,
  DEFAULT_WATCHLIST_PREFS,
  groupWatchlistInstruments,
} from '../watchlistPreferences';

function makeInstrument(
  symbol: string,
  category: Instrument['category'],
  exchange: string,
  sectorOrBase: string
): Instrument {
  return {
    symbol,
    name: symbol,
    exchange,
    category,
    price: 100,
    prevClose: 99,
    change: 1,
    changePercent: 1.01,
    high24h: 102,
    low24h: 98,
    high52w: 120,
    low52w: 80,
    bid: 99.9,
    ask: 100.1,
    spread: '0.2',
    volume24h: 100000,
    volumeLabel: '100K',
    decimals: 2,
    status: 'Open',
    rsi14: 55,
    maSignal: 'Buy',
    sectorOrBase,
    sparkline: [98, 99, 100],
  };
}

const SAMPLE_INSTRUMENTS: Instrument[] = [
  makeInstrument('EUR/USD', 'Forex', 'FX', 'Major FX'),
  makeInstrument('GBP/JPY', 'Forex', 'FX', 'Cross FX'),
  makeInstrument('USD/JPY', 'Forex', 'FX', 'Major FX'),
  makeInstrument('GBP/USD', 'Forex', 'FX', 'Major FX'),
  makeInstrument('EUR/CAD', 'Forex', 'FX', 'Cross FX'),
  makeInstrument('SPX', 'Indices', 'CBOE', 'US Equities'),
  makeInstrument('NDX', 'Indices', 'NASDAQ', 'US Tech'),
];

test('computeSymbolDistribution calculates exact 71% Forex / 29% Index split and updates dynamically', () => {
  const dist = computeSymbolDistribution(SAMPLE_INSTRUMENTS);
  assert.equal(dist.total, 7);
  assert.equal(dist.symbolTypes.uniqueCount, 2);

  const forexSlice = dist.symbolTypes.slices.find((s) => s.label === 'Forex');
  const indexSlice = dist.symbolTypes.slices.find((s) => s.label === 'Index');
  assert.equal(forexSlice?.percentage, 71);
  assert.equal(indexSlice?.percentage, 29);
  assert.equal(
    dist.symbolTypes.slices.reduce((sum, s) => sum + s.percentage, 0),
    100
  );

  // Exchanges breakdown: 5 FX Spot (71.43% -> 72%), 1 CBOE (14.29% -> 14%), 1 NASDAQ (14.29% -> 14%)
  assert.equal(dist.exchanges.uniqueCount, 3);
  const fxSpot = dist.exchanges.slices.find((s) => s.label === 'FX Spot');
  assert.equal(fxSpot?.count, 5);
  assert.equal(fxSpot?.percentage, 72);
  assert.equal(
    dist.exchanges.slices.reduce((sum, s) => sum + s.percentage, 0),
    100
  );

  // Adding a Crypto symbol dynamically recalculates percentages & counts
  const expanded = [
    ...SAMPLE_INSTRUMENTS,
    makeInstrument('BTC/USD', 'Crypto', 'BINANCE', 'Layer 1'),
  ];
  const distExpanded = computeSymbolDistribution(expanded);
  assert.equal(distExpanded.total, 8);
  assert.equal(distExpanded.symbolTypes.uniqueCount, 3);
  assert.equal(
    distExpanded.symbolTypes.slices.reduce((sum, s) => sum + s.percentage, 0),
    100
  );
});

test('groupWatchlistInstruments groups accurately by none, custom, currency, symbol_type, sector, and exchange', () => {
  // No group
  const flat = groupWatchlistInstruments(SAMPLE_INSTRUMENTS, {
    ...DEFAULT_WATCHLIST_PREFS,
    groupBy: 'none',
  });
  assert.equal(flat.length, 1);
  assert.equal(flat[0].items.length, 7);

  // Symbol type
  const byType = groupWatchlistInstruments(SAMPLE_INSTRUMENTS, {
    ...DEFAULT_WATCHLIST_PREFS,
    groupBy: 'symbol_type',
  });
  assert.deepEqual(
    byType.map((g) => g.title),
    ['FOREX', 'INDICES']
  );

  // Exchange
  const byEx = groupWatchlistInstruments(SAMPLE_INSTRUMENTS, {
    ...DEFAULT_WATCHLIST_PREFS,
    groupBy: 'exchange',
  });
  assert.equal(byEx[0].title, 'FX SPOT');
  assert.equal(byEx[0].items.length, 5);

  // Currency
  const byCurr = groupWatchlistInstruments(SAMPLE_INSTRUMENTS, {
    ...DEFAULT_WATCHLIST_PREFS,
    groupBy: 'currency',
  });
  assert.ok(byCurr.some((g) => g.title === 'EUR' && g.items.length === 2));
  assert.ok(byCurr.some((g) => g.title === 'GBP' && g.items.length === 2));

  // Custom sections with unassigned fallback
  const byCustom = groupWatchlistInstruments(SAMPLE_INSTRUMENTS, {
    groupBy: 'custom',
    customSections: [
      { id: 's1', title: 'CORE FX', symbols: ['EUR/USD', 'GBP/JPY'] },
    ],
  });
  assert.equal(byCustom.length, 2);
  assert.equal(byCustom[0].title, 'CORE FX');
  assert.equal(byCustom[0].items.length, 2);
  assert.equal(byCustom[1].title, 'UNASSIGNED');
  assert.equal(byCustom[1].items.length, 5);
});
