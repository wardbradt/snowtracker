import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCronSecret } from '../server/services/cronAuth.ts';

test('the refresh endpoint needs the configured secret', () => {
  assert.equal(checkCronSecret('right', 'right'), 'ok');
  assert.equal(checkCronSecret('wrong', 'right'), 'denied');
  assert.equal(checkCronSecret(undefined, 'right'), 'denied');
  assert.equal(checkCronSecret('', 'right'), 'denied');
});

test('the refresh endpoint stays closed when no secret is configured', () => {
  assert.equal(checkCronSecret('anything', ''), 'not-configured');
  assert.equal(checkCronSecret('', ''), 'not-configured');
});
