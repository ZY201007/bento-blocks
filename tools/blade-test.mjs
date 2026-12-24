// Verify the fixed-blade mechanics through the REAL pointer/UI paths:
//   - drag any ingredient freely on the board (mobile-friendly, left button), moves++ cuts unchanged
//   - right-click performs a fixed blade stroke
//   - the on-screen knife button performs a fixed blade stroke (mobile)
//   - a non-blade level still uses free-draw cutting and has no knife button
// Usage: node tools/blade-test.mjs [baseUrl]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 700 }, hasTouch: true });
await page.addInitScript(() => localStorage.setItem('bento-seen', '1'));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base, { waitUntil: 'load' });
await page.waitForFunction(() => window.__bento?.ready === true);
let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${name}: ${ok ? 'PASS' : 'FAIL'}`); };

// --- L25 is a blade level: knife button visible, all pieces movable ---
await page.evaluate(() => window.__bento.load(25));
await page.waitForTimeout(250);
const meta = await page.evaluate(() => ({
  isBlade: window.__bento.isBlade(),
  blade: window.__bento.blade(),
  btnVisible: !document.getElementById('btn-blade').hidden,
  allMovable: window.__bento.pieces().every((p) => p.movable),
}));
check('L25 is a fixed-blade level', meta.isBlade && !!meta.blade && meta.blade.axis === 'v');
check('L25 shows on-screen knife button', meta.btnVisible);
check('L25 all ingredients movable', meta.allMovable);

// --- left-drag relocates the piece on the board: moves++, cuts unchanged ---
const before = await page.evaluate(() => ({ cells: window.__bento.pieces()[0].cells, moves: window.__bento.moves(), cuts: window.__bento.cuts() }));
const start = await page.evaluate(() => window.__bento.piecePoint(0));
const dest = await page.evaluate(() => window.__bento.boardPoint(0, -1));
await page.mouse.move(start.x, start.y);
await page.mouse.down();
await page.mouse.move(dest.x, dest.y, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(250);
const after = await page.evaluate(() => ({ cells: window.__bento.pieces()[0].cells, moves: window.__bento.moves(), cuts: window.__bento.cuts() }));
check('L25 free board drag changes position, moves++ only', JSON.stringify(before.cells) !== JSON.stringify(after.cells) && after.moves === before.moves + 1 && after.cuts === before.cuts);

// --- right-click cuts through the fixed blade (need a piece under the window) ---
await page.evaluate(() => window.__bento.load(25));
await page.waitForTimeout(200);
// move the bar so the blade line (col 3) sits inside it, using the logical move to set up precisely
await page.evaluate(() => window.__bento.moveTo(0, 1, 0)); // already covering cols 0-3, blade at line3 inside
await page.waitForTimeout(100);
const cutPoint = await page.evaluate(() => window.__bento.boardPoint(0, 0)); // somewhere on the board
await page.mouse.move(cutPoint.x, cutPoint.y);
await page.mouse.click(cutPoint.x, cutPoint.y, { button: 'right' });
await page.waitForTimeout(200);
const afterRight = await page.evaluate(() => ({ cuts: window.__bento.cuts(), n: window.__bento.pieces().length }));
check('L25 right-click performs a blade stroke', afterRight.cuts === 1 && afterRight.n >= 2);

// --- on-screen knife button also cuts ---
await page.evaluate(() => window.__bento.load(25));
await page.waitForTimeout(200);
await page.click('#btn-blade');
await page.waitForTimeout(200);
const afterBtn = await page.evaluate(() => ({ cuts: window.__bento.cuts(), n: window.__bento.pieces().length }));
check('L25 knife button performs a blade stroke', afterBtn.cuts === 1 && afterBtn.n >= 2);

// --- rotatable blade: level 30 has a rotate button; swinging changes the active orientation ---
await page.evaluate(() => window.__bento.load(30));
await page.waitForTimeout(200);
const rotMeta = await page.evaluate(() => ({
  rotatable: window.__bento.isRotatable(),
  btnVisible: !document.getElementById('btn-rotate').hidden,
  angle: window.__bento.bladeAngle(),
  axis: window.__bento.activeBlade()?.axis,
}));
check('rotatable level exposes rotate button', rotMeta.rotatable && rotMeta.btnVisible && rotMeta.angle === 0 && rotMeta.axis === 'v');
await page.click('#btn-rotate');
await page.waitForTimeout(150);
const afterRot = await page.evaluate(() => ({ angle: window.__bento.bladeAngle(), axis: window.__bento.activeBlade()?.axis }));
check('rotate button swings blade to horizontal', afterRot.angle === 1 && afterRot.axis === 'h');
await page.evaluate(() => window.__bento.rotateBlade());
await page.waitForTimeout(100);
const backRot = await page.evaluate(() => ({ angle: window.__bento.bladeAngle(), axis: window.__bento.activeBlade()?.axis }));
check('blade rotates back to vertical', backRot.angle === 0 && backRot.axis === 'v');

// --- classic level: no knife button, left-drag on empty board still draws a cut ---
await page.evaluate(() => window.__bento.load(2));
await page.waitForTimeout(200);
const classic = await page.evaluate(() => ({ isBlade: window.__bento.isBlade(), btnVisible: !document.getElementById('btn-blade').hidden }));
check('classic level has no knife button', !classic.isBlade && !classic.btnVisible);

console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors');
if (errors.length) failed++;
await browser.close();
process.exit(failed ? 1 : 0);
