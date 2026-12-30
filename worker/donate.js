// Donation routes for troop134.org, called by site/js/donate.js (approved by Chandra 2026-12-29).
//   GET  /api/donate/config    the public PayPal settings for the page
//   POST /api/donate/order     { amount: "35" }     makes a PayPal order
//   POST /api/donate/capture   { orderId: "..." }   takes the money after the donor approves
// The PayPal secret is a Cloudflare secret (PAYPAL_CLIENT_SECRET). It is never in this repo.
// Nothing about the donor is stored or logged here.
import { checkAmount } from '../site/js/donate-amount.js';

const PAYPAL = {
  live: { api: 'https://api-m.paypal.com', sdk: 'https://www.paypal.com/web-sdk/v6/core' },
  sandbox: { api: 'https://api-m.sandbox.paypal.com', sdk: 'https://www.sandbox.paypal.com/web-sdk/v6/core' },
};
const ORDER_ID = /^[A-Z0-9]{1,36}$/;
// PayPal's words for "no money was taken".
const DECLINED = new Set(['INSTRUMENT_DECLINED', 'TRANSACTION_REFUSED', 'PAYER_CANNOT_PAY', 'PAYMENT_DENIED', 'COMPLIANCE_VIOLATION']);
const MAX_BODY = 1000;       // characters
const WAIT_MS = 25000;       // stop waiting for PayPal after this time

const answer = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

// Asks PayPal. Gives { ok, data }. Only the status and PayPal's own debug number are logged.
async function askPayPal(fetchFn, url, init) {
  const path = new URL(url).pathname;
  try {
    const res = await fetchFn(url, { ...init, method: 'POST', signal: AbortSignal.timeout(WAIT_MS) });
    const data = await res.json().catch(() => null);
    if (!res.ok) console.error('PayPal said no', path, res.status, res.headers.get('paypal-debug-id'));
    return { ok: res.ok && Boolean(data), data: data || {} };
  } catch (err) {
    console.error('PayPal did not answer', path, err.name);
    return { ok: false, data: {} };
  }
}

async function askWithToken(fetchFn, env, path, headers, body) {
  const { api } = PAYPAL[env.PAYPAL_ENV];
  const login = await askPayPal(fetchFn, api + '/v1/oauth2/token', {
    headers: {
      authorization: 'Basic ' + btoa(env.PAYPAL_CLIENT_ID + ':' + env.PAYPAL_CLIENT_SECRET),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!login.ok) return login;
  return askPayPal(fetchFn, api + path, {
    headers: { authorization: 'Bearer ' + login.data.access_token, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function createOrder(body, request, env, fetchFn) {
  const amount = checkAmount(body.amount);
  if (amount.error) return answer({ error: amount.error }, 400);
  // Open donation forms are used to test stolen cards, so one address gets a few tries a minute.
  const { success } = await env.DONATE_LIMITER.limit({ key: request.headers.get('cf-connecting-ip') || 'unknown' });
  if (!success) return answer({ error: 'busy' }, 429);

  const order = await askWithToken(fetchFn, env, '/v2/checkout/orders', { 'paypal-request-id': crypto.randomUUID() }, {
    intent: 'CAPTURE',
    purchase_units: [{
      description: 'Donation to Troop 134',
      amount: { currency_code: 'USD', value: amount.value },
    }],
    application_context: { brand_name: 'Troop 134', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW' },
  });
  if (!order.ok || !order.data.id) return answer({ error: 'paypal' }, 502);
  return answer({ orderId: order.data.id });
}

async function captureOrder(body, env, fetchFn) {
  const id = body.orderId;
  if (typeof id !== 'string' || !ORDER_ID.test(id)) return answer({ error: 'invalid' }, 400);

  // The same request id for the same order: PayPal never takes the money twice.
  const paid = await askWithToken(fetchFn, env, '/v2/checkout/orders/' + id + '/capture',
    { 'paypal-request-id': 'capture-' + id, prefer: 'return=representation' }, {});
  const capture = paid.data.purchase_units?.[0]?.payments?.captures?.[0];
  if (DECLINED.has(paid.data.details?.[0]?.issue) || capture?.status === 'DECLINED') return answer({ error: 'declined' }, 402);
  const status = { COMPLETED: 'completed', PENDING: 'pending' }[capture?.status];
  const amount = capture?.amount?.value;
  if (!paid.ok || !status || !amount) return answer({ error: 'unconfirmed' }, 502);
  return answer({ status, amount });
}

// Gives the body as an object, or null when it is too long or not JSON.
async function readBody(request) {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

export async function handleDonate(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  const route = request.method + ' ' + url.pathname.slice('/api/donate/'.length);
  if (!['GET config', 'POST order', 'POST capture'].includes(route)) return answer({ error: 'not-found' }, 404);

  const paypal = PAYPAL[env.PAYPAL_ENV];
  if (!paypal || !env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET || !env.DONATE_LIMITER) {
    return answer({ error: 'not-ready' }, 503);
  }
  if (route === 'GET config') return answer({ clientId: env.PAYPAL_CLIENT_ID, sdkUrl: paypal.sdk });

  if (request.headers.get('origin') !== url.origin) return answer({ error: 'origin' }, 403);
  const body = await readBody(request);
  if (!body) return answer({ error: 'invalid' }, 400);
  return route === 'POST order' ? createOrder(body, request, env, fetchFn) : captureOrder(body, env, fetchFn);
}
