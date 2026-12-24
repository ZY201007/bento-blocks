// Generator for pattern (typed-box) levels.
//
// A box is split into many small regions and stamped with a few foods so that the same food shows up
// in several separated places; ingredient blocks with a little surplus are laid out on a board.
// Nothing here guarantees solvability: the solver decides, and only levels whose true minimum is
// 3-6 cuts are kept, together with a count of how many first cuts still allow each star rating.
//
//   node tools/gen.mjs --count 500 --seed 1 --out tools/gen/out-1.json
import { writeFileSync } from 'node:fs';
import { FOOD_CODE, applyCut, cellKey } from '../src/game/model.ts';
import { forgiveness, solveLevel } from './solve.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : dflt;
};
const COUNT = arg('count', 40);
let seed = arg('seed', 1);
const OUT = process.argv[process.argv.indexOf('--out') + 1];
const BUDGET = Number(process.env.BUDGET ?? 5000);
const FBUDGET = Number(process.env.FBUDGET ?? 8000);

const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const irange = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const range = (n) => Array.from({ length: n }, (_, i) => i);

const FOODS = ['rice', 'salmon', 'tamago', 'nori', 'shrimp', 'cucumber', 'tomato', 'carrot', 'broccoli', 'cheese', 'corn', 'sausage'];
const R = (food, r0, c0, h, w) => ({ food, cells: range(h).flatMap((r) => range(w).map((c) => [r0 + r, c0 + c])) });

/** Split an m x n box into small rectangles. */
function splitBox(m, n, want) {
  let regions = [{ r0: 0, c0: 0, h: m, w: n }];
  for (let t = 0; t < 40 && regions.length < want; t++) {
    const splittable = regions.filter((g) => g.h * g.w >= 2);
    if (!splittable.length) break;
    const g = pick(splittable);
    regions = regions.filter((x) => x !== g);
    if (g.h >= 2 && (g.w < 2 || rnd() < 0.5)) {
      const k = irange(1, g.h - 1);
      regions.push({ r0: g.r0, c0: g.c0, h: k, w: g.w }, { r0: g.r0 + k, c0: g.c0, h: g.h - k, w: g.w });
    } else {
      const k = irange(1, g.w - 1);
      regions.push({ r0: g.r0, c0: g.c0, h: g.h, w: k }, { r0: g.r0, c0: g.c0 + k, h: g.h, w: g.w - k });
    }
  }
  return regions;
}

const touches = (g, h) =>
  (g.r0 < h.r0 + h.h && h.r0 < g.r0 + g.h && (g.c0 === h.c0 + h.w || h.c0 === g.c0 + g.w)) ||
  (g.c0 < h.c0 + h.w && h.c0 < g.c0 + g.w && (g.r0 === h.r0 + h.h || h.r0 === g.r0 + g.h));

/** Typed box plus ingredient blocks (one to three per food, with surplus). */
function genTyped() {
  const big = process.env.BIG === '1';
  const m = big ? pick([4, 5]) : pick([3, 3, 4, 4, 4, 5]);
  const n = big ? pick([4, 5]) : pick([3, 4, 4, 4, 5, 5]);
  const regions = splitBox(m, n, big ? irange(8, 12) : irange(4, 9));
  const foods = [...FOODS].sort(() => rnd() - 0.5).slice(0, pick([2, 2, 3, 3, 3]));
  // aim for a random amount of same-food contact so patterns vary from level to level
  const wantAdj = irange(0, 3);
  let best = null;
  for (let t = 0; t < 12; t++) {
    const assign = regions.map(() => pick(foods));
    let adj = 0;
    regions.forEach((g, i) => regions.forEach((h, j) => j > i && touches(g, h) && assign[i] === assign[j] && adj++));
    if (adj === wantAdj) {
      best = { assign, adj };
      break;
    }
    if (!best || Math.abs(adj - wantAdj) < Math.abs(best.adj - wantAdj)) best = { assign, adj };
  }
  const grid = range(m).map(() => range(n).map(() => '.'));
  regions.forEach((g, i) => {
    for (let r = g.r0; r < g.r0 + g.h; r++) for (let c = g.c0; c < g.c0 + g.w; c++) grid[r][c] = FOOD_CODE[best.assign[i]];
  });
  const box = grid.map((row) => row.join(''));
  const blocks = [];
  for (const f of foods) {
    const need = box.join('').split('').filter((ch) => ch === FOOD_CODE[f]).length;
    let area = 0;
    while (area < need + irange(0, 4)) {
      let h;
      let w;
      do {
        h = pick([1, 2, 2, 3]);
        w = pick([1, 2, 3, 3, 4]);
      } while (h * w < 2 || h * w > 9);
      blocks.push({ food: f, h, w });
      area += h * w;
      if (blocks.length > 5) return null;
    }
  }
  return { box, blocks };
}

/** Pack blocks into rows with optional gaps and border; boards stay small enough for a phone. */
function layout(blocks) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const n = blocks.length;
    const perRow = pick([n, Math.ceil(n / 2)]);
    const rowsOfBlocks = Math.ceil(n / perRow);
    const gap = pick([0, 1]);
    const border = pick([0, 0, 1]);
    const blockH = (r) => Math.max(...blocks.filter((_, i) => Math.floor(i / perRow) === r).map((b) => b.h));
    const blockW = (c) => Math.max(...blocks.filter((_, i) => i % perRow === c).map((b) => b.w));
    const rows = border * 2 + range(rowsOfBlocks).reduce((s, r) => s + blockH(r) + (r ? gap : 0), 0);
    const cols = border * 2 + range(perRow).reduce((s, c) => s + blockW(c) + (c ? gap : 0), 0);
    if (rows > 5 || cols > 6 || rows < 2 || cols < 3) continue;
    const ingredients = [];
    let r0 = border;
    for (let r = 0; r < rowsOfBlocks; r++) {
      let c0 = border;
      for (let c = 0; c < perRow; c++) {
        const i = r * perRow + c;
        if (i >= n) break;
        const b = blocks[i];
        ingredients.push(R(b.food, r0, c0, b.h, b.w));
        c0 += b.w + gap;
      }
      r0 += blockH(r) + gap;
    }
    return { rows, cols, ingredients };
  }
  return null;
}

function crosses(cut, cells) {
  const set = new Set(cells.map(([r, c]) => cellKey(r, c)));
  for (const [r, c] of cells) {
    if (cut.axis === 'v') {
      if (c === cut.line - 1 && r >= cut.from && r < cut.to && set.has(cellKey(r, c + 1))) return true;
    } else if (r === cut.line - 1 && c >= cut.from && c < cut.to && set.has(cellKey(r + 1, c))) return true;
  }
  return false;
}

const results = [];
const why = {};
const drop = (k) => (why[k] = (why[k] ?? 0) + 1);
for (let it = 0; it < COUNT; it++) {
  const g = genTyped();
  if (!g) {
    drop('gen');
    continue;
  }
  const board = layout(g.blocks);
  if (!board) {
    drop('layout');
    continue;
  }
  const base = { ...board, box: g.box };
  let res = solveLevel(base, 6, BUDGET);
  if (res.min === null || res.min < 3) {
    drop('solve1:' + res.min + (res.timeout ? 'T' : ''));
    continue;
  }
  // blocks the optimal solution never cuts may become uncuttable "whole" pieces
  const cutIdx = new Set();
  for (const cut of res.cuts) board.ingredients.forEach((ing, i) => crosses(cut, ing.cells) && cutIdx.add(i));
  const ingredients = board.ingredients.map((ing, i) => (cutIdx.has(i) || rnd() > 0.7 ? ing : { ...ing, whole: true }));
  const level = { ...board, ingredients, box: g.box };
  res = solveLevel(level, 6, 30000);
  if (res.min === null || res.min < 3 || res.min > 6) {
    drop('solve2:' + res.min + (res.timeout ? 'T' : ''));
    continue;
  }
  const par = res.min;
  const f = forgiveness({ ...level, par, max: par + 2 }, FBUDGET);
  results.push({ ...level, par, max: par + 2, sol: res.cuts, keep3: f.three, keep2: f.two, keep1: f.one, firsts: f.total, partial: f.incomplete });
  console.log(`min ${par} first ${f.total} keep3 ${f.three} keep2 ${f.two} keep1 ${f.one}${f.incomplete ? '*' : ''} board ${board.rows}x${board.cols} box ${g.box.join(' ')}`);
}
results.sort((a, b) => b.par - a.par || a.keep3 / a.firsts - b.keep3 / b.firsts);
writeFileSync(OUT, JSON.stringify(results, null, 1));
console.log(`kept ${results.length}`, JSON.stringify(why));
process.exit(0);
