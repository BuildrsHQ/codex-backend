'use strict';

// Valid 32-byte hex key for this isolated test file.
process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const { encryptSecret, decryptSecret } = require('../utils/secretCrypto');
const Subscription = require('../models/Subscription');
const Entitlement = require('../server/models/EntitlementModel');

test('secret round-trips and is idempotent', () => {
  const enc = encryptSecret('AUTH_test');
  expect(enc.startsWith('v1:')).toBe(true);
  expect(decryptSecret(enc)).toBe('AUTH_test');
  expect(encryptSecret(enc)).toBe(enc);
});

test('Subscription.paymentId is encrypted via its schema setter and decrypted on read', () => {
  const path = Subscription.schema.path('paymentId');
  const enc = path.applySetters('AUTH_test');
  expect(enc.startsWith('v1:')).toBe(true);
  expect(path.applyGetters(enc, {})).toBe('AUTH_test');
});

test('Entitlement payment tokens are encrypted via their schema setters', () => {
  for (const field of ['providerAuthorizationCode', 'providerEmailToken']) {
    const path = Entitlement.schema.path(field);
    const enc = path.applySetters('tok_value');
    expect(enc.startsWith('v1:')).toBe(true);
    expect(path.applyGetters(enc, {})).toBe('tok_value');
  }
});
