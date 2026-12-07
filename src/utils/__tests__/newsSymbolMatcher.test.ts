import test from 'node:test';
import assert from 'node:assert/strict';
import type { EconomicEvent, NewsArticle } from '../../types/market';
import {
  extractSymbolMatchKeys,
  formatRelativeNewsTime,
  matchNewsForSymbol,
  parseNewsTimestampMs,
} from '../newsSymbolMatcher';

const NOW = Date.parse('2026-12-04T18:00:00Z');

const SAMPLE_NEWS: NewsArticle[] = [
  {
    id: 'n-fed',
    title: 'Fed signals patience ahead of Friday Non-Farm Payrolls and US CPI release',
    summary: 'Federal Reserve policymakers watch Treasury yields and dollar momentum.',
    content: [],
    category: 'Macro',
    source: 'Mace News',
    author: 'Desk',
    publishedAt: '2026-12-04T16:30:00Z',
    readTime: '2m',
    relatedSymbols: ['DXY'],
    sentiment: 'Neutral',
  },
  {
    id: 'n-boe',
    title: "MORE BOE'S GREENE: WAGE GROWTH IS TOO HIGH FOR UK INFLATION TARGET",
    summary: 'Bank of England rate path lifts sterling across major crosses.',
    content: [],
    category: 'Forex',
    source: 'Mace News',
    author: 'Desk',
    publishedAt: '2026-12-03T15:00:00Z',
    readTime: '2m',
    relatedSymbols: ['GBP/USD'],
    sentiment: 'Bullish',
  },
  {
    id: 'n-boj',
    title: 'BOJ Ueda hints at gradual normalization as Tokyo inflation stays firm',
    summary: 'Japanese yen firms on sovereign yield moves.',
    content: [],
    category: 'Forex',
    source: 'Reuters',
    author: 'Desk',
    publishedAt: '2026-12-04T17:15:00Z',
    readTime: '3m',
    relatedSymbols: ['USD/JPY'],
    sentiment: 'Bearish',
  },
  {
    id: 'n-gold',
    title: 'Spot gold rallies to fresh highs on central bank bullion buying',
    summary: 'Precious metals outperform amid geopolitical hedging.',
    content: [],
    category: 'Commodities',
    source: 'Bloomberg',
    author: 'Desk',
    publishedAt: '2026-12-04T14:00:00Z',
    readTime: '2m',
    relatedSymbols: ['XAU/USD'],
    sentiment: 'Bullish',
  },
];

const SAMPLE_EVENTS: EconomicEvent[] = [
  {
    id: 'ev-nfp',
    date: '2026-12-04',
    time: '13:30',
    country: 'United States',
    currency: 'USD',
    event: 'Non-Farm Payrolls',
    impact: 'High',
    previous: '210K',
    forecast: '195K',
    actual: '202K',
    description: 'US labor report',
  },
];

test('extractSymbolMatchKeys extracts currencies and assets across FX, Metals, Crypto, Indices, and Stocks', () => {
  assert.deepEqual(extractSymbolMatchKeys('EUR/USD'), ['EUR', 'USD']);
  assert.deepEqual(extractSymbolMatchKeys('GBP/JPY'), ['GBP', 'JPY']);
  assert.deepEqual(extractSymbolMatchKeys('USD/ZAR'), ['USD', 'ZAR']);
  assert.deepEqual(extractSymbolMatchKeys('EUR/CAD'), ['EUR', 'CAD']);
  assert.deepEqual(extractSymbolMatchKeys('XAU/USD'), ['XAU', 'GOLD', 'USD']);
  assert.deepEqual(extractSymbolMatchKeys('WTI'), ['OIL', 'WTI', 'USD']);
  assert.deepEqual(extractSymbolMatchKeys('BTC/USD'), ['BTC', 'BITCOIN', 'CRYPTO', 'USD']);
  assert.deepEqual(extractSymbolMatchKeys('SPX'), ['US', 'USA', 'USD', 'SPX']);
  assert.deepEqual(extractSymbolMatchKeys('NVDA'), ['US', 'USA', 'USD', 'NVDA']);
});

test('USD macro news matches every pair containing USD and excludes non-USD pairs like GBP/JPY', () => {
  for (const sym of ['EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/ZAR', 'XAU/USD', 'BTC/USD', 'DXY', 'SPX']) {
    const matched = matchNewsForSymbol(sym, SAMPLE_NEWS, SAMPLE_EVENTS, undefined, NOW);
    assert.ok(
      matched.some((m) => m.id === 'news-n-fed'),
      `Expected Fed/USD news to match ${sym}`
    );
    assert.ok(
      matched.some((m) => m.id === 'econ-ev-nfp'),
      `Expected US NFP calendar event to match ${sym}`
    );
  }

  // GBP/JPY should surface BOE/GBP and BOJ/JPY news, NOT pure USD/Fed news
  const gbpJpy = matchNewsForSymbol('GBP/JPY', SAMPLE_NEWS, SAMPLE_EVENTS, undefined, NOW);
  assert.equal(gbpJpy.some((m) => m.id === 'news-n-boe'), true);
  assert.equal(gbpJpy.some((m) => m.id === 'news-n-boj'), true);
  assert.equal(gbpJpy.some((m) => m.id === 'news-n-fed'), false);
  // Sorted strictly newest-first (BOJ 17:15 before BOE yesterday 15:00)
  assert.equal(gbpJpy[0].id, 'news-n-boj');
  assert.equal(gbpJpy[1].id, 'news-n-boe');
});

test('parseNewsTimestampMs and formatRelativeNewsTime handle ISO and relative timestamps cleanly', () => {
  assert.equal(parseNewsTimestampMs('2026-12-04T17:00:00Z', NOW), NOW - 3600 * 1000);
  assert.equal(parseNewsTimestampMs('18 mins ago', NOW), NOW - 18 * 60 * 1000);
  assert.equal(formatRelativeNewsTime(NOW - 18 * 60 * 1000, NOW), '18m ago');
  assert.equal(formatRelativeNewsTime(NOW - 26 * 3600 * 1000, NOW), 'yesterday');
});
