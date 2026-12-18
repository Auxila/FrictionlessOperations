// Publish allowlist, size budgets, security.txt expiry and _headers composition (plan §5.6.1).
// `--headers-only <file>` checks just a _headers file (CI self-test against tools/fixtures/).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
const root = 'dist'; let bad = 0; const err = (m) => { bad++; console.error(m); };

/* Cloudflare _headers: rules apply in file order; `! Name` detaches what EARLIER rules set;
   duplicate names are comma-joined (two CSPs = two policies). Use [ \t], never \s: \s also matches
   newlines and would run across the blank line that ends a rule into the next one. */
const checkHeaders = (h) => {
  const csp = (b) => (b.match(/^[ \t]+Content-Security-Policy:/gm) || []).length;
  const blocks = h.split(/\n(?=\/)/).filter((b) => b.startsWith('/'));
  if (!blocks.length || blocks[0].split('\n')[0] !== '/*') err('first _headers rule must be /*');
  for (const b of blocks) {
    const path = b.split('\n')[0], n = csp(b);
    if (n > 1) err(`two CSP lines in rule ${path}`);
    if (path === '/*') { if (n !== 1) err('/* must set exactly one default CSP'); continue; }
    if (n === 1) {
      const d = b.search(/^[ \t]+![ \t]*Content-Security-Policy[ \t]*$/m), s = b.search(/^[ \t]+Content-Security-Policy:/m);
      if (d < 0 || d > s) err(`rule ${path} sets a CSP without first detaching the /* default`);
    }
  }
};
const hi = process.argv.indexOf('--headers-only');
if (hi > 0) { checkHeaders(readFileSync(process.argv[hi + 1], 'utf8')); process.exit(bad ? 1 : 0); }

const allow = [/^index\.html$/, /^404\.html$/, /^(privacy|terms|accessibility)\/index\.html$/, /^robots\.txt$/, /^sitemap\.xml$/,
  /^favicon\.ico$/, /^icon\.svg$/, /^apple-touch-icon\.png$/, /^og-image-v\d+\.jpg$/, /^\.well-known\/security\.txt$/,
  /^assets\/img\/grain\.svg$/, /^assets\/logo-512\.png$/, /^assets\/fonts\/[\w.-]+\.(woff2|LICENSE\.txt)$/];
const budget = (p) => (p.startsWith('og-image') ? 150_000 : p.endsWith('.woff2') ? 80_000 : 150_000);
const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(relative(root, p).replaceAll('\\', '/')); } })(root);
for (const f of files) {
  if (!allow.some((r) => r.test(f))) err(`NOT ALLOWLISTED: ${f}`);
  if (statSync(join(root, f)).size > budget(f)) err(`OVER BUDGET: ${f} (${statSync(join(root, f)).size} B)`);
}
for (const req of ['index.html', '404.html', 'privacy/index.html', 'terms/index.html', 'accessibility/index.html', 'robots.txt',
  'sitemap.xml', 'favicon.ico', 'icon.svg', 'apple-touch-icon.png', 'og-image-v2.jpg', '.well-known/security.txt', 'assets/logo-512.png'])
  if (!files.includes(req)) err(`MISSING: ${req}`);
/* Fonts on first view: the two preloaded files plus the italic in the hero line
   (≤ 150 KB, raised from the plan's 130 KB in §5.5.2; Lighthouse asserts the same) */
const firstView = ['playfair-display-latin-wght-normal', 'dm-sans-latin-opsz-normal', 'playfair-display-latin-wght-italic']
  .reduce((n, f) => n + statSync(join(root, 'assets/fonts', `${f}.woff2`)).size, 0);
if (firstView > 150_000) err(`OVER BUDGET: first-view fonts ${firstView} B`);
const st = join(root, '.well-known/security.txt');
if (existsSync(st)) {
  const exp = Date.parse((readFileSync(st, 'utf8').match(/^Expires:\s*(\S+)/m) || [])[1]);
  const days = (exp - Date.now()) / 864e5;
  if (!(days > 45 && days < 366)) err(`security.txt Expires in ${Math.round(days)} d (need 45–365)`);
}
checkHeaders(readFileSync('.build/_headers', 'utf8'));
if (!bad) console.log(`check-artifact: PASS (${files.length} files, first-view fonts ${firstView} B)`);
process.exit(bad ? 1 : 0);
