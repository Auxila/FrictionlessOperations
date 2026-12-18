// Pre-deploy browser gate (plan §5.2.5). Serves dist/ locally and fails on anything a visitor could hit.
//   --headers    apply .build/_headers with Cloudflare semantics (header CSP + meta CSP)
//   --meta-only  send no security headers (what GitHub Pages serves)
// PW_CHANNEL picks an installed browser (msedge, chrome); unset uses Playwright's bundled Chromium.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const MODE = process.argv.includes('--meta-only') ? 'meta' : 'headers';
const ROOT = 'dist';
const failures = [];
const fail = (m) => { failures.push(m); console.error(`  FAIL ${m}`); };
const note = (m) => console.log(`  ok   ${m}`);

/* ── _headers with Cloudflare semantics ─────────────────────────────────────────── */
const rules = MODE === 'headers' ? readFileSync('.build/_headers', 'utf8').split(/\n(?=\/)/)
  .filter((b) => b.startsWith('/')).map((b) => {
    const [path, ...lines] = b.trimEnd().split('\n');
    return {
      path, ops: lines.filter((l) => /^[ \t]+\S/.test(l)).map((l) => l.trim()).map((l) => (l.startsWith('!')
        ? { detach: l.slice(1).trim().toLowerCase() }
        : { name: l.slice(0, l.indexOf(':')).trim(), value: l.slice(l.indexOf(':') + 1).trim() })),
    };
  }) : [];
const matches = (rule, p) => (rule.endsWith('*') ? p.startsWith(rule.slice(0, -1)) : rule === p);
function headersFor(p) {
  let list = [];
  for (const r of rules) {
    if (!matches(r.path, p)) continue;
    for (const op of r.ops) {
      if (op.detach) list = list.filter(([n]) => n.toLowerCase() !== op.detach);
      else list.push([op.name, op.value]);
    }
  }
  return list;
}

/* ── Static server: nearest 404.html with status 404, Workers-style redirects ─────── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  const send = (status, file, extra = {}) => {
    const hs = Object.fromEntries(Object.entries(extra));
    for (const [n, v] of headersFor(p)) hs[n] = hs[n] ? `${hs[n]}, ${v}` : v;   // duplicates comma-join, as on Cloudflare
    if (file) hs['Content-Type'] = hs['Content-Type'] || TYPES[extname(file)] || 'application/octet-stream';
    res.writeHead(status, hs); res.end(file ? readFileSync(file) : undefined);
  };
  if (p.endsWith('/index.html')) return send(307, null, { Location: p.slice(0, -10) });
  if (p === '/404.html') return send(307, null, { Location: '/404' });
  const f = normalize(join(ROOT, p));
  if (!f.startsWith(normalize(ROOT))) return send(400);
  if (existsSync(f) && statSync(f).isDirectory()) {
    if (!p.endsWith('/')) return send(307, null, { Location: `${p}/` });
    if (existsSync(join(f, 'index.html'))) return send(200, join(f, 'index.html'));
  } else if (existsSync(f)) return send(200, f);
  return send(404, join(ROOT, '404.html'));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
console.log(`gate (${MODE === 'headers' ? 'header + meta CSP' : 'meta CSP only'}) on ${BASE}`);

/* 1 exactly one CSP on every response, not-found ones included */
if (MODE === 'headers') {
  for (const p of ['/', '/privacy/', '/terms/', '/accessibility/', '/nope', '/a/b/c', '/favicon.ico', '/icon.svg',
    '/og-image-v2.jpg', '/assets/fonts/dm-sans-latin-opsz-normal.woff2', '/.well-known/security.txt', '/robots.txt']) {
    const n = headersFor(p).filter(([k]) => k.toLowerCase() === 'content-security-policy').length;
    const fa = headersFor(p).some(([k, v]) => k.toLowerCase() === 'content-security-policy' && v.includes("frame-ancestors 'none'"));
    if (n !== 1 || !fa) fail(`${p}: ${n} CSP header(s)${fa ? '' : ', no frame-ancestors'}`);
  }
  note('exactly one CSP with frame-ancestors on every path');
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const formBodies = [];

async function open(path, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: opts.width || 1280, height: opts.height || 900 },
    reducedMotion: opts.reducedMotion || 'no-preference', javaScriptEnabled: opts.js !== false });
  const page = await ctx.newPage();
  const problems = [];
  /* A not-found page's own 404 is logged by Chrome as a console error; it is the expected status, not a
     problem. Any other failing response (a missing font, image or icon) is. */
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400 && r.request().resourceType() !== 'document') problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation',
    (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`)));
  /* 3 nothing but this origin; Formspree is mocked */
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin === BASE) return route.continue();
    if (u.origin === 'https://formspree.io') {
      formBodies.push(route.request().postData() || '');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' });
    }
    problems.push(`third-party request: ${u.href}`); return route.abort();
  });
  const resp = await page.goto(BASE + path, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
  return { ctx, page, problems, resp };
}
const report = (label, problems) => (problems.length ? problems.forEach((p) => fail(`${label}: ${p}`)) : note(`${label}: no CSP violations, console or page errors, or third-party requests`));

/* Scroll through the page so every reveal fires, then let transitions settle. */
async function settle(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(1600);
}

async function axe(page, label) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  if (r.violations.length) r.violations.forEach((v) => fail(`${label} axe ${v.id} (${v.impact}): ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(' | ')}`));
  else note(`${label}: axe 0 violations (${r.passes.length} rules passed)`);
}

/* 2, 3, 4, 5, 13 home page */
{
  const { ctx, page, problems, resp } = await open('/');
  if (resp.status() !== 200) fail(`/ status ${resp.status()}`);
  const fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/"/g, '')}|${f.style}`));
  for (const want of ['DM Sans|normal', 'Playfair Display|normal', 'Playfair Display|italic'])
    if (!fonts.includes(want)) fail(`font not loaded: ${want} (loaded: ${fonts.join(', ')})`);
  if (!fonts.length) fail('no fonts loaded'); else note(`fonts loaded: ${[...new Set(fonts)].join(', ')}`);
  await settle(page);
  report('/', problems);
  const store = await page.evaluate(() => localStorage.length + sessionStorage.length);
  const cookies = await ctx.cookies();
  if (store || cookies.length) fail(`storage used: ${store} keys, ${cookies.length} cookies`); else note('no cookies, no local or session storage');
  const tt = await page.evaluate(() => { try { document.body.insertAdjacentHTML('beforeend', '<b>x</b>'); return false; } catch { return true; } });
  if (!tt) fail('Trusted Types not enforced (insertAdjacentHTML did not throw)'); else note('Trusted Types enforced');
  await ctx.close();
}

/* 2 other pages and real not-found URLs */
for (const path of ['/privacy/', '/terms/', '/accessibility/', '/nope', '/deep/missing/page']) {
  const { ctx, page, problems, resp } = await open(path);
  const want = path.startsWith('/nope') || path.startsWith('/deep') ? 404 : 200;
  if (resp.status() !== want) fail(`${path} status ${resp.status()} (want ${want})`);
  report(path, problems);
  await ctx.close();
}

/* 6 JS disabled: everything visible, native validation kept */
{
  const { ctx, page } = await open('/', { js: false });
  const hidden = await page.evaluate(() => [...document.querySelectorAll('.reveal')].filter((e) => getComputedStyle(e).opacity !== '1').length);
  const nv = await page.evaluate(() => document.getElementById('audit-form').noValidate);
  if (hidden) fail(`JS off: ${hidden} .reveal element(s) not fully visible`); else note('JS off: all content visible');
  if (nv) fail('JS off: form.noValidate is true'); else note('JS off: native form validation active');
  await ctx.close();
}

/* 7 reduced motion: nothing loops, reveals visible without scrolling */
{
  const { ctx, page, problems } = await open('/', { reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
  const looping = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getComputedTiming().iterations === Infinity).length);
  const hidden = await page.evaluate(() => [...document.querySelectorAll('.reveal')].filter((e) => getComputedStyle(e).opacity !== '1').length);
  if (looping) fail(`reduced motion: ${looping} infinite animation(s) running`);
  if (hidden) fail(`reduced motion: ${hidden} .reveal not visible`);
  if (!looping && !hidden) note('reduced motion: no looping animation, all content visible');
  await axe(page, '/ reduced-motion 1280');
  report('/ reduced motion', problems);
  await ctx.close();
}
/* Without reduced motion, the one looping-capable animation (halo) must still end. */
{
  const { ctx, page } = await open('/');
  await settle(page);
  const looping = await page.evaluate(() => document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations === Infinity).length);
  if (looping) fail(`${looping} infinite animation(s) with motion allowed`); else note('no infinite animations with motion allowed');
  await ctx.close();
}

/* 8 keyboard: first 30 tab stops are visible and on screen; 9 no horizontal scroll at 320; 10 axe */
for (const width of [320, 375, 1280]) {
  const { ctx, page, problems } = await open('/', { width, height: width < 768 ? 800 : 900 });
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > width) fail(`${width}px: horizontal scroll (${sw}px wide)`); else note(`${width}px: no horizontal scroll`);
  if (width !== 320) {
    const bad = [];
    /* Let the hero entrance finish: a stop that is still fading in is visible a moment later. */
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || !a.effect.target.closest('#hero')), null, { timeout: 5000 });
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab');
      /* The page scrolls smoothly to the focused element: wait until scrolling has stopped. */
      /* …and until any focus transition (the skip link slides in) has ended. */
      await page.evaluate(async () => {
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const el = document.activeElement;
        await Promise.all(el.getAnimations({ subtree: false }).map((a) => a.finished.catch(() => {})));
        /* A long smooth scroll (focus wrapping from the footer back to the top) can take over a second,
           and may start a frame or two late: wait until the element is in view and scrolling has stopped. */
        const inView = () => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
        let still = 0, y = scrollY;
        for (let n = 0; n < 240 && !(still >= 6 && inView()); n++) { await frame(); still = scrollY === y ? still + 1 : 0; y = scrollY; }
      });
      const s = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return { none: true };
        const r = el.getBoundingClientRect();
        let hidden = r.width === 0 || r.height === 0;
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.visibility === 'hidden' || cs.display === 'none') hidden = true;
          if (n.classList.contains('reveal') ? !n.classList.contains('visible') : cs.opacity === '0') hidden = true;
        }
        const off = r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth;
        return { desc: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`, hidden, off };
      });
      if (s.none) continue;
      if (s.hidden || s.off) bad.push(`${s.desc}${s.hidden ? ' invisible' : ''}${s.off ? ' off-screen' : ''}`);
    }
    if (bad.length) fail(`${width}px tab order: ${bad.join('; ')}`); else note(`${width}px: first 30 tab stops visible and on screen`);
  }
  await page.keyboard.press('Home');
  await settle(page);
  await axe(page, `/ ${width}px`);
  report(`/ ${width}px`, problems);
  await ctx.close();
}
for (const path of ['/privacy/', '/terms/', '/accessibility/', '/nope']) {
  const { ctx, page } = await open(path, { width: 375 });
  await axe(page, `${path} 375px`);
  await ctx.close();
}

/* Mobile menu: opens, traps Tab, closes on Escape, returns focus, leaves no tab stops when closed */
{
  const { ctx, page, problems } = await open('/', { width: 375, height: 800 });
  await page.click('#nav-hamburger');
  await page.waitForTimeout(400);
  const inside = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    inside.push(await page.evaluate(() => Boolean(document.activeElement.closest('#mobile-menu'))));
  }
  if (inside.includes(false)) fail('menu open: Tab left the menu'); else note('menu open: Tab stays inside');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({ focus: document.activeElement.id, expanded: document.getElementById('nav-hamburger').getAttribute('aria-expanded'),
    inert: document.getElementById('mobile-menu').inert, mainInert: document.getElementById('main').inert }));
  if (after.focus !== 'nav-hamburger' || after.expanded !== 'false' || !after.inert || after.mainInert) fail(`menu close: ${JSON.stringify(after)}`);
  else note('menu: Escape closes it, focus returns to the menu button, page is interactive again');
  report('/ menu', problems);
  await ctx.close();
}

/* Floating CTA: shown mid-page, hidden (and unfocusable) over the hero, the form and the footer */
{
  const { ctx, page, problems } = await open('/', { width: 1280, height: 900 });   /* desktop only (hidden md:block) */
  const state = async (sel) => {
    await page.locator(sel).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    return page.evaluate(() => { const c = document.getElementById('sticky-cta'); return `${getComputedStyle(c).visibility}/${c.getAttribute('aria-hidden')}/${c.inert}`; });
  };
  const got = { process: await state('#process h2'), form: await state('#email'), footer: await state('body > footer'), hero: await state('#hero-title') };
  const want = { process: 'visible/false/false', form: 'hidden/true/true', footer: 'hidden/true/true', hero: 'hidden/true/true' };
  if (JSON.stringify(got) !== JSON.stringify(want)) fail(`floating CTA: ${JSON.stringify(got)}`); else note('floating CTA: shown mid-page; hidden and inert over hero, form and footer');
  report('/ floating CTA', problems);
  await ctx.close();
}

/* 11 empty submit; 12 valid submit */
{
  const { ctx, page, problems } = await open('/');
  await page.locator('#audit-submit-btn').click();
  const s = await page.evaluate(() => ({ inv: document.getElementById('name').getAttribute('aria-invalid'),
    desc: document.getElementById('name').getAttribute('aria-describedby'),
    descText: (document.getElementById(document.getElementById('name').getAttribute('aria-describedby') || 'x') || {}).textContent,
    status: document.getElementById('form-status').textContent, focus: document.activeElement.id }));
  if (s.inv !== 'true' || !s.desc || !s.descText || !s.status || s.focus !== 'name') fail(`empty submit: ${JSON.stringify(s)}`);
  else note(`empty submit: errors linked and announced ("${s.status}")`);
  if (formBodies.length) fail('empty submit reached Formspree');

  await page.fill('#name', 'Test Person');
  await page.fill('#company', 'Test Co');
  await page.fill('#email', 'test@example.com');
  await page.selectOption('#spend', '$5M - $20M');
  await page.check('#nda-confirm');
  await page.locator('#audit-submit-btn').click();
  await page.waitForTimeout(800);
  const body = formBodies.at(-1) || '';
  const ok = await page.evaluate(() => ({ inSuccess: Boolean(document.activeElement.closest('#fs-success')),
    visible: !document.getElementById('fs-success').classList.contains('hidden') }));
  if (!/name="_gotcha"/.test(body)) fail('valid submit: _gotcha missing from the request body');
  if (!ok.inSuccess || !ok.visible) fail(`valid submit: ${JSON.stringify(ok)}`);
  if (/name="_gotcha"/.test(body) && ok.inSuccess && ok.visible) note('valid submit: honeypot sent, focus moved to the confirmation');
  report('/ form', problems);
  await ctx.close();
}

await browser.close();
server.close();
if (failures.length) { console.error(`\nFAIL: ${failures.length} problem(s)`); process.exit(1); }
console.log(`\nPASS (${MODE === 'headers' ? 'header + meta CSP' : 'meta CSP only'})`);
