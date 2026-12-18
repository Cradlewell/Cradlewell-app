// Signed sign-up tokens: a forged one is refused (null), never a server error.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_SECRET ||= 'test-secret';
const { signupTicket, readSignupTicket } = await import('../server/accounts.mjs');

test('a real sign-up token is read back', () => {
  assert.equal(readSignupTicket(signupTicket('9876543210')).mobile, '9876543210');
});

test('a forged signature with non-English letters is refused, not a crash', () => {
  const [body, sig] = signupTicket('9876543210').split('.');
  // Same number of characters as the real signature, but more bytes ("é" is 2 bytes).
  assert.equal(readSignupTicket(`${body}.${'é'.repeat(sig.length)}`), null);
  assert.equal(readSignupTicket(`${body}.x`), null);
  assert.equal(readSignupTicket(undefined), null);
});
