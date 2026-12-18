// Post-deploy smoke test against the live site (plan §5.1.6). Exit 1 on any failure.
//   node site/tools/smoke-prod.mjs --base https://frictionlessoperations.com [--expect-build <sha>] [--meta-only]
//   --meta-only  production is still GitHub Pages: skip the header-CSP checks (Pages cannot send headers)
// Formspree is always mocked; this never sends a real form submission.
import { chromium } from 'playwright';

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const BASE = (arg('--base') || 'https://frictionlessoperations.com').replace(/\/$/, '');
const EXPECT = arg('--expect-build');
const META_ONLY = process.argv.includes('--meta-only');
const bust = `v=${Date.now()}`;
let bad = 0;
const fail = (m) => { bad++; console.error(`FAIL  ${m}`); };
const pass = (m) => console.log(`PASS  ${m}`);

/* HTTP: status codes, and (headers mode) exactly one CSP equal to the page's meta CSP + header-only tail */
const metaCsp = (html) => ((html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i) || [])[1] || '');
for (const [path, want] of [['/', 200], ['/privacy/', 200], ['/terms/', 200], ['/accessibility/', 200], ['/.well-known/security.txt', 200],
  ['/robots.txt', 200], ['/sitemap.xml', 200], ['/og-image-v2.jpg', 200], ['/favicon.ico', 200],
  ['/checkpoint', 404], ['/README.md', 404], ['/site/build.mjs', 404], ['/site/package.json', 404], ['/turnover/', 404], [`/does-not-exist-${Date.now()}`, 404]]) {
  const r = await fetch(`${BASE}${path}${path.includes('does-not') ? '' : `?${bust}`}`, { redirect: 'manual' });
  if (r.status !== want) { fail(`${path} → ${r.status} (want ${want})`); continue; }
  if (!META_ONLY && r.headers.get('content-type')?.startsWith('text/html')) {
    const csp = r.headers.get('content-security-policy');   // fetch joins duplicate headers with ", "
    const body = await r.text();
    if (!csp) fail(`${path}: no CSP header`);
    else if (/,\s*default-src/.test(csp)) fail(`${path}: more than one CSP header`);
    else if (!csp.startsWith(metaCsp(body)) || !csp.includes("frame-ancestors 'none'")) fail(`${path}: header CSP is not meta CSP + frame-ancestors`);
    else pass(`${path} ${r.status}, one CSP header matching the page`);
  } else pass(`${path} ${r.status}`);
}

/* Browser: no CSP violation, console error or third-party request; fonts load; the form reaches (mocked) Formspree */
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const origin = new URL(BASE).origin;
for (const path of ['/', '/privacy/', '/nope']) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const problems = [];
  let posted = false;
  page.on('console', (m) => { if (m.type() === 'error' && !(path === '/nope' && /Failed to load resource/.test(m.text()))) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`)));
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin) return route.continue();
    if (u.origin === 'https://formspree.io') { posted = true; return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' }); }
    problems.push(`third-party request: ${u.href}`); return route.abort();
  });
  await page.goto(`${BASE}${path}?${bust}`, { waitUntil: 'load' });
  if (path === '/') {
    const build = await page.getAttribute('meta[name="build"]', 'content');
    if (EXPECT && build !== EXPECT) fail(`build ${build} is not the expected ${EXPECT}`); else pass(`build ${build}`);
    await page.evaluate(() => document.fonts.ready);
    const fams = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')));
    if (!fams.includes('DM Sans') || !fams.includes('Playfair Display')) fail(`fonts not loaded (${fams.join(', ')})`);
    await page.fill('#name', 'Smoke Test'); await page.fill('#company', 'Smoke'); await page.fill('#email', 'smoke@example.com');
    await page.selectOption('#spend', { index: 1 }); await page.check('#nda-confirm');
    await page.click('#audit-submit-btn');
    await page.waitForSelector('#fs-success:not(.hidden)', { timeout: 10000 }).catch(() => {});
    if (!posted) fail('form did not POST to Formspree'); else pass('form POST sent (mocked)');
  }
  if (problems.length) problems.forEach((p) => fail(`${path}: ${p}`)); else pass(`${path}: no CSP violations, errors or third-party requests`);
  /* Last, so the console error and CSP report this deliberate block raises are not counted above */
  if (path === '/') {
    const tt = await page.evaluate(() => { try { document.body.insertAdjacentHTML('beforeend', '<b></b>'); return false; } catch { return true; } });
    if (!tt) fail('Trusted Types not enforced (insertAdjacentHTML did not throw)'); else pass('Trusted Types enforced');
  }
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
