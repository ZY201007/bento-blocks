// Pointer proof: plays with real mouse events (down / move / up on the canvas), exercising
// picking, cut snapping and drop snapping. Run: node tools/pointer-test.mjs [baseUrl]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://localhost:5173';
const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
await page.addInitScript(() => localStorage.setItem('bento-seen', '1'));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
await page.goto(base, { waitUntil: 'load' });
await page.waitForFunction(() => window.__bento?.ready === true);
let failed = 0;
const check = (name, ok) => {
  if (!ok) failed++;
  console.log(`${name}: ${ok ? 'PASS' : 'FAIL'}`);
};

// --- level 1: drag the 2x2 block into the 2x2 box
await page.evaluate(() => window.__bento.load(1));
await page.waitForTimeout(200);
let p = await page.evaluate(() => window.__bento.piecePoint(0));
await page.mouse.move(p.x, p.y);
await page.mouse.down();
await page.waitForTimeout(60);
p = await page.evaluate(() => window.__bento.dragPoint(0, 0, 0));
await page.mouse.move(p.x, p.y, { steps: 10 });
await page.waitForTimeout(60);
await page.mouse.up();
await page.waitForTimeout(1400); // win dialog appears 1 s after the box is full
let st = await page.evaluate(() => ({ solved: window.__bento.solved(), win: !document.getElementById('win').hidden }));
check('L1 drag piece into box -> solved, win dialog shown', st.solved && st.win);

// --- level 2: draw a vertical cut from the top margin, then drag both pieces in
await page.evaluate(() => window.__bento.load(2));
await page.waitForTimeout(200);
// vertical line between column 0 and 1 on the 5-column board: x = 1 - cols/2 = -1.5
const a = await page.evaluate(() => window.__bento.boardPoint(-1.5, -1.8));
const b = await page.evaluate(() => window.__bento.boardPoint(-1.5, 1.8));
await page.mouse.move(a.x, a.y);
await page.mouse.down();
await page.mouse.move(b.x, b.y, { steps: 12 });
await page.waitForTimeout(60);
await page.screenshot({ path: 'screenshots/cut-preview.png' });
await page.mouse.up();
await page.waitForTimeout(500);
st = await page.evaluate(() => ({ cuts: window.__bento.cuts(), pieces: window.__bento.pieces().map((x) => x.cells.length).sort() }));
check(`L2 drag line cuts tamago (cuts=${st.cuts}, pieces=${st.pieces})`, st.cuts === 1 && st.pieces.join() === '1,2');

// a drag that cannot split anything (horizontal on a one-row board) must not count
const c = await page.evaluate(() => window.__bento.boardPoint(-1.2, 0));
const d = await page.evaluate(() => window.__bento.boardPoint(1.2, 0));
await page.mouse.move(c.x, c.y);
await page.mouse.down();
await page.mouse.move(d.x, d.y, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(200);
st = await page.evaluate(() => window.__bento.cuts());
check(`L2 cut that splits nothing is ignored (cuts=${st})`, st === 1);

const ids = await page.evaluate(() => window.__bento.pieces().map((x) => ({ id: x.id, n: x.cells.length })));
const single = ids.find((x) => x.n === 1).id;
const domino = ids.find((x) => x.n === 2).id;
for (const [id, br, bc] of [
  [single, 0, 0],
  [domino, 1, 0],
]) {
  p = await page.evaluate((id) => window.__bento.piecePoint(id), id);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.waitForTimeout(50);
  p = await page.evaluate(([id, br, bc]) => window.__bento.dragPoint(id, br, bc), [id, br, bc]);
  await page.mouse.move(p.x, p.y, { steps: 10 });
  await page.waitForTimeout(50);
  await page.mouse.up();
  await page.waitForTimeout(450);
}
await page.waitForTimeout(1300);
st = await page.evaluate(() => ({ solved: window.__bento.solved(), cuts: window.__bento.cuts(), stars: document.querySelectorAll('#win-stars svg.on').length }));
check(`L2 solved by touch with 3 stars (cuts=${st.cuts}, stars=${st.stars})`, st.solved && st.cuts === 1 && st.stars === 3);
await page.screenshot({ path: 'screenshots/win.png' });
console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
process.exit(failed ? 1 : 0);
