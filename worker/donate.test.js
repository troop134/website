// Tests for the donation routes, with a fake PayPal. Run: node --test 'worker/*.test.js'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleDonate } from './donate.js';

const SITE = 'https://troop134.org';
const SECRET = 'S3CRET';
const TOKEN = 'T0KEN';
const seen = [];   // every answer and every log line in this file, for the secret test
for (const name of ['log', 'error', 'warn']) console[name] = (...parts) => { seen.push(parts.map(String).join(' ')); };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'paypal-debug-id': 'dbg1' } });
const captured = (status, value) => json({ status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ status, amount: value && { currency_code: 'USD', value } }] } }] }, 201);

function fakePayPal(answers = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), init });
    const path = new URL(url).pathname;
    if (path === '/v1/oauth2/token') return answers.token ? answers.token() : json({ access_token: TOKEN });
    if (path.endsWith('/capture')) return answers.capture();
    return answers.order ? answers.order() : json({ id: 'ORDER1' }, 201);
  };
  return { calls, fetchFn };
}

const makeEnv = (over = {}) => ({
  PAYPAL_ENV: 'live', PAYPAL_CLIENT_ID: 'CLIENT', PAYPAL_CLIENT_SECRET: SECRET,
  DONATE_LIMITER: { limit: async () => ({ success: true }) }, ...over,
});

async function call(path, { method = 'POST', body, headers = {}, env = makeEnv(), paypal = fakePayPal() } = {}) {
  const init = { method, headers: { origin: SITE, 'content-type': 'application/json', ...headers } };
  for (const k of Object.keys(init.headers)) if (init.headers[k] === null) delete init.headers[k];
  if (method === 'POST') init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await handleDonate(new Request(SITE + '/api/donate/' + path, init), env, paypal.fetchFn);
  const text = await res.text();
  seen.push(text, JSON.stringify([...res.headers]));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  return { status: res.status, data: JSON.parse(text), calls: paypal.calls };
}

test('order: sends the checked amount in USD', async () => {
  const r = await call('order', { body: { amount: '$35' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { orderId: 'ORDER1' });
  const sent = JSON.parse(r.calls.find((c) => c.url.endsWith('/v2/checkout/orders')).init.body);
  assert.equal(sent.intent, 'CAPTURE');
  assert.deepEqual(sent.purchase_units[0].amount, { currency_code: 'USD', value: '35.00' });
});

test('order: a changed amount never reaches PayPal', async () => {
  for (const [amount, error] of [['4.99', 'low'], ['1000.01', 'high'], [35, 'invalid'], [undefined, 'invalid']]) {
    const r = await call('order', { body: { amount } });
    assert.deepEqual([r.status, r.data.error, r.calls.length], [400, error, 0]);
  }
  for (const body of ['not json', 'null', JSON.stringify({ amount: '20', more: 'x'.repeat(1000) })]) {
    const r = await call('order', { body });
    assert.deepEqual([r.status, r.data.error, r.calls.length], [400, 'invalid', 0]);
  }
});

test('order: only our own page may call', async () => {
  for (const [path, body] of [['order', { amount: '20' }], ['capture', { orderId: 'ORDER1' }]]) {
    for (const [headers, status] of [[{ origin: 'https://bad.example' }, 403], [{ origin: null }, 403], [{ 'content-type': 'text/plain' }, 400]]) {
      const r = await call(path, { body, headers });
      assert.deepEqual([r.status, r.calls.length], [status, 0]);
    }
  }
});

test('order: too many tries', async () => {
  const keys = [];
  const env = makeEnv({ DONATE_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } });
  const r = await call('order', { body: { amount: '20' }, env, headers: { 'cf-connecting-ip': '1.2.3.4' } });
  assert.deepEqual([r.status, r.data.error, r.calls.length], [429, 'busy', 0]);
  assert.deepEqual(keys, ['1.2.3.4']);
  const paid = await call('capture', { body: { orderId: 'ORDER1' }, env, paypal: fakePayPal({ capture: () => captured('COMPLETED', '20.00') }) });
  assert.equal(paid.status, 200, 'a donor who approved can always finish');
});

test('order: PayPal is down', async () => {
  for (const answers of [{ order: () => json({}, 500) }, { order: () => json({}) }, { token: () => json({ note: SECRET }, 401) }, { order: () => { throw new Error('down ' + SECRET); } }]) {
    const r = await call('order', { body: { amount: '20' }, paypal: fakePayPal(answers) });
    assert.deepEqual([r.status, r.data], [502, { error: 'paypal' }]);
  }
});

test('capture: says what PayPal says', async () => {
  for (const [status, answer] of [['COMPLETED', 'completed'], ['PENDING', 'pending']]) {
    const r = await call('capture', { body: { orderId: 'ORDER1' }, paypal: fakePayPal({ capture: () => captured(status, '35.00') }) });
    assert.deepEqual([r.status, r.data], [200, { status: answer, amount: '35.00' }]);
    assert.ok(r.calls.at(-1).url.endsWith('/v2/checkout/orders/ORDER1/capture'));
    const { headers } = r.calls.at(-1).init;
    assert.equal(headers['paypal-request-id'], 'capture-ORDER1', 'the same order can never be paid twice');
    assert.equal(headers.prefer, 'return=representation', 'without this PayPal may leave out the amount');
  }
});

test('capture: declined', async () => {
  const refused = ['INSTRUMENT_DECLINED', 'TRANSACTION_REFUSED', 'PAYER_CANNOT_PAY', 'PAYMENT_DENIED', 'COMPLIANCE_VIOLATION']
    .map((issue) => () => json({ details: [{ issue }] }, 422));
  for (const capture of [...refused, () => captured('DECLINED', '35.00')]) {
    const r = await call('capture', { body: { orderId: 'ORDER1' }, paypal: fakePayPal({ capture }) });
    assert.deepEqual([r.status, r.data], [402, { error: 'declined' }]);
  }
});

test('capture: not sure', async () => {
  for (const capture of [() => json({ access_token: TOKEN }, 500), () => { throw new Error('lost ' + SECRET); }, () => captured('COMPLETED'), () => json({}, 201), () => new Response('<html>', { status: 200 })]) {
    const r = await call('capture', { body: { orderId: 'ORDER1' }, paypal: fakePayPal({ capture }) });
    assert.deepEqual([r.status, r.data], [502, { error: 'unconfirmed' }]);
  }
});

test('capture: a strange order id', async () => {
  for (const orderId of ['../x', '', 'A'.repeat(40), 7, undefined]) {
    const r = await call('capture', { body: { orderId } });
    assert.deepEqual([r.status, r.data.error, r.calls.length], [400, 'invalid', 0]);
  }
});

test('no key, no payment', async () => {
  for (const over of [{ PAYPAL_ENV: undefined }, { PAYPAL_ENV: 'test' }, { PAYPAL_CLIENT_ID: '' }, { PAYPAL_CLIENT_SECRET: undefined }, { DONATE_LIMITER: undefined }]) {
    for (const [path, options] of [['config', { method: 'GET' }], ['order', { body: { amount: '20' } }], ['capture', { body: { orderId: 'ORDER1' } }]]) {
      const r = await call(path, { ...options, env: makeEnv(over) });
      assert.deepEqual([r.status, r.data, r.calls.length], [503, { error: 'not-ready' }, 0]);
    }
  }
});

test('sandbox and live never mix', async () => {
  for (const [name, api, sdkUrl] of [
    ['live', 'https://api-m.paypal.com/', 'https://www.paypal.com/web-sdk/v6/core'],
    ['sandbox', 'https://api-m.sandbox.paypal.com/', 'https://www.sandbox.paypal.com/web-sdk/v6/core'],
  ]) {
    const env = makeEnv({ PAYPAL_ENV: name });
    assert.deepEqual((await call('config', { method: 'GET', env })).data, { clientId: 'CLIENT', sdkUrl });
    const order = await call('order', { body: { amount: '20' }, env });
    const capture = await call('capture', { body: { orderId: 'ORDER1' }, env, paypal: fakePayPal({ capture: () => captured('COMPLETED', '20.00') }) });
    const calls = [...order.calls, ...capture.calls];
    assert.equal(calls.length, 4);
    for (const c of calls) assert.ok(c.url.startsWith(api), c.url);
  }
});

test('other addresses are not found', async () => {
  for (const [path, options] of [['', { method: 'GET' }], ['order', { method: 'GET' }], ['config', { body: {} }], ['orders', { body: {} }]]) {
    assert.equal((await call(path, options)).status, 404);
  }
});

// Keep this test last: it reads everything that the tests above collected.
test('the secret never leaves', () => {
  assert.ok(seen.length > 60 && seen.some((line) => line.includes('dbg1')), 'answers and logs were collected');
  for (const line of seen) assert.ok(!line.includes(SECRET) && !line.includes(TOKEN), line);
});
