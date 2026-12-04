// Maintenance page for the HA cutover window (Cloudflare Worker, answers at the edge).
// ON: add Worker routes for www, admin, portal and api. OFF: remove those routes. Never route media.
// Bindings (plain text): BYPASS_IPS (comma list, may be empty), BACK_AT, CONTACT, RETRY_AFTER (seconds).
// shortcut: bypass is by visitor IP only, so the allowed IP must be set before the window and changes need a redeploy; upgrade if staff need to test from many places.

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export default {
  async fetch(request, env) {
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const allowed = (env.BYPASS_IPS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (ip && allowed.includes(ip)) return fetch(request);

    const url = new URL(request.url);
    const headers = {
      'Cache-Control': 'no-store',
      'Retry-After': String(env.RETRY_AFTER || 3600),
      'X-Robots-Tag': 'noindex',
    };

    if (url.hostname.startsWith('api.')) {
      return new Response(JSON.stringify({ error: 'maintenance', message: 'Back shortly.' }), {
        status: 503,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const back = env.BACK_AT ? `<p class="meta">Expected back: <strong>${esc(env.BACK_AT)}</strong></p>` : '';
    const contact = env.CONTACT ? `<p class="meta">Urgent? ${esc(env.CONTACT)}</p>` : '';
    const html = `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Enzo Interiors – back shortly</title>
<style>
:root{--bg:#f6f3ee;--fg:#1d2b24;--accent:#2f5d46}
@media (prefers-color-scheme:dark){:root{--bg:#16201b;--fg:#ece8e0;--accent:#8fc2a5}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:17px/1.6 system-ui,sans-serif}
main{max-width:34rem;padding:2rem 1.25rem}
h1{font-size:1.9rem;line-height:1.2;margin:0 0 1rem;color:var(--accent)}
.meta{margin:.75rem 0 0}
</style></head><body><main>
<h1>We’re making a few improvements</h1>
<p>Our website, client portal and admin are briefly offline while we move to a faster, more resilient system. Nothing is lost, and we’ll be back shortly.</p>
${back}${contact}
</main></body></html>`;
    return new Response(request.method === 'HEAD' ? null : html, {
      status: 503,
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
    });
  },
};
