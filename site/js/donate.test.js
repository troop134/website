// Tests for the payment steps of the donation box, with a fake PayPal window.
// Run: node --test 'site/js/*.test.js'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPayment } from './donate.js';

// answers.order and answers.capture are functions that give { ok, data } or throw.
function setup(answers = {}) {
  const log = { shown: [], posts: [], opened: 0 };
  const box = { amount: '20' };
  const payment = createPayment({
    readAmount: () => box.amount,
    show: (...args) => log.shown.push(args),
    post: async (path, body) => {
      log.posts.push([path, body]);
      if (answers[path]) return answers[path]();
      return { ok: true, data: path === 'order' ? { orderId: 'ORDER1' } : { status: 'completed', amount: '20.00' } };
    },
  });
  // Like PayPal: the window opens at once and waits for the order.
  const open = (orderPromise) => { log.opened += 1; return orderPromise; };
  const captures = () => log.posts.filter(([path]) => path === 'capture').length;
  return { payment, open, box, log, captures, last: () => log.shown.at(-1) };
}
const no = (error) => () => ({ ok: false, data: { error } });
const lost = () => { throw new TypeError('network'); };

test('a wrong amount opens nothing', async () => {
  const t = setup();
  t.box.amount = '2';
  await t.payment.start(t.open);
  assert.deepEqual(t.log, { shown: [['low']], posts: [], opened: 0 });
});

test('the amount at the moment of the tap is sent', async () => {
  const t = setup();
  t.box.amount = '35';
  await t.payment.start(t.open);
  assert.deepEqual(t.log.posts, [['order', { amount: '35.00' }]]);
});

test('PayPal opens in the same tap', () => {
  const t = setup({ order: () => new Promise(() => {}) });
  t.payment.start(t.open);
  assert.equal(t.log.opened, 1);
});

test('one payment at a time', async () => {
  const t = setup();
  t.payment.start(t.open);
  await t.payment.start(t.open);
  assert.deepEqual([t.log.opened, t.log.posts.length], [1, 1]);
  t.payment.cancel();
  assert.deepEqual(t.last(), ['cancelled']);
  await t.payment.start(t.open);
  assert.deepEqual([t.log.opened, t.log.posts.length], [2, 2]);
});

test("done and pending show PayPal's amount", async () => {
  for (const [status, state] of [['completed', 'done'], ['pending', 'pending']]) {
    const t = setup({ capture: () => ({ ok: true, data: { status, amount: '35.00' } }) });
    await t.payment.start(t.open);
    await t.payment.approve({ orderId: 'ORDER1' });
    assert.deepEqual(t.log.posts.at(-1), ['capture', { orderId: 'ORDER1' }]);
    assert.deepEqual(t.last(), [state, '35.00']);
  }
});

test('declined can try again', async () => {
  const t = setup({ capture: no('declined') });
  await t.payment.start(t.open);
  await t.payment.approve({ orderId: 'ORDER1' });
  assert.deepEqual(t.last(), ['declined']);
  await t.payment.start(t.open);
  assert.equal(t.log.opened, 2);
});

test('not sure never pays twice', async () => {
  for (const capture of [lost, no('unconfirmed'), no('not-ready')]) {
    const t = setup({ capture });
    await t.payment.start(t.open);
    await Promise.all([t.payment.approve({ orderId: 'ORDER1' }), t.payment.approve({ orderId: 'ORDER1' })]);
    t.payment.fail();     // PayPal may also report an error or a close after the approval
    t.payment.cancel();
    assert.deepEqual(t.last(), ['unconfirmed']);
    assert.equal(t.captures(), 1);
  }
});

test('nothing is said about "not charged" while the money is being taken', async () => {
  let finish;
  const t = setup({ capture: () => new Promise((resolve) => { finish = resolve; }) });
  await t.payment.start(t.open);
  const paid = t.payment.approve({ orderId: 'ORDER1' });
  t.payment.cancel();
  t.payment.fail();
  await t.payment.start(t.open);
  assert.deepEqual(t.last(), ['finishing']);
  assert.equal(t.log.opened, 1);
  finish({ ok: true, data: { status: 'completed', amount: '20.00' } });
  await paid;
  assert.deepEqual(t.last(), ['done', '20.00']);
});

test('the order could not be made', async () => {
  for (const order of [no('busy'), no('paypal'), lost]) {
    const t = setup({ order });
    await t.payment.start(t.open);
    assert.deepEqual(t.log.shown, [['busy'], ['not-started']]);
  }
  const t = setup();
  await t.payment.start(t.open);
  t.payment.fail();
  assert.deepEqual(t.last(), ['not-started']);
});

test('the server refuses an amount: the box says why', async () => {
  const t = setup({ order: no('high') });
  await t.payment.start(t.open);
  assert.deepEqual(t.last(), ['high']);
});

test('an old try that fails late does not end the new one', async () => {
  const orders = [];
  const t = setup({ order: () => new Promise((resolve) => { orders.push(resolve); }) });
  const first = t.payment.start(t.open);
  t.payment.cancel();
  const second = t.payment.start(t.open);
  orders[1]({ ok: true, data: { orderId: 'ORDER2' } });
  await second;
  orders[0](no('paypal')());   // the first order fails only now
  await first;
  assert.deepEqual(t.last(), ['busy']);
  await t.payment.start(t.open);
  assert.equal(t.log.opened, 2, 'the second window still counts as open');
  await t.payment.approve({ orderId: 'ORDER2' });
  assert.deepEqual([t.captures(), t.last()], [1, ['done', '20.00']]);
});

test('a payment the donor approved is always taken, one time', async () => {
  const t = setup();
  await t.payment.start(t.open);
  t.payment.fail();   // a false alarm from PayPal before the approval
  await t.payment.approve({ orderId: 'ORDER1' });
  await t.payment.approve({ orderId: 'ORDER1' });
  assert.deepEqual([t.captures(), t.last()], [1, ['done', '20.00']]);
});
