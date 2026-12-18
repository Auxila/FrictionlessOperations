// Build the site into dist/ (published) and .build/_headers (Cloudflare only, from P2-10).
// Plan §5.2.4. Every page gets one hashed <style>; index.html also gets one hashed <script>.
// Anything a strict CSP would refuse fails the build here rather than in a visitor's browser.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as esbuild from 'esbuild';

const DIST = 'dist', BUILD = '.build', FORM = 'https://formspree.io', ORIGIN = 'https://frictionlessoperations.com';
const REPORT_URL = process.env.CSP_REPORT_URL || '';                 // P4-09; empty = no reporting directives
const HSTS_VALUE = process.env.HSTS_VALUE || '';                     // only if zone HSTS fails on Workers (§5.1.2 fallback)
const STAGING = process.env.STAGING === 'true';                      // P2-13: noindex the staging copy (headers only)
const BUILD_SHA = (process.env.GITHUB_SHA || 'local').slice(0, 40);  // <meta name="build">, compared by smoke-prod
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('base64');
const fail = (m) => { console.error(`build: ${m}`); process.exit(1); };
for (const d of [DIST, BUILD]) rmSync(d, { recursive: true, force: true });
mkdirSync(join(DIST, 'assets/fonts'), { recursive: true }); mkdirSync(BUILD, { recursive: true });

/* 0 Fonts: Fontsource's own @font-face rules (latin + latin-ext), renamed to the family names
     the design uses and pointed at /assets/fonts/. The files are copied in step 4. */
const FONTS = [
  ['@fontsource-variable/dm-sans', 'opsz.css', 'DM Sans Variable', 'DM Sans'],
  ['@fontsource-variable/playfair-display', 'wght.css', 'Playfair Display Variable', 'Playfair Display'],
  ['@fontsource-variable/playfair-display', 'wght-italic.css', 'Playfair Display Variable', 'Playfair Display'],
];
const fontFiles = new Map();   // package → [file stems]
const fontCss = FONTS.map(([pkg, file, from, to]) => {
  const blocks = readFileSync(`node_modules/${pkg}/${file}`, 'utf8').split(/(?=\/\* )/)
    .filter((b) => /^\/\* [\w-]+-latin(-ext)?-/.test(b));
  if (blocks.length !== 2) fail(`${pkg}/${file}: expected latin + latin-ext, found ${blocks.length}`);
  return blocks.map((b) => b
    .replace(`font-family: '${from}'`, `font-family: '${to}'`)
    .replace(/url\(\.\/files\/([\w-]+)\.woff2\)/, (_, stem) => {
      fontFiles.set(pkg, [...(fontFiles.get(pkg) || []), stem]);
      return `url(/assets/fonts/${stem}.woff2)`;
    })).join('\n');
}).join('\n');

/* 1 CSS: fonts + site.css spliced in place of the @import (Tailwind v3 needs @import first), compiled, purged, minified */
const tmp = mkdtempSync(join(tmpdir(), 'site-css-'));
writeFileSync(join(tmp, 'in.css'), readFileSync('src/styles/input.css', 'utf8')
  .replace("@import './site.css';", () => `${fontCss}\n${readFileSync('src/styles/site.css', 'utf8')}`));
execFileSync(process.execPath, ['node_modules/tailwindcss/lib/cli.js', '-c', 'tailwind.config.js',
  '-i', join(tmp, 'in.css'), '-o', join(tmp, 'out.css'), '--minify'], { stdio: ['ignore', 'ignore', 'inherit'] });
const css = readFileSync(join(tmp, 'out.css'), 'utf8').trimEnd(); rmSync(tmp, { recursive: true, force: true });
if (/url\(\s*["']?(data:|https?:)/i.test(css)) fail('CSS references a data: or absolute URL');
for (const f of ['DM Sans', 'Playfair Display']) if (!new RegExp(`@font-face{[^}]*font-family:["']?${f}["']?[;}]`).test(css)) fail(`no @font-face for ${f}`);

/* 2 JS: refuse Trusted Types sinks and eval at source, then minify */
const src = readFileSync('src/js/main.js', 'utf8');
if (/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(|setTimeout\(\s*['"`]/.test(src)) fail('TT sink or eval in main.js');
const js = (await esbuild.transform(src, { minify: true, target: 'es2019', legalComments: 'none' })).code.trimEnd();
if (/<\/script/i.test(js)) fail('main.js contains </script');

/* 3 One policy object per page → meta form (in the page) and header form (in _headers) */
const policy = ({ script, form }) => ({
  'default-src': ["'none'"],
  'script-src': script ? [`'sha256-${sha(js)}'`, "'report-sample'"] : ["'none'"],
  'style-src': [`'sha256-${sha(css)}'`, "'report-sample'"],
  'font-src': ["'self'"], 'img-src': ["'self'"],
  'connect-src': form ? [FORM] : ["'none'"], 'form-action': form ? [FORM] : ["'none'"],
  'base-uri': ["'none'"], 'object-src': ["'none'"], 'upgrade-insecure-requests': [],
  ...(script ? { 'require-trusted-types-for': ["'script'"], 'trusted-types': ["'none'"] } : {}),
});
const serialize = (p) => Object.entries(p).map(([k, v]) => [k, ...v].join(' ')).join('; ');
const PAGES = [['index.html', { script: true, form: true }], ['404.html', {}],
  ['privacy/index.html', {}], ['terms/index.html', {}], ['accessibility/index.html', {}]];
const preload = ['playfair-display-latin-wght-normal', 'dm-sans-latin-opsz-normal']
  .map((f) => `<link rel="preload" href="/assets/fonts/${f}.woff2" as="font" type="font/woff2" crossorigin>`).join('\n    ');
const year = String(new Date().getUTCFullYear()), today = new Date().toISOString().slice(0, 10);
const partial = (name) => readFileSync(join('src/partials', `${name}.html`), 'utf8').trimEnd();
// Every absolute origin allowed in built HTML (links, JSON-LD, licence comment). A new outbound link
// must be added here in the same change, or the build fails on purpose.
const ALLOWED = new Set([FORM, ORIGIN, 'https://schema.org', 'https://tailwindcss.com']);

for (const [page, opt] of PAGES) {
  let html = readFileSync(join('src', page), 'utf8')
    .replace(/<!--include:([\w-]+)-->/g, (_, name) => partial(name))
    .replace('<!--build:head-->', () => `<meta http-equiv="Content-Security-Policy" content="${serialize(policy(opt))}">\n    <meta name="referrer" content="strict-origin-when-cross-origin">\n    <meta name="build" content="${BUILD_SHA}">`)
    .replace('<!--build:css-->', () => `${page === 'index.html' ? preload + '\n    ' : ''}<style>${css}</style>`)
    .replaceAll('{{YEAR}}', year).replaceAll('{{BUILD_DATE}}', today);
  /* guards on the page itself (before the script is inlined, so minified code can't trip them) */
  if (/<!--(build|include):|\{\{[A-Z_]+\}\}/.test(html.replace('<!--build:js-->', ''))) fail(`${page}: unreplaced marker`);
  const markup = html.replace(/<style>[\s\S]*?<\/style>/, '<style></style>');
  if (/\sstyle\s*=/i.test(markup)) fail(`${page}: style="" attribute`);
  if (/<[^>]+\son[a-z]+\s*=/i.test(markup)) fail(`${page}: inline event handler`);
  if (/<script(?![^>]*application\/ld\+json)[^>]*\ssrc=/i.test(markup)) fail(`${page}: external <script src>`);
  if (/javascript:/i.test(markup)) fail(`${page}: javascript: URL`);
  if (/<script(?![^>]*application\/ld\+json)[^>]*>/i.test(markup)) fail(`${page}: hand-written executable <script>`);
  const stray = [...new Set(markup.match(/https?:\/\/[a-z0-9.-]+/gi) || [])].filter((o) => !ALLOWED.has(o));
  if (stray.length) fail(`${page}: unexpected origin(s) ${stray.join(', ')}`);
  if (Boolean(opt.script) !== html.includes('<!--build:js-->')) fail(`${page}: <!--build:js--> marker mismatch`);
  html = html.replace('<!--build:js-->', () => (opt.script ? `<script>${js}</script>` : ''));
  const exec = [...html.matchAll(/<script(\s[^>]*)?>/g)].filter((m) => !/application\/ld\+json/.test(m[0]));
  if (exec.length !== (opt.script ? 1 : 0)) fail(`${page}: unexpected executable <script> count ${exec.length}`);
  mkdirSync(dirname(join(DIST, page)), { recursive: true }); writeFileSync(join(DIST, page), html);
}

/* 4 Static allowlist, fonts (+ OFL licences), sitemap */
cpSync('src/static', DIST, { recursive: true });
for (const [pkg, stems] of fontFiles) {
  for (const f of stems) cpSync(`node_modules/${pkg}/files/${f}.woff2`, join(DIST, 'assets/fonts', `${f}.woff2`));
  cpSync(`node_modules/${pkg}/LICENSE`, join(DIST, 'assets/fonts', `${pkg.split('/')[1]}.LICENSE.txt`));
}
const urls = ['/', '/privacy/', '/terms/', '/accessibility/'];
writeFileSync(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
  urls.map((u) => `  <url><loc>${ORIGIN}${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`);

/* 5 _headers: header CSP = that page's own meta CSP + header-only directives (single source of truth).
   /* carries the default (script-less) CSP, so every response, not-found ones included, has exactly
   one CSP with frame-ancestors. Every later CSP rule detaches it first: duplicates comma-join into two
   policies, and `!` only removes headers added by EARLIER rules, so rule order matters. */
const metaCsp = (file) => {
  const m = readFileSync(file, 'utf8').match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!m) fail(`no meta CSP in ${file}`); return m[1].replace(/\s+/g, ' ').trim().replace(/;\s*$/, '');
};
const tail = `; frame-ancestors 'none'` + (REPORT_URL ? `; report-uri ${REPORT_URL}; report-to csp-endpoint` : '');
const DEFAULT_CSP = `${metaCsp(join(DIST, '404.html'))}${tail}`;
const rule = (path, headers) => `${path}\n${Object.keys(headers).map((k) => `  ! ${k}`).join('\n')}\n${
  Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`;
const rules = PAGES.filter(([page]) => page !== '404.html')   // a /404.html rule never matches: html_handling redirects it
  .map(([page]) => rule(`/${page.replace(/index\.html$/, '')}`, {
    'Content-Security-Policy': `${metaCsp(join(DIST, page))}${tail}`, 'Cache-Control': 'no-cache, no-transform' }));
let out = readFileSync('headers.tmpl', 'utf8').replace('{{CSP_RULES}}', () => rules.join('\n\n'))
  .replace('{{DEFAULT_CSP}}', () => DEFAULT_CSP)
  .replaceAll('{{REPORT_URL}}', REPORT_URL).replaceAll('{{HSTS_VALUE}}', HSTS_VALUE);
if (!REPORT_URL) out = out.split('\n').filter((l) => !l.includes('Reporting-Endpoints')).join('\n');
if (!HSTS_VALUE) out = out.split('\n').filter((l) => !l.includes('Strict-Transport-Security')).join('\n');
if (!STAGING) out = out.split('\n').filter((l) => !l.includes('{{STAGING_ROBOTS}}')).join('\n');
else out = out.replace('  {{STAGING_ROBOTS}}', '  X-Robots-Tag: noindex, nofollow');
if (out.includes('{{')) fail('unfilled placeholder in _headers');
for (const l of out.split('\n')) if (l.length > 2000) fail('_headers line > 2000 chars');
writeFileSync(join(BUILD, '_headers'), out);
console.log(`build: ok  css=${css.length}B js=${js.length}B  script-src sha256-${sha(js)}  style-src sha256-${sha(css)}`);
