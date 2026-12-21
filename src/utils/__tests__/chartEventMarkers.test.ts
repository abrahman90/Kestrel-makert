import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Candle, EconomicEvent } from '../../types/market';
import { matchNewsForSymbol } from '../newsSymbolMatcher';
import {
  buildChartEventMarkers,
  formatEventDateTime,
  normalizeEventCurrencyCode,
  resolveEventCurrencyCode,
} from '../chartEventMarkers';

function makeCandles(count: number, startSec = 1_765_700_000, stepSec = 900): Candle[] {
  const out: Candle[] = [];
  let price = 1.085;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = open + (i % 2 === 0 ? 0.0004 : -0.0003);
    out.push({
      time: startSec + i * stepSec,
      open,
      high: Math.max(open, close) + 0.0002,
      low: Math.min(open, close) - 0.0002,
      close,
      volume: 100 + i,
    });
    price = close;
  }
  return out;
}

function makeEconomicEvent(overrides: Partial<EconomicEvent>): EconomicEvent {
  return {
    id: overrides.id ?? 'ev-1',
    date: overrides.date ?? '2026-12-14',
    time: overrides.time ?? '13:30',
    country: overrides.country ?? 'US',
    currency: overrides.currency ?? 'USD',
    event: overrides.event ?? 'US CPI (YoY)',
    impact: overrides.impact ?? 'High',
    actual: overrides.actual ?? '2.7%',
    forecast: overrides.forecast ?? '2.6%',
    previous: overrides.previous ?? '2.6%',
    description: overrides.description ?? 'Macro economic release',
  };
}

describe('chartEventMarkers', () => {
  it('normalizes currency and country aliases cleanly', () => {
    assert.equal(normalizeEventCurrencyCode('EUR'), 'EUR');
    assert.equal(normalizeEventCurrencyCode('Eurozone'), 'EUR');
    assert.equal(normalizeEventCurrencyCode('UK'), 'GBP');
    assert.equal(normalizeEventCurrencyCode('gbp'), 'GBP');
    assert.equal(normalizeEventCurrencyCode('USA'), 'USD');
    assert.equal(normalizeEventCurrencyCode('CNH'), 'CNY');
    assert.equal(normalizeEventCurrencyCode(''), null);
  });

  it('matches and resolves EUR, GBP, and USD logos across all corresponding pairs', () => {
    const eurEvent = makeEconomicEvent({
      id: 'ev-eur',
      country: 'EU',
      currency: 'EUR',
      event: 'ECB Interest Rate Decision',
      date: '2026-12-14',
      time: '12:15',
    });
    const gbpEvent = makeEconomicEvent({
      id: 'ev-gbp',
      country: 'UK',
      currency: 'GBP',
      event: 'BoE MPC Rate Vote',
      date: '2026-12-14',
      time: '12:00',
    });
    const usdEvent = makeEconomicEvent({
      id: 'ev-usd',
      country: 'US',
      currency: 'USD',
      event: 'FOMC Rate Decision',
      date: '2026-12-14',
      time: '19:00',
    });
    const allEvents = [eurEvent, gbpEvent, usdEvent];

    // EUR pairs get EUR flag for Euro events
    for (const sym of ['EUR/USD', 'EUR/GBP', 'EUR/JPY', 'EUR/CAD', 'DAX']) {
      const matched = matchNewsForSymbol(sym, [], allEvents);
      const eurMatch = matched.find((m) => m.economicEvent?.id === 'ev-eur');
      assert.ok(eurMatch, `${sym} should include EUR event`);
      assert.equal(resolveEventCurrencyCode(eurMatch, sym), 'EUR');
    }

    // GBP pairs get GBP flag for Pound events
    for (const sym of ['GBP/USD', 'GBP/JPY', 'EUR/GBP', 'FTSE']) {
      const matched = matchNewsForSymbol(sym, [], allEvents);
      const gbpMatch = matched.find((m) => m.economicEvent?.id === 'ev-gbp');
      assert.ok(gbpMatch, `${sym} should include GBP event`);
      assert.equal(resolveEventCurrencyCode(gbpMatch, sym), 'GBP');
    }

    // USD pairs get USD flag for Dollar events
    for (const sym of ['EUR/USD', 'GBP/USD', 'USD/ZAR', 'XAU/USD', 'BTC/USD', 'SPX']) {
      const matched = matchNewsForSymbol(sym, [], allEvents);
      const usdMatch = matched.find((m) => m.economicEvent?.id === 'ev-usd');
      assert.ok(usdMatch, `${sym} should include USD event`);
      assert.equal(resolveEventCurrencyCode(usdMatch, sym), 'USD');
    }
  });

  it('formats event date/time in the selected timezone with relative countdown/age', () => {
    const baseSec = Math.floor(Date.UTC(2026, 11, 14, 14, 30, 0) / 1000);
    const upcoming = formatEventDateTime(baseSec, 'UTC', (baseSec - 90 * 60) * 1000);
    assert.equal(upcoming.shortTime, '14:30');
    assert.ok(upcoming.fullDateTime.includes('14:30'));
    assert.equal(upcoming.relative, 'in 1h 30m');

    const past = formatEventDateTime(baseSec, 'UTC', (baseSec + 35 * 60) * 1000);
    assert.equal(past.shortTime, '14:30');
    assert.equal(past.relative, '35m ago');
  });

  it('places purple thunder marker at current price, draws vertical lines for future events, and removes events once price passes their vertical line', () => {
    const startSec = Math.floor(Date.UTC(2026, 11, 14, 0, 0, 0) / 1000);
    const candles = makeCandles(60, startSec, 900); // 00:00 -> 14:45 UTC (15m bars)
    const lastTimeSec = candles[candles.length - 1].time; // 14:45 UTC

    const pastEvent = makeEconomicEvent({
      id: 'past-eur',
      country: 'EU',
      currency: 'EUR',
      event: 'Eurozone CPI',
      impact: 'High',
      date: '2026-12-14',
      time: '07:30',
    });
    const upcomingEvent1 = makeEconomicEvent({
      id: 'fut-usd-1',
      country: 'US',
      currency: 'USD',
      event: 'US Retail Sales',
      impact: 'High',
      date: '2026-12-14',
      time: '15:45', // 1 hour ahead (4 bars right of current candle)
    });
    const upcomingEvent2 = makeEconomicEvent({
      id: 'fut-usd-2',
      country: 'US',
      currency: 'USD',
      event: 'US Core Retail Sales',
      impact: 'Medium',
      date: '2026-12-14',
      time: '15:45', // same vertical line -> clusters into count 2
    });

    const matched = matchNewsForSymbol(
      'EUR/USD',
      [],
      [pastEvent, upcomingEvent1, upcomingEvent2],
      undefined,
      lastTimeSec * 1000
    );

    // Before price passes 15:45:
    // - Current-price purple thunder marker exists at lastIdx without vertical line
    // - Past 07:30 event is already gone (economicOnlyFuture=true)
    // - Future 15:45 events cluster into 1 vertical dashed line with 2 items
    const beforePass = buildChartEventMarkers({
      items: matched,
      candles,
      timeframe: '15m',
      instrumentSymbol: 'EUR/USD',
      plotWidth: 900,
      actualCount: 72,
      viewStart: 0,
      startIndex: 0,
      endIndex: 60,
      showEconomic: true,
      economicOnlyFuture: true,
      showNews: true,
      nowSec: lastTimeSec,
    });

    const flashMarker = beforePass.find((m) => m.kind === 'current_price');
    assert.ok(flashMarker, 'current_price thunder marker should exist');
    assert.equal(flashMarker.drawVerticalLine, false);
    assert.equal(flashMarker.barIndex, candles.length - 1);

    const econMarkersBefore = beforePass.filter((m) => m.kind === 'economic');
    assert.equal(econMarkersBefore.length, 1);
    assert.equal(econMarkersBefore[0].drawVerticalLine, true);
    assert.equal(econMarkersBefore[0].items.length, 2);
    assert.equal(econMarkersBefore[0].currencyCode, 'USD');
    assert.equal(econMarkersBefore[0].highestImpact, 'High');
    assert.ok(econMarkersBefore[0].lineX > flashMarker.x);

    // Now simulate live price / time reaching & passing 15:45 -> economic event & its vertical line DISAPPEAR!
    const passedTimeSec = Math.floor(Date.UTC(2026, 11, 14, 15, 45, 0) / 1000);
    const afterPass = buildChartEventMarkers({
      items: matched,
      candles,
      timeframe: '15m',
      instrumentSymbol: 'EUR/USD',
      plotWidth: 900,
      actualCount: 72,
      viewStart: 0,
      startIndex: 0,
      endIndex: 60,
      showEconomic: true,
      economicOnlyFuture: true,
      showNews: true,
      nowSec: passedTimeSec,
    });

    assert.equal(afterPass.filter((m) => m.kind === 'economic').length, 0);
    assert.equal(afterPass.filter((m) => m.kind === 'current_price').length, 1);

    // When showEconomic is false, economic markers are hidden
    const hiddenEcon = buildChartEventMarkers({
      items: matched,
      candles,
      timeframe: '15m',
      instrumentSymbol: 'EUR/USD',
      plotWidth: 900,
      actualCount: 72,
      viewStart: 0,
      startIndex: 0,
      endIndex: 60,
      showEconomic: false,
      economicOnlyFuture: false,
      showNews: false,
      nowSec: lastTimeSec,
    });
    assert.equal(hiddenEcon.length, 0);
  });
});
