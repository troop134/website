// The donation box on support.html. The donor types an amount, then PayPal, Venmo or a card.
// The amount rule is in donate-amount.js. The server part is worker/donate.js.
import { checkAmount } from './donate-amount.js';

/* ---------- The payment steps (no page code here, so node --test can check them) ----------
   readAmount()        the text in the box
   show(state, amount) tells the page what to say
   post(path, body)    asks our server, gives { ok, data }                                    */
export function createPayment({ readAmount, show, post }) {
  let step = 'free';   // free -> open (PayPal's window) -> finishing (taking the money) -> free
  let tries = 0;
  const taken = new Set();   // orders we already asked PayPal to take

  function end(state, amount) {
    step = 'free';
    if (amount) show(state, amount); else show(state);
  }

  async function makeOrder(amount) {
    const { ok, data } = await post('order', { amount });
    if (ok) return { orderId: data.orderId };
    const err = new Error('no order');
    err.state = ['invalid', 'low', 'high'].includes(data.error) ? data.error : 'not-started';
    throw err;
  }

  function fail(err) {
    if (step === 'open') end((err && err.state) || 'not-started');
  }

  return {
    // Do not wait for the order before open(): browsers block a window that opens late.
    async start(open) {
      if (step !== 'free') return;
      const amount = checkAmount(readAmount());
      if (amount.error) { show(amount.error); return; }
      step = 'open';
      show('busy');
      // An older try can fail late, when the donor is already in a new window. It must not end the new one.
      const mine = ++tries;
      const failMine = (err) => { if (mine === tries) fail(err); };
      const order = makeOrder(amount.value);
      order.catch(failMine);
      try { await open(order); } catch { failMine(); }
    },
    // The donor said yes, so this order is always taken, and only one time.
    async approve({ orderId }) {
      if (taken.has(orderId)) return;
      taken.add(orderId);
      step = 'finishing';
      show('finishing');
      let result;
      try { result = await post('capture', { orderId }); } catch { result = { ok: false, data: {} }; }
      const { ok, data } = result;
      if (ok) end(data.status === 'pending' ? 'pending' : 'done', data.amount);
      else end(data.error === 'declined' ? 'declined' : 'unconfirmed');
    },
    cancel() { if (step === 'open') end('cancelled'); },
    fail,
  };
}

/* ---------- The page ---------- */
const BUTTONS = [
  { id: 'pay-paypal', method: 'paypal', session: 'createPayPalOneTimePaymentSession' },
  { id: 'pay-venmo', method: 'venmo', session: 'createVenmoOneTimePaymentSession' },
  { id: 'pay-card', session: 'createPayPalGuestOneTimePaymentSession' },
];

async function post(path, body) {
  const res = await fetch('/api/donate/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { ok: res.ok, data: await res.json() };
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error('PayPal did not load'));
    document.head.append(script);
  });
}

function startPage() {
  const $ = (id) => document.getElementById(id);
  const form = $('donate-form'), box = $('amt'), error = $('amt-err'), status = $('pay-status');
  const pays = $('pays'), thanks = $('thanks'), thanksText = $('thanks-text');
  const hint = $('amt-hint'), hintText = hint.textContent;
  const contact = () => document.querySelector('#donate [data-email]').textContent;

  const AMOUNT_ERRORS = {
    invalid: () => 'Please enter an amount, for example 20.',
    low: () => 'Please enter $5 or more.',
    high: () => 'For a gift above $1,000, please email ' + contact() + '.',
  };
  const MESSAGES = {
    finishing: () => 'Please wait. We are finishing your payment.',
    cancelled: () => 'Payment canceled. You were not charged.',
    declined: () => 'The payment was declined. You were not charged. Please try another way to pay.',
    'not-started': () => 'The payment could not start. You were not charged. Please try again, or email ' + contact() + '.',
    unconfirmed: () => 'We could not confirm the payment. Look for a PayPal receipt in your email before you try again.',
  };
  const THANKS = {
    done: (amount) => 'We received your gift of $' + amount + '. PayPal sends the receipt to your email.',
    pending: (amount) => 'PayPal is still processing your gift of $' + amount + '. PayPal will email you when it is done.',
  };

  function showAmountError(state) {
    error.textContent = state ? AMOUNT_ERRORS[state]() : '';
    if (state) box.setAttribute('aria-invalid', 'true'); else box.removeAttribute('aria-invalid');
  }

  function show(state, amount) {
    showAmountError(AMOUNT_ERRORS[state] ? state : null);
    status.textContent = MESSAGES[state] ? MESSAGES[state]() : '';
    // PayPal already has the amount. The box must not show another one while the payment is open.
    box.readOnly = state === 'busy' || state === 'finishing';
    hint.textContent = state === 'busy' ? 'To change it, close the payment form first.' : hintText;
    if (AMOUNT_ERRORS[state]) box.focus();
    if (THANKS[state]) {
      thanksText.textContent = THANKS[state](amount);
      form.hidden = true;
      thanks.hidden = false;
      $('thanks-title').focus({ preventScroll: true });
      thanks.scrollIntoView({ block: 'center' });   // else the top menu can cover it on a tall phone
    }
  }

  // The amount is checked when the donor leaves the box, never while typing.
  // A message goes away as soon as the amount is right again.
  // On a tap on a button the button itself checks the amount. A message here would move the
  // button away from under the finger, and the tap would be lost.
  let tapping = false;
  pays.addEventListener('pointerdown', () => { tapping = true; });
  box.addEventListener('focus', () => {
    tapping = false;
    setTimeout(() => box.setSelectionRange(0, box.value.length));
  });
  box.addEventListener('change', () => { if (!tapping) showAmountError(checkAmount(box.value).error); });
  box.addEventListener('input', () => { if (!checkAmount(box.value).error) showAmountError(null); });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    showAmountError(checkAmount(box.value).error);
  });
  $('give-again').addEventListener('click', () => {
    thanks.hidden = true;
    form.hidden = false;
    show('ready');
    box.value = '20';
    box.focus();
  });

  if (Date.now() >= Date.parse('2027-01-10T00:00:00-08:00')) $('tree-line').remove();   // the tree pickup is over

  const payment = createPayment({ readAmount: () => box.value, show, post });

  async function addButtons() {
    $('pays-wait').textContent = 'Loading the payment buttons...';
    const res = await fetch('/api/donate/config');
    if (!res.ok) throw new Error('payments are not set up');
    const { clientId, sdkUrl } = await res.json();
    await loadScript(sdkUrl);
    const sdk = await window.paypal.createInstance({
      clientId, components: ['paypal-payments', 'venmo-payments', 'paypal-guest-payments'], pageType: 'checkout',
    });
    const methods = await sdk.findEligibleMethods({ currencyCode: 'USD' });
    let ready = 0;
    for (const { id, method, session } of BUTTONS) {
      try {   // one button that fails does not hide the others
        if (method && !methods.isEligible(method)) continue;
        const paypal = await sdk[session]({
          onApprove: (data) => payment.approve(data),
          onCancel: () => payment.cancel(),
          onError: () => payment.fail(),
          // PayPal's last word when its window closes, in case nothing came before.
          onComplete: ({ paymentSessionState: end } = {}) => {
            if (end === 'canceled') payment.cancel();
            if (end === 'error') payment.fail();
          },
        });
        const button = $(id);
        button.addEventListener('click', () => payment.start((order) => paypal.start({ presentationMode: 'auto' }, order)));
        button.closest('[hidden]').hidden = false;
        ready += 1;
      } catch (err) { console.error('No ' + id, err); }
    }
    if (!ready) throw new Error('no payment button');
    $('pays-wait').remove();
    pays.classList.add('is-ready');
  }

  addButtons().catch((err) => {
    console.error(err);
    form.hidden = true;
    const link = $('donate-email');
    link.textContent = 'Email ' + contact();
    link.href = 'mailto:' + contact() + '?subject=Donation%20to%20Troop%20134';
    link.hidden = false;
  });
}

if (typeof document !== 'undefined') startPage();
