// Pure puzzle model: pieces on a cutting board, straight cuts, packing into a bento box.
// Cells are [row, col] on the board grid. Cuts only run along the grid lines between cells.
export type Cell = [number, number];

/** A distinctive pattern printed on one cell of an ingredient (e.g. a star on one corner). */
export interface Sigil {
  /** Board cell that carries the mark. */
  at: Cell;
  /** Uppercase letter A-Z: the same code is printed on the matching box cell. */
  code: string;
}

export interface IngredientDef {
  food: string;
  cells: Cell[];
  /** Tied with a string: can never be cut, must be used whole. */
  whole?: boolean;
  /** May be dragged to another spot on the board (never into the box) before further cuts. */
  movable?: boolean;
  /** Patterns that travel with the fragment containing their cell after a cut. */
  sigils?: Sigil[];
}

/** One-letter code per food, used to print food patterns on box cells. */
export const FOOD_CODE: Record<string, string> = {
  rice: 'r',
  salmon: 's',
  tamago: 't',
  nori: 'n',
  shrimp: 'h',
  cucumber: 'c',
  tomato: 'm',
  carrot: 'a',
  broccoli: 'b',
  cheese: 'e',
  corn: 'o',
  sausage: 'g',
  fishcake: 'f',
};

const FOOD_BY_CODE: Record<string, string> = Object.fromEntries(Object.entries(FOOD_CODE).map(([f, c]) => [c, f]));

/** Inverse of FOOD_CODE. */
export function foodFromCode(code: string): string {
  return FOOD_BY_CODE[code] ?? code;
}

export interface LevelDef {
  id: number;
  chapter: number;
  name: string;
  rows: number;
  cols: number;
  ingredients: IngredientDef[];
  /**
   * Rows of characters: '.' open cell (any food), '#' blocked (divider),
   * a food code (FOOD_CODE): only that food may be placed there,
   * or an uppercase letter A-Z: only the fragment carrying that sigil may go there,
   * with the mark cell landing exactly on that box cell.
   */
  box: string[];
  /** Verified minimum number of cuts. Moves are free. */
  par: number;
  /** Hard cut limit. Unlimited when omitted. */
  max?: number;
  hint: string;
  /**
   * When present, the knife is fixed to this short blade window and every board ingredient may
   * be dragged anywhere (moving stays free). Levels without a blade keep the classic free-draw
   * knife and only explicitly `movable` ingredients can be repositioned.
   */
  blade?: Blade;
}

export interface Piece {
  id: number;
  food: string;
  cells: Cell[];
  /** Remaining adjacencies inside the piece, as "r,c|r,c". Empty for whole (uncuttable) pieces. */
  links: string[];
  whole?: boolean;
  movable?: boolean;
  sigils?: Sigil[];
}

export interface Cut {
  /** 'v': line between two columns. 'h': line between two rows. */
  axis: 'h' | 'v';
  /** Grid line index, 1..n-1. */
  line: number;
  /** Inclusive start of the segment, in cells. */
  from: number;
  /** Exclusive end of the segment, in cells. */
  to: number;
}

/** One concrete knife placement: a grid line plus the short sweep window along it. */
export interface BladeSpec {
  axis: 'h' | 'v';
  /** Fixed grid line index, 1..n-1. */
  line: number;
  /** Inclusive start of the sweep window, in cells. */
  from: number;
  /** Exclusive end of the sweep window, in cells (to-from is 2 or 3). */
  to: number;
}

/**
 * A fixed blade: the knife cannot be drawn freely. It is bolted at one grid line and can only
 * sweep a short window (2-3 cells) along the perpendicular axis. The player repositions freely
 * movable ingredients under the window, then triggers the cut. This turns the puzzle into
 * "arrange to fit the blade" rather than "draw any cut you like".
 *
 * When `rotateTo` is present the whole rig can be swung 90 degrees before a stroke, giving the
 * player two distinct fixed windows to choose from. Rotating is free (like moving); only the
 * stroke counts toward par.
 */
export interface Blade extends BladeSpec {
  rotateTo?: BladeSpec;
}

/** All usable orientations of a blade rig (one, or two when rotatable). */
export function bladeVariants(blade: Blade): BladeSpec[] {
  return blade.rotateTo ? [blade, blade.rotateTo] : [blade];
}

export const cellKey = (r: number, c: number): string => `${r},${c}`;

function linkKey(a: Cell, b: Cell): string {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
    ? `${cellKey(a[0], a[1])}|${cellKey(b[0], b[1])}`
    : `${cellKey(b[0], b[1])}|${cellKey(a[0], a[1])}`;
}

export function makePiece(
  id: number,
  food: string,
  cells: Cell[],
  whole = false,
  movable = false,
  sigils?: Sigil[],
): Piece {
  const set = new Set(cells.map(([r, c]) => cellKey(r, c)));
  const links: string[] = [];
  if (!whole)
    for (const [r, c] of cells) {
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
      ] as Cell[]) {
        if (set.has(cellKey(r + dr, c + dc))) links.push(linkKey([r, c], [r + dr, c + dc]));
      }
    }
  return {
    id,
    food,
    cells: cells.map((x) => [x[0], x[1]] as Cell),
    links,
    whole: whole || undefined,
    movable: movable || undefined,
    sigils: sigils?.map((s) => ({ at: [s.at[0], s.at[1]] as Cell, code: s.code })),
  };
}

export function initialPieces(level: LevelDef): Piece[] {
  return level.ingredients.map((ing, i) => {
    // Blade chapters give every ingredient a free hand: all pieces can be dragged anywhere.
    const movable = !!level.blade || !!ing.movable;
    return makePiece(i, ing.food, ing.cells, ing.whole, movable, ing.sigils);
  });
}

/**
 * Split ONE piece as if it were slid under a fixed blade window.
 * `line`   = internal grid line (1-based along `axis`) of the piece to align with the blade.
 * `offset` = start index on the perpendicular axis where the blade window bites (local coords).
 * `window` = blade sweep length in cells. Edges crossing `line` are severed only for the
 *            perpendicular cells inside [offset, offset + window).
 * Returns the fragment pieces in normalised local coordinates, or [piece] when nothing is cut.
 */
export function bladeSplit(
  piece: Piece,
  axis: 'h' | 'v',
  line: number,
  offset: number,
  window: number,
  nextId: { value: number },
): Piece[] {
  if (piece.whole) return [piece];
  const b = bbox(piece.cells);
  const local = piece.cells.map(([r, c]) => [r - b.minR, c - b.minC] as Cell);
  const inWindow = (p: number) => p >= offset && p < offset + window;
  // Shift stored links into the same normalised coordinates as `local`. Links always reference
  // cells of this piece, so subtracting the bbox origin works for absolute or local links alike.
  const shiftLink = (l: string): string =>
    l
      .split('|')
      .map((k) => {
        const [r, c] = k.split(',').map(Number);
        return cellKey(r - b.minR, c - b.minC);
      })
      .join('|');
  const localLinks = piece.links.map(shiftLink);
  // Sever only surviving links that cross the blade's internal line inside the short window.
  const kept = localLinks.filter((l) => {
    const [r1, c1, r2, c2] = l.split('|').flatMap((s) => s.split(',').map(Number));
    if (axis === 'v') return !(r1 === r2 && Math.min(c1, c2) === line - 1 && inWindow(r1));
    return !(c1 === c2 && Math.min(r1, r2) === line - 1 && inWindow(c1));
  });
  if (kept.length === localLinks.length) return [piece];
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    while (parent.get(x) !== x) {
      const n = parent.get(x)!;
      parent.set(x, root);
      x = n;
    }
    return root;
  };
  for (const l of kept) {
    const [a, d] = l.split('|');
    parent.set(find(a), find(d));
  }
  const groups = new Map<string, Cell[]>();
  for (const cell of local) {
    const root = find(cellKey(cell[0], cell[1]));
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(cell);
  }
  const localSigils = piece.sigils?.map((s) => ({ at: [s.at[0] - b.minR, s.at[1] - b.minC] as Cell, code: s.code }));
  if (groups.size <= 1) {
    // Partial cut: links severed but still connected. Keep one piece with the surviving links
    // so a later stroke ( slid under the same window ) can finish the split.
    return [{ ...piece, cells: local, links: kept, sigils: localSigils }];
  }
  const out: Piece[] = [];
  for (const comp of groups.values()) {
    const keys = new Set(comp.map(([r, c]) => cellKey(r, c)));
    const links = kept.filter((l) => {
      const [a, d] = l.split('|');
      return keys.has(a) && keys.has(d);
    });
    const sigils = localSigils?.filter((s) => comp.some(([r, c]) => r === s.at[0] && c === s.at[1]));
    out.push({ id: nextId.value++, food: piece.food, cells: comp, links, movable: piece.movable, sigils });
  }
  return out;
}

function crosses(link: string, cut: Cut): boolean {
  const [[r1, c1], [r2, c2]] = link.split('|').map((s) => s.split(',').map(Number)) as Cell[];
  if (cut.axis === 'v') {
    return r1 === r2 && Math.min(c1, c2) === cut.line - 1 && r1 >= cut.from && r1 < cut.to;
  }
  return c1 === c2 && Math.min(r1, r2) === cut.line - 1 && c1 >= cut.from && c1 < cut.to;
}

function components(cells: Cell[], links: string[]): Cell[][] {
  const adj = new Map<string, string[]>();
  const add = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  for (const l of links) {
    const [a, b] = l.split('|');
    add(a, b);
    add(b, a);
  }
  const seen = new Set<string>();
  const out: Cell[][] = [];
  for (const [r, c] of cells) {
    const k = cellKey(r, c);
    if (seen.has(k)) continue;
    const comp: string[] = [k];
    seen.add(k);
    for (let i = 0; i < comp.length; i++) {
      for (const n of adj.get(comp[i]) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          comp.push(n);
        }
      }
    }
    out.push(comp.map((s) => s.split(',').map(Number) as Cell));
  }
  return out;
}

/** Applies a cut to a set of pieces. Returns the new piece list, or null when nothing is split. */
export function applyCut(pieces: Piece[], cut: Cut, nextId: { value: number }): Piece[] | null {
  let changed = false;
  const out: Piece[] = [];
  for (const p of pieces) {
    const kept = p.links.filter((l) => !crosses(l, cut));
    if (kept.length === p.links.length) {
      out.push(p);
      continue;
    }
    changed = true;
    // A partial stroke changes the links, but must not renumber a still-connected
    // piece: subsequent blade moves in the solver refer to its original id.
    const parts = components(p.cells, kept);
    if (parts.length === 1) {
      out.push({ ...p, links: kept });
      continue;
    }
    for (const comp of parts) {
      const sigils = p.sigils?.filter((s) => comp.some(([r, c]) => r === s.at[0] && c === s.at[1]));
      // Keep the exact surviving links: a short fixed blade may sever only part of a piece's
      // connection, and rebuilding from cell adjacency would silently restore that link.
      const keys = new Set(comp.map(([r, c]) => cellKey(r, c)));
      const links = kept.filter((l) => {
        const [a, b] = l.split('|');
        return keys.has(a) && keys.has(b);
      });
      out.push({
        id: nextId.value++,
        food: p.food,
        cells: comp,
        links,
        movable: p.movable,
        sigils,
      });
    }
  }
  return changed ? out : null;
}

/** Translates a piece on the board; its links and sigils move with it. */
export function movedPiece(piece: Piece, dr: number, dc: number): Piece {
  const shiftKey = (k: string): string => {
    const [r, c] = k.split(',').map(Number);
    return cellKey(r + dr, c + dc);
  };
  return {
    ...piece,
    cells: piece.cells.map(([r, c]) => [r + dr, c + dc] as Cell),
    links: piece.links.map((l) => l.split('|').map(shiftKey).join('|')),
    sigils: piece.sigils?.map((s) => ({ at: [s.at[0] + dr, s.at[1] + dc] as Cell, code: s.code })),
  };
}

export function boxOpen(box: string[], r: number, c: number): boolean {
  const ch = box[r]?.[c];
  return ch !== undefined && ch !== '#';
}

/** Food required on a box cell, or null when any food is allowed. */
export function boxFoodAt(box: string[], r: number, c: number): string | null {
  const ch = box[r]?.[c];
  return ch && ch !== '.' && ch !== '#' && !(ch >= 'A' && ch <= 'Z') ? (FOOD_BY_CODE[ch] ?? null) : null;
}

/** Sigil code required on a box cell (uppercase A-Z), or null. */
export function boxSigilAt(box: string[], r: number, c: number): string | null {
  const ch = box[r]?.[c];
  return ch && ch >= 'A' && ch <= 'Z' ? ch : null;
}

/**
 * Group an ingredient's marks by emblem code. One code = one emblem spanning all listed cells.
 * Returns absolute board cells so callers can compute a single centred stamp across the group.
 */
export function sigilGroups(sigils: Sigil[] | undefined): Map<string, Cell[]> {
  const groups = new Map<string, Cell[]>();
  for (const s of sigils ?? []) {
    if (!groups.has(s.code)) groups.set(s.code, []);
    groups.get(s.code)!.push(s.at);
  }
  return groups;
}

/** Group all target cells of the box by emblem code (uppercase letters). */
export function boxSigilGroups(box: string[]): Map<string, Cell[]> {
  const groups = new Map<string, Cell[]>();
  box.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const code = boxSigilAt(box, r, c);
      if (!code) continue;
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code)!.push([r, c]);
    }
  });
  return groups;
}

export function boxCells(box: string[]): Cell[] {
  const out: Cell[] = [];
  box.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) if (boxOpen(box, r, c)) out.push([r, c]);
  });
  return out;
}

export function bbox(cells: Cell[]): { minR: number; minC: number; maxR: number; maxC: number } {
  let minR = Infinity;
  let minC = Infinity;
  let maxR = -Infinity;
  let maxC = -Infinity;
  for (const [r, c] of cells) {
    minR = Math.min(minR, r);
    minC = Math.min(minC, c);
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  }
  return { minR, minC, maxR, maxC };
}

/**
 * True when the piece's sigils match the box exactly at this placement.
 *
 * A code (A-Z) is ONE indivisible emblem printed across one or more connected cells. All cells
 * of that emblem must travel on a single fragment and land exactly on the box's cells of that
 * code. This is what makes a multi-cell fish/shrimp/octopus/crab a real pattern to preserve:
 * cutting through it produces fragments that can no longer satisfy any single target region.
 */
export function sigilsFit(piece: Piece, box: string[], br: number, bc: number): boolean {
  const b = bbox(piece.cells);
  const placed = (at: Cell): Cell => [br + at[0] - b.minR, bc + at[1] - b.minC];
  // Group this piece's marks by emblem code, in placed box coordinates.
  const byCode = new Map<string, Set<string>>();
  for (const s of piece.sigils ?? []) {
    const [r, c] = placed(s.at);
    if (!byCode.has(s.code)) byCode.set(s.code, new Set());
    byCode.get(s.code)!.add(cellKey(r, c));
  }
  // Each emblem the piece carries must cover exactly the full target region for that code.
  for (const [code, cells] of byCode) {
    const target = new Set<string>();
    box.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (boxSigilAt(box, r, c) === code) target.add(cellKey(r, c));
    });
    if (cells.size !== target.size) return false;
    for (const k of cells) if (!target.has(k)) return false;
  }
  // Conversely, every target cell of this piece must be owned by one of its own emblems.
  for (const [r, c] of piece.cells) {
    const [rr, cc] = placed([r, c]);
    const code = boxSigilAt(box, rr, cc);
    if (!code) continue;
    if (!byCode.get(code)?.has(cellKey(rr, cc))) return false;
  }
  return true;
}

/** (br, bc) is the box cell that the piece's bounding-box top-left corner lands on. */
export function fitsAt(piece: Piece, box: string[], occupied: Set<string>, br: number, bc: number): boolean {
  const b = bbox(piece.cells);
  for (const [r, c] of piece.cells) {
    const rr = br + r - b.minR;
    const cc = bc + c - b.minC;
    if (!boxOpen(box, rr, cc) || occupied.has(cellKey(rr, cc))) return false;
    const need = boxFoodAt(box, rr, cc);
    if (need && need !== piece.food) return false;
  }
  return sigilsFit(piece, box, br, bc);
}

/** Exact-cover search: can some subset of the pieces tile every open box cell? No rotation. */
export function canPack(pieces: Piece[], box: string[]): boolean {
  return packingPlan(pieces, box) !== null;
}

/** Respect the pieces already placed by the player. */
export function packingPlan(pieces: Piece[], box: string[], occupied = new Set<string>()) {
  const open = boxCells(box);
  const need = open.length - occupied.size;
  const total = pieces.reduce((s, p) => s + p.cells.length, 0);
  if (total < need) return null;
  const used = new Set<number>();
  const free = new Set(open.map(([r, c]) => cellKey(r, c)).filter(k => !occupied.has(k)));
  const plan: { id: number; br: number; bc: number }[] = [];
  const failed = new Set<string>();

  const dfs = (): boolean => {
    if (free.size === 0) return true;
    const state = [...free].sort().join(';') + '/' + [...used].sort().join(',');
    if (failed.has(state)) return false;
    const first = open.find(([r, c]) => free.has(cellKey(r, c)));
    if (!first) return false;
    for (const p of pieces) {
      if (used.has(p.id)) continue;
      const b = bbox(p.cells);
      for (const [r, c] of p.cells) {
        const br = first[0] - (r - b.minR);
        const bc = first[1] - (c - b.minC);
        if (
          !p.cells.every(([rr, cc]) => {
            const key = cellKey(br + rr - b.minR, bc + cc - b.minC);
            if (!free.has(key)) return false;
            const need = boxFoodAt(box, br + rr - b.minR, bc + cc - b.minC);
            return !need || need === p.food;
          }) ||
          !sigilsFit(p, box, br, bc)
        )
          continue;
        for (const [rr, cc] of p.cells) free.delete(cellKey(br + rr - b.minR, bc + cc - b.minC));
        used.add(p.id);
          plan.push({ id: p.id, br, bc });
        if (dfs()) return true;
          plan.pop();
        used.delete(p.id);
        for (const [rr, cc] of p.cells) free.add(cellKey(br + rr - b.minR, bc + cc - b.minC));
      }
    }
    failed.add(state);
    return false;
  };
  return dfs() ? plan : null;
}
