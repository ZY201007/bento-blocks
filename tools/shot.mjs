// Dev helper: screenshot the running game in headless Edge and print console errors.
// Usage: node tools/shot.mjs <url> <out.png> [width] [height] [js-to-run-before-shot]
import { chromium } from 'playwright-core';

const [url, out, w = '1280', h = '720', script = ''] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'],
});
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 });
await page.addInitScript(() => localStorage.setItem('bento-seen', '1'));
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__bento?.ready === true, null, { timeout: 30000 });
const info = await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'n/a';
});
if (script) await page.evaluate(script);
await page.waitForTimeout(400);
await page.screenshot({ path: out });
console.log('renderer:', info);
console.log(errors.length ? errors.join('\n') : 'no console errors');
await browser.close();
