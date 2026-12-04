// Self-check for infra/ha/maintenance/worker.mjs. Run: node infra/ha/tests/maintenance-test.mjs
import assert from 'node:assert/strict';
import worker from '../maintenance/worker.mjs';

const passed = [];
globalThis.fetch = async (req) => new Response('ORIGIN ' + new URL(req.url).hostname, { status: 200 });
const env = { BYPASS_IPS: '203.0.113.7', BACK_AT: '07:00 <b>', CONTACT: 'call 0116 000 0000', RETRY_AFTER: '1800' };
const call = (url, ip, init = {}) =>
  worker.fetch(new Request(url, { ...init, headers: { 'CF-Connecting-IP': ip, ...(init.headers || {}) } }), env);
const check = (name, fn) => fn().then(() => passed.push(name));

await check('visitor sees 503 page with Retry-After and no-store', async () => {
  const r = await call('https://www.enzointeriors.co.uk/', '198.51.100.9');
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('Retry-After'), '1800');
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  const t = await r.text();
  assert.match(t, /improvements/);
  assert.match(t, /07:00 &lt;b&gt;/); // wording is escaped
  assert.match(t, /call 0116/);
});
await check('api host gets JSON 503', async () => {
  const r = await call('https://api.enzointeriors.co.uk/health', '198.51.100.9');
  assert.equal(r.status, 503);
  assert.match(r.headers.get('Content-Type'), /json/);
  assert.equal((await r.json()).error, 'maintenance');
});
await check('allowed IP passes through to the site', async () => {
  const r = await call('https://admin.enzointeriors.co.uk/', '203.0.113.7');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ORIGIN admin.enzointeriors.co.uk');
});
await check('missing IP header and empty allow-list never bypass', async () => {
  const r1 = await worker.fetch(new Request('https://www.enzointeriors.co.uk/'), env);
  assert.equal(r1.status, 503);
  const r2 = await worker.fetch(new Request('https://www.enzointeriors.co.uk/', { headers: { 'CF-Connecting-IP': '' } }), { BYPASS_IPS: '' });
  assert.equal(r2.status, 503);
});
await check('HEAD request gets 503 without a body', async () => {
  const r = await call('https://www.enzointeriors.co.uk/', '198.51.100.9', { method: 'HEAD' });
  assert.equal(r.status, 503);
  assert.equal(await r.text(), '');
});

console.log(passed.map((p) => 'ok   ' + p).join('\n') + '\nMAINTENANCE TEST OK ' + passed.length + '/5');
