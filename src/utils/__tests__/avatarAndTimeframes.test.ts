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

  it('enforces the exact 9 supported backend timeframes and parses quick inputs', () => {
    assert.deepEqual(SUPPORTED_TIMEFRAMES, ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M']);
    assert.equal(isSupportedTimeframe('15m'), true);
    assert.equal(isSupportedTimeframe('2h'), false);
    assert.equal(isSupportedTimeframe('3m'), false);

    assert.equal(parseQuickTimeframeInput('15'), '15m');
    assert.equal(parseQuickTimeframeInput('60'), '1h');
    assert.equal(parseQuickTimeframeInput('240'), '4h');
    assert.equal(parseQuickTimeframeInput('1d'), '1D');
    assert.equal(parseQuickTimeframeInput('1M'), '1M');
    assert.equal(parseQuickTimeframeInput('1m'), '1m');
    assert.equal(parseQuickTimeframeInput('2h'), null);
    assert.equal(parseQuickTimeframeInput('45'), null);

    assert.deepEqual(normalizeFavoriteTimeframes(['1D', '2h', '5m', '5m']), ['5m', '1D']);
  });
});
