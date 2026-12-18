// Regenerate the raster images in src/static from src/static/icon.svg and the site's own fonts:
//   favicon.ico (16/32/48), apple-touch-icon.png (180), assets/logo-512.png, og-image-v2.jpg (1200×630).
// Run by hand when the brand mark or the hero headline changes (`npm run images`), then commit the output.
// PW_CHANNEL picks an installed browser (e.g. msedge, chrome); unset uses Playwright's bundled Chromium.
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { chromium } from 'playwright';

const S = 'src/static';
const b64 = (p) => readFileSync(p).toString('base64');
const font = (stem, pkg) => `data:font/woff2;base64,${b64(`node_modules/@fontsource-variable/${pkg}/files/${stem}.woff2`)}`;
const iconSvg = readFileSync(`${S}/icon.svg`, 'utf8');

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function renderIcon(size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0"><img width="${size}" height="${size}" src="data:image/svg+xml;base64,${Buffer.from(iconSvg).toString('base64')}"></body>`);
  await page.locator('img').evaluate((img) => img.decode());
  return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: size, height: size } });
}

/* favicon.ico: an ICO container holding PNG images (supported by every current browser) */
const sizes = [16, 32, 48];
const pngs = [];
for (const s of sizes) pngs.push(await renderIcon(s));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s, e); header.writeUInt8(s, e + 1); header.writeUInt8(0, e + 2); header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(pngs[i].length, e + 8); header.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
writeFileSync(`${S}/favicon.ico`, Buffer.concat([header, ...pngs]));
writeFileSync(`${S}/apple-touch-icon.png`, await renderIcon(180));
mkdirSync(`${S}/assets`, { recursive: true });
writeFileSync(`${S}/assets/logo-512.png`, await renderIcon(512));

/* og-image-v2.jpg: the hero as it appears on the page, at link-preview size */
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<!doctype html><html><head><style>
@font-face{font-family:'Playfair Display';font-weight:400 900;src:url(${font('playfair-display-latin-wght-normal', 'playfair-display')}) format('woff2')}
@font-face{font-family:'Playfair Display';font-style:italic;font-weight:400 900;src:url(${font('playfair-display-latin-wght-italic', 'playfair-display')}) format('woff2')}
@font-face{font-family:'DM Sans';font-weight:100 1000;src:url(${font('dm-sans-latin-opsz-normal', 'dm-sans')}) format('woff2')}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;color:#fff;font-family:'DM Sans',sans-serif;-webkit-font-smoothing:antialiased;
  background-color:#0f172a;
  background-image:radial-gradient(circle at 75% 20%,rgba(212,175,55,.09) 0%,transparent 45%),radial-gradient(circle at 15% 85%,rgba(212,175,55,.04) 0%,transparent 40%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.018) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.018) 1px,transparent 1px);background-size:64px 64px}
.bar{position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,rgba(212,175,55,.55),#d4af37 50%,rgba(212,175,55,.55))}
.wrap{position:relative;height:100%;padding:64px 80px 56px;display:flex;flex-direction:column}
.logo{font-family:'Playfair Display',serif;font-weight:700;font-size:26px;letter-spacing:.05em;text-transform:uppercase}
.logo span{color:rgba(255,255,255,.55)}
.badge{align-self:flex-start;margin-top:44px;border:1px solid rgba(212,175,55,.35);border-radius:999px;padding:7px 18px;color:#d4af37;font-size:17px;font-weight:500}
h1{margin-top:30px;font-family:'Playfair Display',serif;font-weight:400;font-size:84px;line-height:1.05}
h1 em{display:block;margin-top:4px;color:#d4af37;font-style:italic}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;color:#94a3b8;font-size:17px;letter-spacing:.12em;text-transform:uppercase}
</style></head><body><div class="grid"></div><div class="bar"></div><div class="wrap">
<div class="logo">Frictionless <span>Operations</span></div>
<div class="badge">Transportation Payment &amp; Audit Advisory</div>
<h1>Algorithmic Auditing.<em>Relentless Recovery.</em></h1>
<div class="foot"><span>Freight Audit &amp; Recovery</span><span>frictionlessoperations.com</span></div>
</div></body></html>`);
await page.evaluate(() => document.fonts.ready);
writeFileSync(`${S}/og-image-v2.jpg`, await page.screenshot({ type: 'jpeg', quality: 82 }));
await browser.close();

for (const f of ['favicon.ico', 'apple-touch-icon.png', 'assets/logo-512.png', 'og-image-v2.jpg'])
  console.log(`${f}: ${statSync(`${S}/${f}`).size} B`);
