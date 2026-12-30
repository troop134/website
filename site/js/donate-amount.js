// The rule for a donation amount. The page (donate.js) and the Worker (worker/donate.js)
// both use this file, so they always agree. To change a limit, change it here and in the
// words on support.html and in donate.js.
export const MIN_CENTS = 500;      // $5
export const MAX_CENTS = 100000;   // $1,000

// "35", "$35", "35.50" and "1,000" are fine. "20,50" is refused, never read as $2,050.
const AMOUNT = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

// Gives { value: "35.00" }, or { error: "invalid" | "low" | "high" }.
export function checkAmount(text) {
  const m = typeof text === 'string' && text.trim().match(AMOUNT);
  if (!m) return { error: 'invalid' };
  const dollars = Number(m[1].replace(/,/g, ''));
  const cents = (m[2] || '').padEnd(2, '0');
  const total = dollars * 100 + Number(cents);   // whole cents, so no rounding
  if (total < MIN_CENTS) return { error: 'low' };
  if (total > MAX_CENTS) return { error: 'high' };
  return { value: dollars + '.' + cents };
}
