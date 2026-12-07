import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatOtpCountdown,
  validateEmailAddressFormat,
  validatePasswordStrength,
} from '../authValidation';

test('validatePasswordStrength enforces 10-64 chars, upper, lower, and digit', () => {
  assert.equal(validatePasswordStrength('StrongPass123'), null);
  assert.ok(validatePasswordStrength('short1A'));
  assert.ok(validatePasswordStrength('alllowercase123'));
  assert.ok(validatePasswordStrength('ALLUPPERCASE123'));
  assert.ok(validatePasswordStrength('NoDigitsHereAtAll'));
  assert.ok(validatePasswordStrength('A1a' + 'x'.repeat(62)));
});

test('validateEmailAddressFormat validates RFC structure and rejects bad emails', () => {
  assert.equal(validateEmailAddressFormat('trader@gmail.com'), null);
  assert.equal(validateEmailAddressFormat('  alex.mercer+fx@kestrel.finance  '), null);
  assert.ok(validateEmailAddressFormat(''));
  assert.ok(validateEmailAddressFormat('not-an-email'));
  assert.ok(validateEmailAddressFormat('user@localhost'));
  assert.ok(validateEmailAddressFormat('user name@gmail.com'));
  assert.ok(validateEmailAddressFormat('user@.gmail.com'));
});

test('formatOtpCountdown formats mm:ss accurately', () => {
  assert.equal(formatOtpCountdown(300), '05:00');
  assert.equal(formatOtpCountdown(65), '01:05');
  assert.equal(formatOtpCountdown(9), '00:09');
  assert.equal(formatOtpCountdown(0), '00:00');
  assert.equal(formatOtpCountdown(-5), '00:00');
});
