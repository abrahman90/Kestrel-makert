import test from 'node:test';
import assert from 'node:assert/strict';
import { errorTracker, sanitizeErrorText } from '../services/errorTracker.js';
import { marketDataEngine } from '../services/marketData/ohlcEngine.js';
import { alertEngine } from '../services/marketData/alertEngine.js';

test('Phase 4: errorTracker sanitizes secrets and maintains bounded summary', () => {
  errorTracker.resetForTests();
  const sanitized = sanitizeErrorText(
    'Failed connecting to postgresql://user:supersecret@db.neon.tech/kestrel with Bearer eyJhbGciOiJIUzI1NiJ9 and apikey=123456'
  );
  assert.ok(!sanitized.includes('supersecret'));
  assert.ok(!sanitized.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!sanitized.includes('123456'));

  errorTracker.capture(new Error('Simulated DB timeout'), {
    source: 'unit_test',
    statusCode: 503,
    path: '/api/v1/candles',
  });
  const summary = errorTracker.getSummary();
  assert.equal(summary.totalCaptured, 1);
  assert.equal(summary.recentCount, 1);
  assert.ok(summary.lastErrorAt !== null);
  errorTracker.resetForTests();
});

test('Phase 4: /health providers and alerts telemetry shapes are structured and null-safe', () => {
  const realTicks = marketDataEngine.getLastRealTickByProvider();
  assert.equal(typeof realTicks, 'object');
  for (const [provider, entry] of Object.entries(realTicks)) {
    assert.ok(provider.length > 0);
    assert.equal(typeof entry.lastTickAt, 'string');
    assert.equal(typeof entry.ageSeconds, 'number');
    assert.ok(entry.ageSeconds >= 0);
  }

  const alertHealth = alertEngine.getHealthStatus();
  assert.ok('lastAlertCheckAt' in alertHealth);
  assert.ok('lastAlertCheckAgeSeconds' in alertHealth);
  assert.ok('lastRestartCatchUpAt' in alertHealth);
});
