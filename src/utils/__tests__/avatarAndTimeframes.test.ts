import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectImageFormatFromBytes, getUserInitials } from '../avatarHelpers';
import {
  isSupportedTimeframe,
  normalizeFavoriteTimeframes,
  parseQuickTimeframeInput,
  SUPPORTED_TIMEFRAMES,
} from '../timeframes';

describe('avatarHelpers & timeframes', () => {
  it('detects PNG, JPEG, and WebP strictly from magic bytes and rejects SVG/text', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

    assert.equal(detectImageFormatFromBytes(png), 'image/png');
    assert.equal(detectImageFormatFromBytes(jpg), 'image/jpeg');
    assert.equal(detectImageFormatFromBytes(webp), 'image/webp');
    assert.equal(detectImageFormatFromBytes(svg), null);
  });

  it('computes deterministic user initials from name or email', () => {
    assert.equal(getUserInitials('Ada Lovelace', 'ada@kestrel.io'), 'AL');
    assert.equal(getUserInitials('Satoshi', 'satoshi@kestrel.io'), 'SA');
    assert.equal(getUserInitials('', 'trader@kestrel.io'), 'TR');
    assert.equal(getUserInitials(null, null), 'KU');
  });

  it('enforces all 18 supported backend timeframes and parses quick inputs', () => {
    assert.deepEqual(SUPPORTED_TIMEFRAMES, [
      '1m',
      '2m',
      '3m',
      '5m',
      '10m',
      '15m',
      '30m',
      '45m',
      '1h',
      '2h',
      '3h',
      '4h',
      '1D',
      '1W',
      '1M',
      '3M',
      '6M',
      '12M',
    ]);
    assert.equal(isSupportedTimeframe('15m'), true);
    assert.equal(isSupportedTimeframe('2h'), true);
    assert.equal(isSupportedTimeframe('3m'), true);
    assert.equal(isSupportedTimeframe('45m'), true);
    assert.equal(isSupportedTimeframe('3M'), true);
    assert.equal(isSupportedTimeframe('12M'), true);
    assert.equal(isSupportedTimeframe('7m'), false);

    assert.equal(parseQuickTimeframeInput('2'), '2m');
    assert.equal(parseQuickTimeframeInput('3'), '3m');
    assert.equal(parseQuickTimeframeInput('10'), '10m');
    assert.equal(parseQuickTimeframeInput('15'), '15m');
    assert.equal(parseQuickTimeframeInput('45'), '45m');
    assert.equal(parseQuickTimeframeInput('60'), '1h');
    assert.equal(parseQuickTimeframeInput('120'), '2h');
    assert.equal(parseQuickTimeframeInput('2h'), '2h');
    assert.equal(parseQuickTimeframeInput('180'), '3h');
    assert.equal(parseQuickTimeframeInput('3h'), '3h');
    assert.equal(parseQuickTimeframeInput('240'), '4h');
    assert.equal(parseQuickTimeframeInput('1d'), '1D');
    assert.equal(parseQuickTimeframeInput('1M'), '1M');
    assert.equal(parseQuickTimeframeInput('3M'), '3M');
    assert.equal(parseQuickTimeframeInput('6M'), '6M');
    assert.equal(parseQuickTimeframeInput('12M'), '12M');
    assert.equal(parseQuickTimeframeInput('1y'), '12M');
    assert.equal(parseQuickTimeframeInput('1m'), '1m');
    assert.equal(parseQuickTimeframeInput('7m'), null);

    assert.deepEqual(normalizeFavoriteTimeframes(['1D', '2h', '5m', '5m', '7m']), ['5m', '2h', '1D']);
  });
});
