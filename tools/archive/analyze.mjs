// Exact difficulty analysis for pattern levels.
// Computes, for every legal first cut, the smallest number of further cuts that still finishes the
// box (up to the level's cut limit), so we know exactly how many openings keep three / two / one
// star reachable. One memoised search covers all openings.
//
//   node tools/analyze.mjs tools/cand.json tools/analyzed.json
// input: [{ name, rows, cols, ingredients, box, par, max }]   output: same + { keep3, keep2, keep1, firsts }
import { readFileSync, writeFileSync } from 'node:fs';
import { applyCut, cellKey, initialPieces } from '../src/game/model.ts';
import { pack } from './solve.mjs';

const [IN, OUT] = process.argv.slice(2);
const levels = JSON.parse(readFileSync(IN, 'utf8'));
const LIMIT = Number(process.env.LIMIT ?? 1e9);
const BUDGET = Number(process.env.BUDGET ?? 240000);

function enumerateCuts(rows, cols) {
  const cuts = [];
  for (let line = 1; line < cols; line++) for (let from = 0; from < rows; from++) for (let to = from + 1; to <= rows; to++) cuts.push({ axis: 'v', line, from, to });
  for (let line = 1; line < rows; line++) for (let from = 0; from < cols; from++) for (let to = from + 1; to <= cols; to++) cuts.push({ axis: 'h', line, from, to });
  return cuts;
}
const sig = (cells) => cells.map((c) => cellKey(c[0], c[1])).sort().join(';');
const stateSig = (pieces) => pieces.map((p) => p.food + ':' + sig(p.cells)).sort().join('||');
class Timeout extends Error {}

export function analyze(level) {
  const cuts = enumerateCuts(level.rows, level.cols);
  const deadline = Date.now() + BUDGET;
  const memo = new Map();
  const visits = { n: 0 };
  /** Fewest further cuts to finish, or Infinity when more than `budget`. */
  const need = (pieces, budget) => {
    if (pack(pieces, level.box)) return 0;
    const k = stateSig(pieces);
    const e = memo.get(k);
    if (e) {
      if (e.exact !== undefined) return e.exact;
      if (e.lb >= budget) return Infinity;
    } else {
      memo.set(k, { lb: -1 });
    }
    if (budget === 0) return Infinity;
    if (++visits.n % 512 === 0 && Date.now() > deadline) throw new Timeout();
    let best = Infinity;
    for (const cut of cuts) {
      const next = applyCut(pieces, cut, { value: 1000 });
      if (!next) continue;
      const v = need(next, budget - 1);
      if (v + 1 < best) best = v + 1;
      if (best === 1) break;
    }
    const entry = memo.get(k);
    if (best <= budget) entry.exact = best;
    else entry.lb = Math.max(entry.lb, budget);
    return best;
  };
  const start = initialPieces(level);
  const min = need(start, level.max);
  if (!Number.isFinite(min)) return { min: null, complete: false };
  let three = 0;
  let two = 0;
  let one = 0;
  let firsts = 0;
  for (const cut of cuts) {
    const next = applyCut(start, cut, { value: 1000 });
    if (!next) continue;
    firsts++;
    const total = 1 + need(next, level.max - 1);
    if (total <= min) three++;
    if (total <= min + 1) two++;
    if (total <= level.max) one++;
  }
  return { min, firsts, keep3: three, keep2: two, keep1: one, complete: true, states: memo.size };
}

const out = [];
for (const level of levels.slice(0, LIMIT)) {
  const t = Date.now();
  try {
    const r = analyze(level);
    out.push({ ...level, ...r });
    console.log(`${level.name ?? ''} par ${level.par} max ${level.max} min ${r.min} first ${r.firsts} keep3 ${r.keep3} keep2 ${r.keep2} keep1 ${r.keep1}${r.complete ? '' : ' INCOMPLETE'} states ${r.states} ${Date.now() - t}ms box ${level.box.join(' ')}`);
  } catch (e) {
    if (!(e instanceof Timeout)) throw e;
    out.push({ ...level, min: null, complete: false });
    console.log(`${level.name ?? ''} TIMEOUT ${Date.now() - t}ms box ${level.box.join(' ')}`);
  }
}
writeFileSync(OUT, JSON.stringify(out, null, 1));
process.exit(0);
