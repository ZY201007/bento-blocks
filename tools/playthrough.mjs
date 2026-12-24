// Playthrough proof: drives every level through the real page API (same code paths as touch input)
// using the solver's minimal solution, and checks the box ends up full with three stars.
// Usage: node tools/playthrough.mjs [baseUrl] [outDir]
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5173';
const outDir = process.argv[3] ?? 'screenshots';
const solutions = JSON.parse(readFileSync(new URL('./solutions.json', import.meta.url), 'utf8'));
import { LEVELS } from '../src/game/levels.ts';
const LEVEL_COUNT = LEVELS.length;

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.addInitScript(() => localStorage.setItem('bento-seen', '1'));
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(base.startsWith('file://') ? `${base}?capture=1` : `${base}/?capture=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__bento?.ready === true);

mkdirSync(outDir, { recursive: true });
let failed = 0;
for (let id = 1; id <= LEVEL_COUNT; id++) {
  const sol = solutions[String(id)];
  // old format has `cuts`; new format has `steps` (each step = cut + optional align)
  const steps = sol.steps ?? sol.cuts.map((cut) => ({ cut, align: [] }));
  const isBlade = !!LEVELS.find((l) => l.id === id)?.blade;
  const result = await page.evaluate(
    ({ id, steps, placements, isBlade }) => {
      const b = window.__bento;
      b.load(id);
      const key = (cells) => cells.map((c) => c.join(',')).sort().join(';');
      const log = [];
      for (const st of steps) {
        // Physically place every movable piece where the solver planned it before this stroke.
        // Classic swipes only cut what physically sits under the line; blade strokes are logical
        // (the window cuts the aligned pieces wherever they rest), so only classic needs moves.
        if (!isBlade && st.place?.length) {
          let pending = st.place.slice();
          const at = (pl) => {
            const q = b.pieces().find((x) => x.id === pl.id);
            if (!q) return null;
            return { r0: Math.min(...q.cells.map((c) => c[0])), c0: Math.min(...q.cells.map((c) => c[1])) };
          };
          pending = pending.filter((pl) => { const q = at(pl); return !q || q.r0 !== pl.r0 || q.c0 !== pl.c0; });
          const stagedIds = new Set();
          for (let guard = 0; guard < 60 && pending.length; guard++) {
            let progressed = false;
            for (let i = pending.length - 1; i >= 0; i--) {
              if (b.moveTo(pending[i].id, pending[i].r0, pending[i].c0)) { pending.splice(i, 1); progressed = true; }
            }
            if (progressed) continue;
            // Cyclic shuffle: stage one piece in free space that does not block any
            // remaining target placement (otherwise the search just oscillates).
            const cellKey = (r, c) => `${r},${c}`;
            const targetCells = new Map();
            for (const pl of pending) {
              const q = b.pieces().find((x) => x.id === pl.id);
              if (!q) continue;
              const br = Math.min(...q.cells.map((c) => c[0]));
              const bc = Math.min(...q.cells.map((c) => c[1]));
              targetCells.set(pl.id, new Set(q.cells.map(([r, c]) => cellKey(pl.r0 + r - br, pl.c0 + c - bc))));
            }
            const blocks = (pl, r, c) => {
              const q = b.pieces().find((x) => x.id === pl.id);
              if (!q) return true;
              const br = Math.min(...q.cells.map((x) => x[0]));
              const bc = Math.min(...q.cells.map((x) => x[1]));
              for (const [dr, dc] of q.cells) {
                const key = cellKey(r + dr - br, c + dc - bc);
                for (const [id, cells] of targetCells) if (id !== pl.id && cells.has(key)) return true;
              }
              return false;
            };
            let staged = false;
            let candidates = pending.filter((pl) => !stagedIds.has(pl.id));
            if (!candidates.length) { stagedIds.clear(); candidates = pending; }
            for (const pl of candidates) {
              let done = false;
              for (let pass = 0; pass < 2 && !done; pass++) {
                for (let r = 8; r >= 0; r--) {
                  for (let c = 0; c <= 10; c++) {
                    if (pass === 0 && blocks(pl, r, c)) continue;
                    if (b.moveTo(pl.id, r, c)) { done = true; staged = true; stagedIds.add(pl.id); break; }
                  }
                  if (done) break;
                }
              }
              if (done) break;
            }
            if (!staged) break;
          }
          if (pending.length) log.push(false);
        }
        // align ids in the solver are the game's own id allocation; remap by id first, then shape.
        if (isBlade) {
          const live = b.pieces();
          const mapped = st.align.map((a) => {
            const p = live.find((q) => q.id === a.id) ?? live[a.id];
            return { id: p ? p.id : a.id, line: a.line, offset: a.offset ?? 0 };
          });
          log.push(b.bladeCutAt(mapped, st.angle ?? 0));
        } else if (st.align?.length) {
          const live = b.pieces();
          const mapped = st.align.map((a) => {
            const p = live.find((q) => q.id === a.id) ?? live[a.id];
            return p ? { id: p.id, line: a.line } : { id: a.id, line: a.line };
          });
          log.push(b.flexCut(st.cut, mapped));
        } else log.push(b.cut(st.cut));
      }
      const pieces = b.pieces();
      const used = new Set();
      for (const pl of placements) {
        // Prefer the exact id (distinct fragments can share a shape); fall back to an unused
        // shape match for older solutions that did not record ids.
        let hit = pl.id != null ? pieces.find((p) => p.id === pl.id && !used.has(p.id)) : null;
        if (!hit) hit = pieces.find((p) => !used.has(p.id) && key(p.cells) === key(pl.cells));
        if (!hit) return { ok: false, why: 'piece not found', log };
        used.add(hit.id);
        log.push(b.place(hit.id, pl.br, pl.bc));
      }
      b.step(0.6);
      return { ok: b.solved(), cuts: b.cuts(), log, cutsApplied: steps.length };
    },
    { id, steps, placements: sol.placements, isBlade },
  );
  const ok = result.ok && result.cuts === steps.length && result.log.every(Boolean);
  if (!ok) failed++;
  console.log(`level ${String(id).padStart(2)}: ${ok ? 'PASS' : 'FAIL'} cuts ${result.cuts} (min ${steps.length}) solved=${result.ok} ${result.why ?? ''} actions=${result.log.join(',')}`);
  if (id === 2 || id === 7 || id === LEVEL_COUNT - 4 || id === LEVEL_COUNT) await page.screenshot({ path: `${outDir}/play-${id}.png` });
}
// pattern rule: a piece may not sit on a cell printed with another food (level 7, box 'rt'/'nr')
const typed = await page.evaluate(() => {
  const b = window.__bento;
  b.load(7);
  const found = b.pieces();
  const tamago = found.find((p) => p.food === 'tamago');
  const rice = found.find((p) => p.food === 'rice');
  // cell (0,0) is printed 'r' (rice); tamago must be rejected, rice accepted
  const wrong = b.place(tamago.id, 0, 0);
  const right = b.place(rice.id, 0, 0);
  return { wrong, right };
});
const typedOk = typed.wrong === false && typed.right === true;
if (!typedOk) failed++;
console.log(`pattern rule (wrong food rejected, right food accepted): ${typedOk ? 'PASS' : 'FAIL'} ${JSON.stringify(typed)}`);
// cut limit: level 6 allows three cuts, a fourth is refused
const cap = await page.evaluate(() => {
  const b = window.__bento;
  b.load(6);
  const log = [];
  log.push(b.cut({ axis: 'v', line: 1, from: 0, to: 1 }));
  log.push(b.cut({ axis: 'v', line: 3, from: 0, to: 1 }));
  log.push(b.cut({ axis: 'v', line: 4, from: 0, to: 1 }));
  log.push(b.cut({ axis: 'v', line: 2, from: 0, to: 1 }));
  return { log, cuts: b.cuts() };
});
const capOk = cap.log.join(',') === 'true,true,true,false' && cap.cuts === 3;
if (!capOk) failed++;
console.log(`cut limit (fourth cut refused): ${capOk ? 'PASS' : 'FAIL'} ${JSON.stringify(cap)}`);
// undo / reset sanity on level 2
const undoOk = await page.evaluate(() => {
  const b = window.__bento;
  b.load(2);
  b.cut({ axis: 'v', line: 1, from: 0, to: 1 });
  const one = b.cuts();
  document.getElementById('btn-undo').click();
  return { one, zero: b.cuts(), pieces: b.pieces().length };
});
console.log(`undo: cuts ${undoOk.one} -> ${undoOk.zero}, pieces ${undoOk.pieces} ${undoOk.zero === 0 && undoOk.pieces === 1 ? 'PASS' : 'FAIL'}`);
if (!(undoOk.zero === 0 && undoOk.pieces === 1)) failed++;
console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors');
await browser.close();
process.exit(failed ? 1 : 0);
