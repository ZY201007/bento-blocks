// Level verifier / par finder for the master edition.
//   - typed box cells (food codes), sigil cells (uppercase codes) and whole pieces
//   - movable pieces: a cut segment can split them at ANY internal grid line, because the
//     player can reposition them freely on the board before cutting (moving is free)
//
//   npm run solve                 verify every level, write tools/solutions.json
//   node tools/solve.mjs --cand X  evaluate candidate levels exported as CANDS from file X
//
// Search: iterative deepening over cuts (each cut is one step), exact packing at the leaves.
// A cut chooses an axis/line/segment plus, for every movable piece, which internal line to cut
// at (or skip). That models "move then cut" without enumerating physical board positions.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { LEVELS } from '../src/game/levels.ts';
import { applyCut, bbox, bladeSplit, bladeVariants, boxCells, boxFoodAt, boxSigilAt, cellKey, initialPieces, makePiece, sigilsFit } from '../src/game/model.ts';

function enumerateCuts(rows, cols) {
  const cuts = [];
  for (let line = 1; line < cols; line++) {
    for (let from = 0; from < rows; from++) {
      for (let to = from + 1; to <= rows; to++) cuts.push({ axis: 'v', line, from, to });
    }
  }
  for (let line = 1; line < rows; line++) {
    for (let from = 0; from < cols; from++) {
      for (let to = from + 1; to <= cols; to++) cuts.push({ axis: 'h', line, from, to });
    }
  }
  return cuts;
}

const sig = (cells) => cells.map((c) => cellKey(c[0], c[1])).sort().join(';');
/** Movable pieces are position-independent (they can be dragged anywhere), so normalise them. */
const normSig = (cells) => {
  const minR = Math.min(...cells.map((c) => c[0]));
  const minC = Math.min(...cells.map((c) => c[1]));
  return sig(cells.map(([r, c]) => [r - minR, c - minC]));
};
const stateSig = (pieces, includeLinks = false) =>
  pieces
    .map((p) => {
      const norm = p.movable && !p.whole;
      const minR = Math.min(...p.cells.map((c) => c[0]));
      const minC = Math.min(...p.cells.map((c) => c[1]));
      const cells = norm ? normSig(p.cells) : sig(p.cells);
      // Link connectivity matters ONLY on blade chapters: a short blade can sever part of a
      // piece while it stays in one cell-group. Classic levels keep the cheaper shape-only key.
      const links = includeLinks
        ? (p.links ?? [])
            .map((l) =>
              l
                .split('|')
                .map((k) => {
                  const [r, c] = k.split(',').map(Number);
                  return norm ? cellKey(r - minR, c - minC) : cellKey(r, c);
                })
                .sort()
                .join('|'),
            )
            .sort()
            .join(';')
        : '';
      const marks = (p.sigils ?? [])
        .map((s) =>
          norm ? s.code + '@' + cellKey(s.at[0] - minR, s.at[1] - minC) : s.code + '@' + cellKey(s.at[0], s.at[1]),
        )
        .join(',');
      return `${p.food}:${cells}:${links}:${p.movable ? 'M' : ''}:${marks}`;
    })
    .sort()
    .join('||');

/** Connected components of local cells after removing links that cross internal line k. */
function splitLocal(local, axis, k) {
  const set = new Set(local.map(([r, c]) => cellKey(r, c)));
  const edges = [];
  for (const [r, c] of local) {
    // keep every adjacency except the one crossing the cut line k
    const cutHere = axis === 'v' ? c === k - 1 : r === k - 1;
    if (set.has(cellKey(r, c + 1)) && !(axis === 'v' && cutHere)) edges.push([cellKey(r, c), cellKey(r, c + 1)]);
    if (set.has(cellKey(r + 1, c)) && !(axis === 'h' && cutHere)) edges.push([cellKey(r, c), cellKey(r + 1, c)]);
  }
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    let cur = x;
    while (parent.get(cur) !== cur) {
      const n = parent.get(cur);
      parent.set(cur, root);
      cur = n;
    }
    return root;
  };
  for (const [a, b] of edges) parent.set(find(a), find(b));
  const groups = new Map();
  for (const [r, c] of local) {
    const root = find(cellKey(r, c));
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push([r, c]);
  }
  return [...groups.values()];
}

/** Options for a movable piece under one cut axis: null (skip) or an internal line index. */
function movableOptions(piece, axis) {
  const b = bbox(piece.cells);
  const span = axis === 'v' ? b.maxC - b.minC + 1 : b.maxR - b.minR + 1;
  const out = [null];
  for (let k = 1; k < span; k++) out.push(k);
  return out;
}

/** Shift a piece onto local coordinates (min row/col = 0), carrying links and sigils along. */
function normalizePiece(p) {
  const minR = Math.min(...p.cells.map((c) => c[0]));
  const minC = Math.min(...p.cells.map((c) => c[1]));
  if (minR === 0 && minC === 0) return p;
  const sh = (r, c) => cellKey(r - minR, c - minC);
  return {
    ...p,
    cells: p.cells.map(([r, c]) => [r - minR, c - minC]),
    links: p.links.map((l) => l.split('|').map((k) => { const [r, c] = k.split(',').map(Number); return sh(r, c); }).join('|')),
    sigils: p.sigils?.map((s) => ({ at: [s.at[0] - minR, s.at[1] - minC], code: s.code })),
  };
}

/**
 * Physical placements of one piece that put an internal line under the fixed blade and sever at
 * least one link. Unlike the old position-independent model, each option carries the piece's
 * real board top-left (r0, c0) so simultaneous strokes can be checked for overlap.
 */
function bladePlacements(piece, blade, rows, cols) {
  if (piece.whole) return [];
  const b = bbox(piece.cells);
  const h = b.maxR - b.minR + 1;
  const w = b.maxC - b.minC + 1;
  const win = blade.to - blade.from;
  const out = [];
  const probe = { value: -1 };
  if (blade.axis === 'v') {
    for (let k = 1; k < w; k++) {
      const baseC = blade.line - k;
      if (baseC < 0 || baseC + w > cols) continue;
      for (let r0 = 0; r0 + h <= rows; r0++) {
        const offset = blade.from - r0;
        const frags = bladeSplit(piece, 'v', k, offset, win, { ...probe });
        const partial = frags.length === 1 && frags[0].links.length !== piece.links.length;
        if (frags.length > 1 || partial) out.push({ r0, c0: baseC, line: k, offset });
      }
    }
  } else {
    for (let k = 1; k < h; k++) {
      const baseR = blade.line - k;
      if (baseR < 0 || baseR + h > rows) continue;
      for (let c0 = 0; c0 + w <= cols; c0++) {
        const offset = blade.from - c0;
        const frags = bladeSplit(piece, 'h', k, offset, win, { ...probe });
        const partial = frags.length === 1 && frags[0].links.length !== piece.links.length;
        if (frags.length > 1 || partial) out.push({ r0: baseR, c0, line: k, offset });
      }
    }
  }
  return out;
}

/** Would a piece parked with top-left (r0, c0) lose a link to the blade's fixed segment? */
function bladeCrosses(piece, r0, c0, blade) {
  for (const l of piece.links) {
    const [a, b] = l.split('|').map((s) => s.split(',').map(Number));
    const a2 = [a[0] + r0, a[1] + c0];
    const b2 = [b[0] + r0, b[1] + c0];
    if (blade.axis === 'v') {
      if (a2[0] === b2[0] && Math.min(a2[1], b2[1]) === blade.line - 1 && a2[0] >= blade.from && a2[0] < blade.to) return true;
    } else if (a2[1] === b2[1] && Math.min(a2[0], b2[0]) === blade.line - 1 && a2[1] >= blade.from && a2[1] < blade.to) return true;
  }
  return false;
}

/** Can these pieces be parked on the board without overlap, without touching the blade segment? */
function canPark(pieces, occupied, rows, cols, blade) {
  const used = new Set(occupied);
  const pos = [];
  const dfs = (i) => {
    if (i === pieces.length) return true;
    const p = pieces[i];
    const b = bbox(p.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    for (let r0 = 0; r0 + h <= rows; r0++) {
      for (let c0 = 0; c0 + w <= cols; c0++) {
        if (bladeCrosses(p, r0, c0, blade)) continue;
        let ok = true;
        const keys = [];
        for (const [r, c] of p.cells) {
          const key = cellKey(r + r0, c + c0);
          if (used.has(key)) { ok = false; break; }
          keys.push(key);
        }
        if (!ok) continue;
        for (const key of keys) used.add(key);
        pos.push({ piece: p, r0: r0 + b.minR, c0: c0 + b.minC });
        if (dfs(i + 1)) return true;
        pos.pop();
        for (const key of keys) used.delete(key);
      }
    }
    return false;
  };
  return dfs(0) ? [...pos] : null;
}

/** Applies a cut where movable pieces split at their chosen internal line (position-independent). */
function applyFlexible(pieces, cut, plans, nextId) {
  const out = [];
  let changed = false;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.movable && !p.whole) {
      const k = plans[i];
      if (k == null) {
        out.push(p);
        continue;
      }
      changed = true;
      const b = bbox(p.cells);
      const local = p.cells.map(([r, c]) => [r - b.minR, c - b.minC]);
      for (const comp of splitLocal(local, cut.axis, k)) {
        const sg = p.sigils
          ?.filter((s) => {
            const lr = s.at[0] - b.minR;
            const lc = s.at[1] - b.minC;
            return comp.some(([r, c]) => r === lr && c === lc);
          })
          .map((s) => ({ at: [s.at[0] - b.minR, s.at[1] - b.minC], code: s.code }));
        // The next stroke's line is relative to this new fragment's bounding
        // box, not its parent's. Shift links and emblem cells together.
        out.push(normalizePiece(makePiece(nextId.value++, p.food, comp, false, true, sg)));
      }
      continue;
    }
    const kept = p.links.filter((l) => {
      const [[r1, c1], [r2, c2]] = l.split('|').map((s) => s.split(',').map(Number));
      if (cut.axis === 'v') return !(r1 === r2 && Math.min(c1, c2) === cut.line - 1 && r1 >= cut.from && r1 < cut.to);
      return !(c1 === c2 && Math.min(r1, r2) === cut.line - 1 && c1 >= cut.from && c1 < cut.to);
    });
    if (kept.length === p.links.length) {
      out.push(p);
      continue;
    }
    changed = true;
    const res = applyCut([p], cut, nextId);
    out.push(...res);
  }
  return changed ? out : null;
}

/** Exact packing with food patterns and sigils: returns placements covering every open cell, or null. */
export function pack(pieces, box) {
  const open = boxCells(box);
  const used = new Set();
  const free = new Set(open.map(([r, c]) => cellKey(r, c)));
  const out = [];
  const dfs = () => {
    if (free.size === 0) return true;
    const first = open.find(([r, c]) => free.has(cellKey(r, c)));
    if (!first) return false;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (used.has(i)) continue;
      const b = bbox(p.cells);
      for (const [r, c] of p.cells) {
        const br = first[0] - (r - b.minR);
        const bc = first[1] - (c - b.minC);
        const place = (rr, cc) => [br + rr - b.minR, bc + cc - b.minC];
        let ok = true;
        for (const [rr, cc] of p.cells) {
          const [x, y] = place(rr, cc);
          const key = cellKey(x, y);
          const needFood = boxFoodAt(box, x, y);
          if (!free.has(key) || (needFood && needFood !== p.food)) {
            ok = false;
            break;
          }
        }
        // Whole-emblem atomic match (same rule the game enforces): every cell of an emblem
        // must sit on one fragment and land on its full target region in the box.
        if (ok && !sigilsFit(p, box, br, bc)) ok = false;
        if (!ok) continue;
        for (const [rr, cc] of p.cells) {
          const [x, y] = place(rr, cc);
          free.delete(cellKey(x, y));
        }
        used.add(i);
        out.push({ id: p.id, cells: p.cells, br, bc });
        if (dfs()) return true;
        out.pop();
        used.delete(i);
        for (const [rr, cc] of p.cells) {
          const [x, y] = place(rr, cc);
          free.add(cellKey(x, y));
        }
      }
    }
    return false;
  };
  return dfs() ? out : null;
}

class Timeout extends Error {}

/**
 * Cuts that cannot change any piece are skipped. This matters on the enlarged boards: most of
 * the empty storage area produces cut segments that split nothing, and enumerating them would
 * multiply the search tree without adding a single state.
 */
function relevantCuts(pieces, cuts) {
  const crosses = (link, cut) => {
    const [[r1, c1], [r2, c2]] = link.split('|').map((s) => s.split(',').map(Number));
    if (cut.axis === 'v') return r1 === r2 && Math.min(c1, c2) === cut.line - 1 && r1 >= cut.from && r1 < cut.to;
    return c1 === c2 && Math.min(r1, r2) === cut.line - 1 && c1 >= cut.from && c1 < cut.to;
  };
  return cuts.filter((cut) => {
    for (const p of pieces) {
      if (p.whole) continue;
      // A movable piece can be slid so that any of its internal lines meets the knife.
      if (p.movable) {
        const b = bbox(p.cells);
        const span = cut.axis === 'v' ? b.maxC - b.minC + 1 : b.maxR - b.minR + 1;
        if (span > 1) return true;
      } else if (p.links.some((l) => crosses(l, cut))) return true;
    }
    return false;
  });
}

/**
 * Classic levels are cut by a free swipe that must start on an EMPTY board cell and slices the
 * ingredient all the way across: a stroke can never sever only part of a piece's links along the
 * line (that "half cut" carving is what the U/H-shaped emblem levels wrongly relied on).
 * Returns false when the cut would partially slice any side of a stationary piece.
 */
function cleanCut(pieces, cut) {
  const inside = (idx) => idx >= cut.from && idx < cut.to;
  for (const p of pieces) {
    if (p.whole || p.movable) continue;
    let crossed = 0;
    let severed = 0;
    for (const l of p.links) {
      const [[r1, c1], [r2, c2]] = l.split('|').map((s) => s.split(',').map(Number));
      let sameLine = false;
      let idx = 0;
      if (cut.axis === 'v') {
        sameLine = r1 === r2 && Math.min(c1, c2) === cut.line - 1;
        idx = r1;
      } else {
        sameLine = c1 === c2 && Math.min(r1, r2) === cut.line - 1;
        idx = c1;
      }
      if (!sameLine) continue;
      crossed++;
      if (inside(idx)) severed++;
    }
    if (severed > 0 && severed < crossed) return false;
  }
  return true;
}

/**
 * A classic cut is a pointer drag that has to START on an empty spot (outside any piece) and
 * move mostly perpendicular to the cut line. This rules out "carving" a short segment that
 * begins in the middle of an ingredient's side: e.g. slicing only the bottom row of a 3x3
 * block while the cells above that boundary along the same line are occupied.
 * Approximates cutFrom() in src/main.ts: the start point sits within half a cell of either end
 * boundary of the segment and within half a cell of the cut line.
 */
function drawableCut(pieces, cut, rows, cols) {
  if (pieces.some((p) => p.movable)) return true; // movable pieces are repositioned freely
  const occ = new Set();
  for (const p of pieces) for (const [r, c] of p.cells) occ.add(cellKey(r, c));
  const free = (px, pz) => {
    if (Math.abs(px) > cols / 2 + 0.49 || Math.abs(pz) > rows / 2 + 0.74) return false;
    const cc = Math.floor(px + cols / 2);
    const rr = Math.floor(pz + rows / 2);
    return !occ.has(cellKey(rr, cc));
  };
  const samples = [-0.4, -0.2, 0.2, 0.4];
  if (cut.axis === 'v') {
    const xL = cut.line - cols / 2; // cell-unit x of the vertical grid line
    for (const zb of [cut.from - rows / 2, cut.to - rows / 2]) {
      for (const s of samples) {
        if (free(xL - 0.05, zb + s) || free(xL + 0.05, zb + s)) return true;
      }
    }
    return false;
  }
  const zL = cut.line - rows / 2;
  for (const xb of [cut.from - cols / 2, cut.to - cols / 2]) {
    for (const s of samples) {
      if (free(xb + s, zL - 0.05) || free(xb + s, zL + 0.05)) return true;
    }
  }
  return false;
}

/**
 * Line choices for one movable piece cut by a classic swipe `cut`: the piece's internal line k
 * lands on cut.line with its first cell at base = cut.line - k inside the board. Perpendicular
 * placement is checked later when all chosen pieces are packed into the swiped stretch.
 */
function classicLineOptions(piece, cut, rows, cols) {
  const b = bbox(piece.cells);
  const h = b.maxR - b.minR + 1;
  const w = b.maxC - b.minC + 1;
  const out = [];
  if (cut.axis === 'v') {
    for (let k = 1; k < w; k++) {
      const crossesLink = piece.links.some((l) => {
        const [a, c] = l.split('|').map((s) => s.split(',').map(Number));
        return a[0] === c[0] && Math.min(a[1], c[1]) === k - 1;
      });
      if (!crossesLink) continue;
      const baseC = cut.line - k;
      if (baseC < 0 || baseC + w > cols) continue;
      if (cut.to - cut.from < h) continue;
      out.push({ line: k, baseR: null, baseC });
    }
  } else {
    for (let k = 1; k < h; k++) {
      const crossesLink = piece.links.some((l) => {
        const [a, c] = l.split('|').map((s) => s.split(',').map(Number));
        return a[1] === c[1] && Math.min(a[0], c[0]) === k - 1;
      });
      if (!crossesLink) continue;
      const baseR = cut.line - k;
      if (baseR < 0 || baseR + h > rows) continue;
      if (cut.to - cut.from < w) continue;
      out.push({ line: k, baseR, baseC: null });
    }
  }
  return out;
}

/** Pack the aligned movable pieces into the swiped stretch without touching fixed cells. */
function packAligned(chosen, fixedOcc, rows, cols, cut) {
  const used = new Set(fixedOcc);
  const placed = [];
  const pos = [];
  const dfs = (i) => {
    if (i === chosen.length) return true;
    const { piece: p, opt } = chosen[i];
    const b = bbox(p.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    if (cut.axis === 'v') {
      for (let r0 = Math.max(0, cut.from); r0 <= Math.min(rows - h, cut.to - h); r0++) {
        const keys = [];
        let ok = true;
        for (const [r, c] of p.cells) {
          const key = cellKey(r + r0, c + opt.baseC);
          if (used.has(key)) { ok = false; break; }
          keys.push(key);
        }
        if (!ok) continue;
        for (const key of keys) used.add(key);
        placed.push(keys);
        pos.push({ piece: p, r0: r0 + b.minR, c0: opt.baseC + b.minC });
        if (dfs(i + 1)) return true;
        pos.pop();
        placed.pop();
        for (const key of keys) used.delete(key);
      }
    } else {
      for (let c0 = Math.max(0, cut.from); c0 <= Math.min(cols - w, cut.to - w); c0++) {
        const keys = [];
        let ok = true;
        for (const [r, c] of p.cells) {
          const key = cellKey(r + opt.baseR, c + c0);
          if (used.has(key)) { ok = false; break; }
          keys.push(key);
        }
        if (!ok) continue;
        for (const key of keys) used.add(key);
        placed.push(keys);
        pos.push({ piece: p, r0: opt.baseR + b.minR, c0: c0 + b.minC });
        if (dfs(i + 1)) return true;
        pos.pop();
        placed.pop();
        for (const key of keys) used.delete(key);
      }
    }
    return false;
  };
  if (!dfs(0)) return null;
  const occ = new Set(fixedOcc);
  for (const keys of placed) for (const key of keys) occ.add(key);
  return { occ, pos: [...pos] };
}

/** Would a piece parked with top-left (r0, c0) be sliced by the classic swipe `cut`? */
function cutCrosses(piece, r0, c0, cut) {
  for (const l of piece.links) {
    const [a, b] = l.split('|').map((s) => s.split(',').map(Number));
    const a2 = [a[0] + r0, a[1] + c0];
    const b2 = [b[0] + r0, b[1] + c0];
    if (cut.axis === 'v') {
      if (a2[0] === b2[0] && Math.min(a2[1], b2[1]) === cut.line - 1 && a2[0] >= cut.from && a2[0] < cut.to) return true;
    } else if (a2[1] === b2[1] && Math.min(a2[0], b2[0]) === cut.line - 1 && a2[1] >= cut.from && a2[1] < cut.to) return true;
  }
  return false;
}

/** Can these movable pieces be parked on the board clear of the swipe (and each other)? */
function canParkClassic(pieces, occupied, rows, cols, cut) {
  const used = new Set(occupied);
  const pos = [];
  const dfs = (i) => {
    if (i === pieces.length) return true;
    const p = pieces[i];
    const b = bbox(p.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    for (let r0 = 0; r0 + h <= rows; r0++) {
      for (let c0 = 0; c0 + w <= cols; c0++) {
        if (cutCrosses(p, r0, c0, cut)) continue;
        const keys = [];
        let ok = true;
        for (const [r, c] of p.cells) {
          const key = cellKey(r + r0, c + c0);
          if (used.has(key)) { ok = false; break; }
          keys.push(key);
        }
        if (!ok) continue;
        for (const key of keys) used.add(key);
        pos.push({ piece: p, r0: r0 + b.minR, c0: c0 + b.minC });
        if (dfs(i + 1)) return true;
        pos.pop();
        for (const key of keys) used.delete(key);
      }
    }
    return false;
  };
  return dfs(0) ? [...pos] : null;
}

/** Can `pieces` be packed after at most `depth` more cuts? Returns placements or null. */
function search(pieces, box, cuts, depth, seen, path, deadline, nextId, includeLinks = false, rows = 0, cols = 0) {
  const placements = pack(pieces, box);
  if (placements) return placements;
  if (depth === 0) return null;
  const k = stateSig(pieces, includeLinks);
  if ((seen.get(k) ?? -1) >= depth) return null;
  seen.set(k, depth);
  if (Date.now() > deadline) throw new Timeout();
  const movableIdx = pieces.map((p, i) => (p.movable && !p.whole ? i : -1)).filter((i) => i >= 0);
  const fixedOcc = new Set();
  pieces.forEach((p, i) => {
    if (movableIdx.includes(i)) return;
    for (const [r, c] of p.cells) fixedOcc.add(cellKey(r, c));
  });
  for (const cut of relevantCuts(pieces, cuts)) {
    if (!cleanCut(pieces, cut)) continue;
    if (!drawableCut(pieces, cut, rows, cols)) continue;
    const opts = movableIdx.map((i) => classicLineOptions(pieces[i], cut, rows, cols));
    if (movableIdx.length === 0) {
      const localId = { value: nextId.value };
      const next = applyFlexible(pieces, cut, [], localId);
      if (!next) continue;
      path.push({ cut, align: [] });
      const res = search(next, box, cuts, depth - 1, seen, path, deadline, localId, includeLinks, rows, cols);
      if (res) return res;
      path.pop();
      continue;
    }
    const plans = new Array(pieces.length).fill(null);
    const tryAll = (j) => {
      if (j === movableIdx.length) {
        const chosen = [];
        for (let jj = 0; jj < movableIdx.length; jj++) {
          const idx = movableIdx[jj];
          if (plans[idx]) chosen.push({ piece: pieces[idx], opt: plans[idx] });
        }
        if (chosen.length === 0) return null;
        // Aligned pieces must physically fit inside the swiped stretch; skipped ones park away.
        const packed = packAligned(chosen, fixedOcc, rows, cols, cut);
        if (!packed) return null;
        const skipped = movableIdx.filter((i) => !plans[i]).map((i) => pieces[i]);
        const parked = canParkClassic(skipped, packed.occ, rows, cols, cut);
        if (!parked) return null;
        const localId = { value: nextId.value };
        const next = applyFlexible(pieces, cut, plans.map((pl) => (pl ? pl.line : null)), localId);
        if (!next) return null;
        // Physical playback: every movable piece starts this stroke at the recorded top-left.
        const place = [...packed.pos, ...parked].map(({ piece, r0, c0 }) => ({ id: piece.id, r0, c0 }));
        path.push({ cut, align: movableIdx.map((i) => (plans[i] ? { id: pieces[i].id, line: plans[i].line } : null)).filter(Boolean), place });
        const res = search(next, box, cuts, depth - 1, seen, path, deadline, localId, includeLinks, rows, cols);
        if (res) return res;
        path.pop();
        return null;
      }
      const idx = movableIdx[j];
      plans[idx] = null;
      let r = tryAll(j + 1);
      if (r) return r;
      for (const o of opts[j]) {
        plans[idx] = o;
        r = tryAll(j + 1);
        plans[idx] = null;
        if (r) return r;
      }
      return null;
    };
    const res = tryAll(0);
    if (res) return res;
  }
  return null;
}

/**
 * Search for blade chapters. Pieces are movable, but a real stroke only cuts the pieces the
 * player actually slides under the fixed window: simultaneous cuts must not overlap each other
 * on the board, and every skipped piece must still have a parking spot clear of the blade.
 */
function searchBlade(pieces, box, blades, boardRows, boardCols, depth, seen, path, deadline, nextId) {
  const placements = pack(pieces, box);
  if (placements) return placements;
  if (depth === 0) return null;
  const k = stateSig(pieces, true);
  if ((seen.get(k) ?? -1) >= depth) return null;
  seen.set(k, depth);
  if (Date.now() > deadline) throw new Timeout();
  for (let angle = 0; angle < blades.length; angle++) {
    const blade = blades[angle];
    const win = blade.to - blade.from;
    const opts = pieces.map((p) => (p.movable && !p.whole ? bladePlacements(p, blade, boardRows, boardCols) : []));
    if (opts.every((o) => o.length === 0)) continue;
    const plans = new Array(pieces.length).fill(null);
    const occupied = new Set();
    const tryAll = (i, changed) => {
      if (i === pieces.length) {
        if (!changed) return null;
        const skipped = [];
        for (let j = 0; j < pieces.length; j++) if (!plans[j]) skipped.push(pieces[j]);
        const parked = canPark(skipped, occupied, boardRows, boardCols, blade);
        if (!parked) return null;
        const parkedPos = new Map(parked.map(({ piece, r0, c0 }) => [piece.id, { r0, c0 }]));
        const localId = { value: nextId.value };
        const next = [];
        for (let j = 0; j < pieces.length; j++) {
          const p = pieces[j];
          const plan = plans[j];
          if (plan) {
            const frags = bladeSplit(p, blade.axis, plan.line, plan.offset, win, localId);
            next.push(...frags.map(normalizePiece));
          } else next.push(p);
        }
        path.push({
          cut: { axis: blade.axis, line: blade.line, from: blade.from, to: blade.to },
          angle,
          align: plans
            .map((pl, j) => (pl ? { id: pieces[j].id, line: pl.line, offset: pl.offset } : null))
            .filter(Boolean),
          place: pieces
            .map((p, j) => {
              const at = plans[j] ? { r0: plans[j].r0, c0: plans[j].c0 } : parkedPos.get(p.id);
              return at ? { id: p.id, r0: at.r0, c0: at.c0 } : null;
            })
            .filter(Boolean),
        });
        const res = searchBlade(next, box, blades, boardRows, boardCols, depth - 1, seen, path, deadline, localId);
        if (res) return res;
        path.pop();
        return null;
      }
      // Option 1: park this piece away from the blade this stroke.
      plans[i] = null;
      let r = tryAll(i + 1, changed);
      if (r) return r;
      // Option 2: slide it under the window at one of its valid placements.
      for (const o of opts[i]) {
        const keys = [];
        let ok = true;
        for (const [r0, c0] of pieces[i].cells) {
          const key = cellKey(r0 + o.r0, c0 + o.c0);
          if (occupied.has(key)) { ok = false; break; }
          keys.push(key);
        }
        if (!ok) continue;
        for (const key of keys) occupied.add(key);
        plans[i] = o;
        r = tryAll(i + 1, true);
        plans[i] = null;
        for (const key of keys) occupied.delete(key);
        if (r) return r;
      }
      return null;
    };
    const res = tryAll(0, false);
    if (res) return res;
  }
  return null;
}

export function solveLevel(level, maxDepth, budgetMs = 120000) {
  // Movable pieces are position-independent: keep them normalised (min row/col = 0).
  const start = initialPieces(level).map((p) => (p.movable ? normalizePiece(p) : p));
  const deadline = Date.now() + budgetMs;
  // A multi-cell emblem may need several partial strokes before it detaches: cutting one link
  // while the cells stay connected must be a distinct search state. Include link topology in
  // the dedup key for those levels (blade levels already do this in searchBlade).
  const codeCounts = new Map();
  for (const ing of level.ingredients)
    for (const s of ing.sigils ?? []) codeCounts.set(s.code, (codeCounts.get(s.code) ?? 0) + 1);
  const multiEmblem = [...codeCounts.values()].some((n) => n > 1);
  for (let d = 0; d <= maxDepth; d++) {
    const path = [];
    const seen = new Map();
    try {
      // Mirror the game's id allocation (initialPieces.length + 1) so playback ids match live ids.
      const res = level.blade
        ? searchBlade(start, level.box, bladeVariants(level.blade), level.rows, level.cols, d, seen, path, deadline, { value: start.length + 1 })
        : search(start, level.box, enumerateCuts(level.rows, level.cols), d, seen, path, deadline, { value: start.length + 1 }, multiEmblem, level.rows, level.cols);
      if (res) return { min: d, steps: [...path], placements: res.map((p) => ({ id: p.id, cells: p.cells, br: p.br, bc: p.bc })) };
    } catch (e) {
      if (e instanceof Timeout) return { min: null, timeout: true };
      throw e;
    }
  }
  return { min: null };
}

const fmtCut = (c) => `${c.axis}${c.line}[${c.from}-${c.to}]`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ci = process.argv.indexOf('--cand');
  let levels;
  if (ci >= 0) {
    levels = Object.entries((await import(pathToFileURL(process.argv[ci + 1]).href)).CANDS).map(([name, lv]) => ({ par: 0, hint: '', ...lv, name }));
  } else {
    levels = LEVELS;
  }
  const maxDepth = Number(process.env.MAX_DEPTH ?? 7);
  let bad = 0;
  const solutions = {};
  for (const level of levels) {
    const t = Date.now();
    const open = boxCells(level.box).length;
    const total = level.ingredients.reduce((s, i) => s + i.cells.length, 0);
    const occupied = new Set();
    let layoutOk = true;
    for (const ing of level.ingredients) {
      for (const [r, c] of ing.cells) {
        if (r < 0 || c < 0 || r >= level.rows || c >= level.cols || occupied.has(cellKey(r, c))) layoutOk = false;
        occupied.add(cellKey(r, c));
      }
      for (const s of ing.sigils ?? []) {
        if (!ing.cells.some(([r, c]) => r === s.at[0] && c === s.at[1])) layoutOk = false;
      }
    }
    if (!level.box.every((row) => row.length === level.box[0].length)) layoutOk = false;
    const res = solveLevel(level, maxDepth, ci >= 0 ? Number(process.env.BUDGET ?? 15000) : 120000);
    const ms = Date.now() - t;
    let line = `#${String(level.id ?? '').padStart(2)} ${String(level.name).padEnd(8, '　')} board ${level.rows}x${level.cols} cells ${total} open ${open} layout ${layoutOk ? 'ok' : 'BAD'} min ${res.min} par ${level.par} max ${level.max ?? '-'} ${ms}ms`;
    if (res.steps) line += ` | ${res.steps.map((s) => (s.angle ? '@R' : '') + fmtCut(s.cut) + (s.align.length ? '{' + s.align.map((a) => a.id + '→' + a.line).join(',') + '}' : '')).join(' ')}`;
    let flag = 'ok';
    if (ci < 0) {
      flag = res.min === null ? 'UNSOLVABLE' : res.min > level.par ? 'PAR TOO LOW' : res.min < level.par ? 'par could be lower' : level.max !== undefined && level.max < res.min + 1 ? 'MAX TOO LOW' : 'ok';
      if (flag !== 'ok') bad++;
      if (res.min !== null) solutions[String(level.id)] = { steps: res.steps, placements: res.placements };
      line += ` ${flag}`;
    }
    console.log(line);
  }
  if (ci < 0) writeFileSync(new URL('./solutions.json', import.meta.url), JSON.stringify(solutions, null, 1));
  process.exit(bad ? 1 : 0);
}
