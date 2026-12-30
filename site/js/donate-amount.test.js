// Tests for the donation amount rule. Run: node --test 'site/js/*.test.js'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAmount } from './donate-amount.js';

test('amounts we accept', () => {
  for (const [typed, value] of [['20', '20.00'], [' 20.5 ', '20.50'], ['20.50', '20.50'], ['$20', '20.00'],
    ['$ 35', '35.00'], ['1,000', '1000.00'], ['5', '5.00'], ['1000.00', '1000.00']]) {
    assert.deepEqual(checkAmount(typed), { value }, typed);
  }
});

test('amounts we refuse', () => {
  for (const [typed, error] of [['', 'invalid'], ['abc', 'invalid'], ['20,50', 'invalid'], ['1e3', 'invalid'],
    ['-20', 'invalid'], ['20.005', 'invalid'], ['2 0', 'invalid'], ['0', 'low'], ['4.99', 'low'],
    ['1000.01', 'high'], ['9'.repeat(40), 'high']]) {
    assert.deepEqual(checkAmount(typed), { error }, typed);
  }
  for (const other of [undefined, null, 20, {}, ['20']]) assert.deepEqual(checkAmount(other), { error: 'invalid' });
});
