// Worker for troop134.org. It runs only for /photos/*, /api/donate/* and the template paths /event, /event.html
// (see run_worker_first in wrangler.jsonc).
// /photos/<slug> pages are filled from events/<slug>/event.json in the R2 bucket, so link
// previews in WhatsApp and iMessage show the title and the cover photo.
// /api/donate/* is the donation box: see donate.js.
// Every other address is served from the static files in site/.
import { renderEvent, MEDIA_BASE } from './render.js';
import { handleDonate } from './donate.js';

const SLUG = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*$/;
const EVENT_PATH = /^\/photos\/([^/]+)\/?$/;
const TEMPLATE_PATHS = new Set(['/event', '/event.html', '/event/']);

async function notFound(request, env) {
  // "/404" serves site/404.html (html_handling drops the .html).
  const page = await env.ASSETS.fetch(new URL('/404', request.url).href);
  return new Response(page.body, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function readEvent(env, slug) {
  const obj = await env.ALBUMS.get('events/' + slug + '/event.json');
  if (!obj) return null;
  try {
    const event = JSON.parse(await obj.text());
    return event && typeof event === 'object' ? event : null;
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/donate/')) return handleDonate(request, env);
    // The raw template is never shown on its own (it would preview as "{{TITLE}}").
    if (TEMPLATE_PATHS.has(url.pathname)) return notFound(request, env);
    const m = url.pathname.match(EVENT_PATH);
    if (!m || (request.method !== 'GET' && request.method !== 'HEAD')) return env.ASSETS.fetch(request);

    const slug = m[1];
    if (!SLUG.test(slug)) return notFound(request, env);
    const event = await readEvent(env, slug);
    if (!event) return notFound(request, env);

    const page = await env.ASSETS.fetch(new URL('/event', request.url).href);
    if (!page.ok) return notFound(request, env);
    const template = await page.text();
    const html = renderEvent(template, { ...event, slug }, MEDIA_BASE);
    return new Response(request.method === 'HEAD' ? null : html, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'max-age=300' },
    });
  },
};
