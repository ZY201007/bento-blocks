// Verify real-pointer board relocation of movable pieces and sigil placement rules.
// Usage: node tools/move-test.mjs [baseUrl]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:4188';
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

// --- level 35: two movable 2x2 blocks. Drag one to a new board cell; moves++ and cells shift.
await page.evaluate(() => window.__bento.load(35));
await page.waitForTimeout(250);
const before = await page.evaluate(() => ({ cells: window.__bento.pieces()[0].cells, moves: window.__bento.moves(), cuts: window.__bento.cuts() }));
const start = await page.evaluate(() => window.__bento.piecePoint(0));
await page.mouse.move(start.x, start.y);
await page.mouse.down();
const dest = await page.evaluate(() => window.__bento.movePoint(0, 2, 0)); // move the 2x2 block two rows down
await page.mouse.move(dest.x, dest.y, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(300);
const after = await page.evaluate(() => ({ cells: window.__bento.pieces()[0].cells, moves: window.__bento.moves(), cuts: window.__bento.cuts() }));
check('L35 movable piece relocated on board', JSON.stringify(before.cells) !== JSON.stringify(after.cells) && after.moves === before.moves + 1 && after.cuts === before.cuts);

// --- level 13: sigil rule. The marked cell must land on the fish slot, not just any fill.
await page.evaluate(() => window.__bento.load(13));
await page.waitForTimeout(200);
const sigilInfo = await page.evaluate(() => {
  const b = window.__bento;
  const p = b.pieces()[0];
  return { hasSigil: p.sigils?.length === 1, movable: p.movable, cuts: b.cuts() };
});
check('L13 piece carries a sigil and is fixed', sigilInfo.hasSigil && !sigilInfo.movable);

// solve L13 with the verified solution, then confirm three stars
const sol = (await import('./solutions.json', { with: { type: 'json' } })).default['13'];
const res = await page.evaluate((sol) => {
  const b = window.__bento;
  b.load(13);
  for (const st of sol.steps ?? sol.cuts.map((c) => ({ cut: c, align: [] }))) {
    if (st.align?.length) b.flexCut(st.cut, st.align); else b.cut(st.cut);
  }
  const key = (cells) => cells.map((c) => c.join(',')).sort().join(';');
  const pieces = b.pieces();
  let placedAll = true;
  for (const pl of sol.placements) {
    const hit = pieces.find((p) => key(p.cells) === key(pl.cells));
    if (!hit) { placedAll = false; break; }
    if (!b.place(hit.id, pl.br, pl.bc)) placedAll = false;
  }
  return { solved: b.solved(), cuts: b.cuts(), placedAll };
}, sol);
check('L13 sigil alignment solves with 3-star cut count', res.solved && res.placedAll && res.cuts === sol.steps.length);

console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors');
await browser.close();
process.exit(failed ? 1 : 0);
