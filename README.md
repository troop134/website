# troop134.org

Source for the Scouts BSA Troop 134 website (Folsom, California). The site is designed and built by Troop 134 Scouts.

In October 2026 the troop voted on five Scout-built designs. The new site brings together the best ideas from all five.

## How to contribute

1. Ask the webmaster (webmaster@troop134.org) to add you to the **Website Scouts** team.
2. Create a branch, make your change, and open a pull request against `main`. Most updates are data, not pages: see `site/HOW-TO-UPDATE.txt` (events in `site/data/events.txt`, everything else in `site/data/site.js`, photo albums come from the album form, nothing to edit).
3. Each pull request gets a preview link. An adult on the **Adult Reviewers** team reviews it before it goes live.

## Rules for content

- No full names, home addresses, phone numbers, emails or birthdates of Scouts on the site or in this repo.
- Photos of Scouts only with the troop's photo permission on file.
- No passwords, API keys or other secrets in this repo. It is public.

## Analytics

Page views are counted with Umami Cloud (cookieless, no personal data), account webmaster@troop134.org. New pages must include the Umami `<script>` tag from any existing page's `<head>`.

## Donations

The donation box is on `site/support.html`. The donor types an amount and pays with PayPal, Venmo or a card.

- `site/js/donate-amount.js`: the smallest and largest amount. The page and the server both use it.
- `site/js/donate.js`: the box on the page.
- `worker/donate.js`: the server part that talks to PayPal.
- Tests: `node --test worker/*.test.js site/js/*.test.js`. Run them after every change to these files.

The PayPal secret is not in this repo. It is in Cloudflare: Worker `troop134`, Settings, Variables and secrets, `PAYPAL_CLIENT_SECRET`. **Production** has the key for real money. **Previews Base** has the key for test money (PayPal sandbox). To change a key, make a new one in the PayPal developer dashboard and type it there. If the key is missing, the page shows an email link instead of the box.

To try the box on your own computer, make a file `.dev.vars` with `PAYPAL_ENV=sandbox`, the sandbox `PAYPAL_CLIENT_ID` and the sandbox `PAYPAL_CLIENT_SECRET`. Without the first line it would use the settings for real money. Git ignores this file.

## Hosting

Static site on Cloudflare Workers static assets, Worker `troop134` (account: webmaster@troop134.org). The Worker also runs a little code for the event pages and the donation box. `wrangler.jsonc` holds the config. DNS for troop134.org is on the same Cloudflare account.

Everything the public sees lives in `site/` (start at `site/index.html`). Cloudflare publishes that folder as-is; there is no build step. Files outside `site/` (this README, `.github/`, `wrangler.jsonc`) are never published.
