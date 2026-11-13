// Captures the screens the launch film (src/film) is made from: the public
// site, a booking made through it, and the client portal, on a phone and on
// a desktop. Everything comes from a LOCAL stack with mock data, never
// production:
//
//   docker compose up -d --build --wait                      (repo root)
//   MOCK_PASSWORD=<pw> docker compose run --rm -e MOCK_PASSWORD seed npm run mock:seed
//   MOCK_PASSWORD=<pw> npm run capture-film                   (here)
//
// The local site needs the about/services/portfolio/booking pages switched on
// (Settings › Pages). Each device's pass makes one real booking (as the mock
// client), which holds a slot in the local database until it is deleted.
// `npm run capture-film -- site|portal` captures just one half.
//
// Writes public/film/cap/<device>/<name>.jpg and src/film/captures.json
// (each file's CSS size, which the compositions lay the images out by).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "film", "cap");
const SITE = (process.env.SITE_URL ?? "http://localhost:3100").replace(/\/$/, "");
const PORTAL = (process.env.PORTAL_URL ?? "http://localhost:5175").replace(/\/$/, "");
const API = (process.env.API_URL ?? "http://localhost:4001").replace(/\/$/, "");
const CLIENT = process.env.FILM_CLIENT ?? "sarah@enzo-mock.test";
const PASSWORD = process.env.MOCK_PASSWORD;
// Playwright's own Chromium if it is installed, else the machine's Edge.
const CHANNEL = process.env.PW_CHANNEL ?? "msedge";

if (!PASSWORD) {
  console.error("Set MOCK_PASSWORD to the password mock:seed was run with.");
  process.exit(1);
}
for (const url of [SITE, PORTAL, API]) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)) {
    console.error(`Refusing ${url}: the film is captured from a local stack only.`);
    process.exit(1);
  }
}

const DEVICES = {
  m: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  d: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
};

const CONSENT = JSON.stringify({ functional: false, analytics: false, marketing: false, decidedAt: new Date(0).toISOString(), version: 2 }); // apps/web/src/lib/consent.ts
const HIDE_DEV = "nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; } * { caret-color: transparent !important; }";

const sizes = {};
const taps = {};

async function shot(page, device, name, { full = 0, clipY = 0, height: viewH } = {}) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.evaluate(() => [...document.images].filter((i) => i.complete && !i.naturalWidth).forEach((i) => (i.style.visibility = "hidden")));
  const { width } = DEVICES[device].viewport;
  const height = viewH ?? DEVICES[device].viewport.height;
  const docH = await page.evaluate(() => document.documentElement.scrollHeight);
  const h = full ? Math.min(full, docH) : height;
  const file = path.join(OUT, device, `${name}.jpg`);
  await page.screenshot({
    path: file,
    type: "jpeg",
    quality: 90,
    fullPage: h > height,
    clip: { x: 0, y: clipY, width, height: h },
  });
  sizes[`${device}/${name}`] = { w: width, h };
  console.log(`  ${device}/${name}.jpg  ${width}×${h}`);
}

async function settle(page, url) {
  await page.goto(url, { waitUntil: "networkidle", timeout: 120_000 });
  await page.addStyleTag({ content: HIDE_DEV });
  await page.waitForTimeout(1200);
}

/* ------------------------------------------------------------------ site */

async function site(browser, device) {
  const ctx = await browser.newContext({ ...DEVICES[device], reducedMotion: "reduce", colorScheme: "light" });
  await ctx.addInitScript((c) => localStorage.setItem("enzo.consent", c), CONSENT);
  const page = await ctx.newPage();
  const tall = device === "m" ? 3200 : 2600;
  for (const [name, route] of [["home", "/"], ["services", "/services"], ["portfolio", "/portfolio"], ["about", "/about"]]) {
    await settle(page, SITE + route);
    await shot(page, device, name, { full: tall });
  }

  // The booking, step by step, as a visitor would make it. Each tap's centre
  // is recorded on the screen it is made on, for the film's touches.
  const tap = async (name, loc) => {
    const b = await loc.boundingBox();
    if (b) taps[`${device}/${name}`] = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    await loc.click();
  };
  const next = (name) => tap(name, page.locator("div:has(> button.invisible, > button) > button").last());
  await settle(page, SITE + "/booking");
  await shot(page, device, "book-1");
  await tap("book-1", page.locator("button[aria-pressed]").first());
  await page.waitForTimeout(400);
  await shot(page, device, "book-1b");
  await next("book-1b");
  await page.waitForSelector("button[aria-pressed]:not([disabled])", { timeout: 30_000 });
  await page.waitForTimeout(800);
  await shot(page, device, "book-2");
  // A day a week or so out reads better than tomorrow.
  const days = page.locator(".grid-cols-7 button:not([disabled])");
  await tap("book-2", days.nth(Math.min(4, (await days.count()) - 1)));
  await page.waitForTimeout(800);
  const times = page.locator("button[aria-pressed]:not(.rounded-full.h-10)");
  const time = times.nth(Math.min(2, (await times.count()) - 1));
  await time.click();
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  const tb = await time.boundingBox();
  if (tb) taps[`${device}/book-2-time`] = { x: Math.round(tb.x + tb.width / 2), y: Math.round(tb.y + tb.height / 2) };
  await shot(page, device, "book-2b");
  await next("book-2b");
  await page.waitForTimeout(600);
  await shot(page, device, "book-3");
  const fill = async (sel, value) => {
    const el = page.locator(sel).first();
    if (await el.count()) await el.fill(value);
  };
  await fill('[autocomplete="name"]', "Sarah Jones");
  await fill('[autocomplete="email"]', CLIENT);
  await fill('[autocomplete="tel"]', "07700 900101");
  await fill('[autocomplete="address-line1"]', "12 Victoria Park Road");
  await fill('[autocomplete="postal-code"]', "LE2 1XA");
  await fill("textarea", "Shaker kitchen in sage green, with a larder.");
  await page.locator("input, textarea").first().blur();
  await page.waitForTimeout(300);
  await shot(page, device, "book-3b");
  await next("book-3b");
  await page.waitForTimeout(600);
  await shot(page, device, "book-4");
  await next("book-4");
  await page.waitForTimeout(2500);
  await shot(page, device, "book-5");
  await ctx.close();
}

/* ---------------------------------------------------------------- portal */

async function token() {
  const login = await fetch(`${API}/auth/portal/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: PORTAL },
    body: JSON.stringify({ email: CLIENT, password: PASSWORD }),
  });
  if (!login.ok) throw new Error(`portal sign-in failed: ${login.status}`);
  const { access_token: jwt, user } = await login.json();
  if (!user.termsAccepted) {
    // The film shows a client who has already accepted the portal terms.
    const terms = await readFile(path.join(ROOT, "..", "apps", "api", "src", "modules", "auth", "terms.ts"), "utf8");
    const version = /PORTAL_TERMS_VERSION = '([^']+)'/.exec(terms)?.[1];
    const res = await fetch(`${API}/account/terms/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${jwt}`, origin: PORTAL },
      body: JSON.stringify({ version }),
    });
    if (!res.ok) throw new Error(`terms accept failed: ${res.status}`);
  }
  return jwt;
}

async function portal(browser, device, jwt) {
  const ctx = await browser.newContext({ ...DEVICES[device], reducedMotion: "reduce", colorScheme: "light" });
  await ctx.addInitScript((t) => {
    localStorage.setItem("enzo-portal-token", t);
    localStorage.setItem("enzo.pushOptOut", "1");
    localStorage.setItem("enzo.pushPrompt", String(Date.now()));
    localStorage.setItem("enzo.installPrompt", String(Date.now()));
  }, jwt);
  const page = await ctx.newPage();
  // The portal scrolls inside its window, not the document, so a page taller
  // than the screen is captured through a taller (phone-width) viewport.
  const pages = [
    ["p-dashboard", "/dashboard", 1640],
    ["p-kitchen", "/projects/mock_prj_kitchen"],
    ["p-wardrobe", "/projects/mock_prj_wardrobe"],
    ["p-invoices", "/invoices"],
    ["p-invoice", "/invoices/mock_inv_sarah_stage"],
    ["p-documents", "/documents"],
  ];
  for (const [name, route, tall] of pages) {
    const base = DEVICES[device].viewport;
    const height = device === "m" && tall ? tall : base.height;
    await page.setViewportSize({ width: base.width, height });
    await settle(page, PORTAL + route);
    await shot(page, device, name, { height });
  }
  await ctx.close();
}

async function main() {
  await mkdir(path.join(OUT, "m"), { recursive: true });
  await mkdir(path.join(OUT, "d"), { recursive: true });
  const browser = await chromium.launch({ channel: CHANNEL === "chromium" ? undefined : CHANNEL });
  const only = process.argv[2];
  const devices = (process.env.FILM_DEVICES ?? "m,d").split(",");
  if (!only || only === "site") for (const d of devices) await site(browser, d);
  if (!only || only === "portal") {
    const jwt = await token();
    for (const d of devices) await portal(browser, d, jwt);
  }
  await browser.close();

  const manifest = path.join(ROOT, "src", "film", "captures.json");
  let old = {};
  try {
    old = JSON.parse(await readFile(manifest, "utf8"));
  } catch {}
  await mkdir(path.dirname(manifest), { recursive: true });
  await writeFile(manifest, JSON.stringify({ ...old, ...sizes, taps: { ...old.taps, ...taps } }, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
