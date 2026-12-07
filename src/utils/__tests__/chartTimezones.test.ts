import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatAxisTimestamp,
  formatClockTime,
  formatCrosshairTimestamp,
  formatUtcOffsetLabel,
  getExchangeTimeZone,
  isValidIanaTimeZone,
  normalizeSettingsTimezone,
  resolveEffectiveTimeZone,
} from '../chartTimezones';

describe('chartTimezones', () => {
  it('validates IANA timezones and rejects invalid names', () => {
    assert.equal(isValidIanaTimeZone('UTC'), true);
    assert.equal(isValidIanaTimeZone('America/New_York'), true);
    assert.equal(isValidIanaTimeZone('Asia/Tokyo'), true);
    assert.equal(isValidIanaTimeZone('Not/A_Zone'), false);
    assert.equal(isValidIanaTimeZone(''), false);
  });

  it('resolves exchange timezones accurately by exchange and category', () => {
    assert.equal(getExchangeTimeZone('NASDAQ', 'Stocks')?.iana, 'America/New_York');
    assert.equal(getExchangeTimeZone('LSE', 'Stocks')?.iana, 'Europe/London');
    assert.equal(getExchangeTimeZone('XETRA', 'Indices')?.iana, 'Europe/Berlin');
    assert.equal(getExchangeTimeZone('TSE', 'Stocks')?.iana, 'Asia/Tokyo');
    assert.equal(getExchangeTimeZone('BINANCE', 'Crypto')?.iana, 'UTC');

    assert.equal(resolveEffectiveTimeZone('exchange', 'NASDAQ', 'Stocks'), 'America/New_York');
    assert.equal(resolveEffectiveTimeZone('exchange', 'BINANCE', 'Crypto'), 'UTC');
    assert.equal(resolveEffectiveTimeZone('Asia/Tokyo', 'NASDAQ', 'Stocks'), 'Asia/Tokyo');
    assert.equal(resolveEffectiveTimeZone('Invalid/Zone', 'NASDAQ', 'Stocks'), 'UTC');
  });

  it('converts UTC epoch seconds across timezones including DST shifts', () => {
    // 2026-01-15T14:30:00Z (winter: New York is UTC-5 -> 09:30, Tokyo is UTC+9 -> 23:30)
    const winterEpoch = Date.UTC(2026, 0, 15, 14, 30, 0) / 1000;
    assert.equal(formatAxisTimestamp(winterEpoch, '15m', 'UTC'), '14:30');
    assert.equal(formatAxisTimestamp(winterEpoch, '15m', 'America/New_York'), '09:30');
    assert.equal(formatAxisTimestamp(winterEpoch, '15m', 'Asia/Tokyo'), '23:30');

    // 2026-07-15T14:30:00Z (summer DST: New York is UTC-4 -> 10:30, London is UTC+1 -> 15:30)
    const summerEpoch = Date.UTC(2026, 6, 15, 14, 30, 0) / 1000;
    assert.equal(formatAxisTimestamp(summerEpoch, '1h', 'America/New_York'), '10:30');
    assert.equal(formatAxisTimestamp(summerEpoch, '1h', 'Europe/London'), '15:30');

    // UTC offset label reflects winter vs summer DST
    assert.equal(formatUtcOffsetLabel('UTC', new Date(winterEpoch * 1000)), 'UTC');
    assert.equal(formatUtcOffsetLabel('America/New_York', new Date(winterEpoch * 1000)), 'UTC-5');
    assert.equal(formatUtcOffsetLabel('America/New_York', new Date(summerEpoch * 1000)), 'UTC-4');
  });

  it('formats live clock and crosshair labels in the selected timezone', () => {
    const sampleDate = new Date(Date.UTC(2026, 2, 10, 18, 5, 9));
    assert.equal(formatClockTime(sampleDate, 'UTC'), '18:05:09');
    assert.equal(formatClockTime(sampleDate, 'Asia/Dubai'), '22:05:09');

    const crosshairUtc = formatCrosshairTimestamp(sampleDate.getTime() / 1000, '5m', 'UTC');
    const crosshairTokyo = formatCrosshairTimestamp(sampleDate.getTime() / 1000, '5m', 'Asia/Tokyo');
    assert.match(crosshairUtc, /18:05/);
    assert.match(crosshairTokyo, /03:05/);
  });

  it('normalizes legacy timezone labels into valid IANA identifiers or exchange/UTC', () => {
    assert.equal(normalizeSettingsTimezone('UTC'), 'UTC');
    assert.equal(normalizeSettingsTimezone('exchange'), 'exchange');
    assert.equal(normalizeSettingsTimezone('America/New_York (UTC-5)'), 'America/New_York');
    assert.equal(normalizeSettingsTimezone('Tokyo JST'), 'Asia/Tokyo');
    assert.equal(normalizeSettingsTimezone(''), 'UTC');
  });
});
