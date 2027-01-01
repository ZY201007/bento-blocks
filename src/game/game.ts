import {
  applyCut,
  bbox,
  bladeSplit,
  bladeVariants,
  type BladeSpec,
  boxSigilAt,
  boxFoodAt,
  boxOpen,
  cellKey,
  fitsAt,
  initialPieces,
  makePiece,
  movedPiece,
  type Cell,
  type Cut,
  type LevelDef,
  type Piece,
} from './model.ts';
import { foodOf } from './foods.ts';

interface Snapshot {
  pieces: Piece[];
  placed: [number, number, number][];
  cuts: number;
  moves: number;
  nextId: number;
  bladeAngle: number;
}

export interface Placement {
  br: number;
  bc: number;
}

export type Action =
  | { type: 'cut'; cut: Cut }
  | { type: 'move'; id: number; r0: number; c0: number }
  | { type: 'place'; id: number; br: number; bc: number }
  | { type: 'return'; id: number }
  | { type: 'rotate' }
  | { type: 'blade' };

/**
 * Mutable state of one level: pieces, placements in the box, cut / move counts and undo history.
 * Only knife strokes cost stars. Every actual move is undoable.
 */
export class Game {
  pieces: Piece[];
  placed = new Map<number, Placement>();
  cuts = 0;
  moves = 0;
  /** Current orientation index of a rotatable blade rig (0 = base, 1 = rotateTo). */
  bladeAngle = 0;
  private history: Snapshot[] = [];
  private future: Snapshot[] = [];
  private nextId: { value: number };
  readonly level: LevelDef;

  constructor(level: LevelDef) {
    this.level = level;
    this.pieces = initialPieces(level);
    this.nextId = { value: this.pieces.length + 1 };
  }

  /** Total actions spent, independent of the star rating. */
  get steps(): number {
    return this.cuts + this.moves;
  }

  private snapshot(): Snapshot {
    return {
      pieces: structuredClone(this.pieces),
      placed: [...this.placed].map(([id, p]) => [id, p.br, p.bc]),
      cuts: this.cuts,
      moves: this.moves,
      nextId: this.nextId.value,
      bladeAngle: this.bladeAngle,
    };
  }

  private restore(s: Snapshot) {
    this.pieces = structuredClone(s.pieces);
    this.placed = new Map(s.placed.map(([id, br, bc]) => [id, { br, bc }]));
    this.cuts = s.cuts;
    this.moves = s.moves;
    this.nextId.value = s.nextId;
    this.bladeAngle = s.bladeAngle ?? 0;
  }

  private push() {
    this.future = [];
    this.history.push(this.snapshot());
    if (this.history.length > 40) this.history.shift();
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  copy(): Game {
    const other = new Game(this.level);
    other.restore(this.snapshot());
    return other;
  }

  /** Replays public board operations; never load raw piece geometry from storage. */
  perform(a: Action): boolean {
    switch (a.type) {
      case 'move': return Number.isInteger(a.r0) && Number.isInteger(a.c0) && this.moveTo(a.id, a.r0, a.c0);
      case 'place': return Number.isInteger(a.br) && Number.isInteger(a.bc) && this.place(a.id, a.br, a.bc);
      case 'return': return this.unplace(a.id);
      case 'rotate': return this.rotateBlade();
      case 'blade': return this.bladeCut();
      case 'cut': {
        const { axis, line, from, to } = a.cut;
        const { rows, cols } = this.level;
        return !this.isBladeLevel && ['v', 'h'].includes(axis)
          && [line, from, to].every(Number.isInteger) && line >= 1 && line < (axis === 'v' ? cols : rows)
          && from >= 0 && from < to && to <= (axis === 'v' ? rows : cols) && this.cut(a.cut);
      }
      default: return false;
    }
  }

  boardPieces(): Piece[] {
    return this.pieces.filter((p) => !this.placed.has(p.id));
  }

  piece(id: number): Piece | undefined {
    return this.pieces.find((p) => p.id === id);
  }

  occupied(exceptId?: number): Set<string> {
    const occ = new Set<string>();
    for (const [id, { br, bc }] of this.placed) {
      if (id === exceptId) continue;
      const p = this.piece(id);
      if (!p) continue;
      const b = bbox(p.cells);
      for (const [r, c] of p.cells) occ.add(cellKey(br + r - b.minR, bc + c - b.minC));
    }
    return occ;
  }

  private boardOccupied(exceptId: number): Set<string> {
    const occ = new Set<string>();
    for (const p of this.boardPieces()) {
      if (p.id === exceptId) continue;
      for (const [r, c] of p.cells) occ.add(cellKey(r, c));
    }
    return occ;
  }

  canPlace(id: number, br: number, bc: number): boolean {
    const p = this.piece(id);
    if (!p) return false;
    return fitsAt(p, this.level.box, this.occupied(id), br, bc);
  }

  /** False once the level's cut limit is reached (moving is always free). */
  get canCut(): boolean {
    return this.level.max === undefined || this.cuts < this.level.max;
  }

  /** True on blade chapters, where the knife is bolted to a fixed short window. */
  get isBladeLevel(): boolean {
    return !!this.level.blade;
  }

  /** True when this rig has a second, rotated orientation the player may swing to. */
  get isRotatable(): boolean {
    return !!this.level.blade?.rotateTo;
  }

  /** The currently selected knife placement (base or rotated). */
  activeBlade(): BladeSpec | null {
    const rig = this.level.blade;
    if (!rig) return null;
    return this.bladeAngle === 1 && rig.rotateTo ? rig.rotateTo : rig;
  }

  /** Swing the rig between its two orientations. Rotating is free and undoable. */
  rotateBlade(): boolean {
    if (!this.isRotatable || !this.canCut) return false;
    this.push();
    this.bladeAngle = this.bladeAngle === 0 ? 1 : 0;
    return true;
  }

  /** Is this board piece allowed to be repositioned? */
  canMove(id: number): boolean {
    const p = this.piece(id);
    // On blade chapters every board ingredient is free to drag; elsewhere only marked ones.
    return !!p && (this.isBladeLevel || !!p.movable) && this.canCut;
  }

  /** Can the piece be translated so its bounding-box top-left lands on (r0, c0)? */
  canMoveTo(id: number, r0: number, c0: number): boolean {
    const p = this.piece(id);
    if (!this.canMove(id) || !p) return false;
    const b = bbox(p.cells);
    const dr = r0 - b.minR;
    const dc = c0 - b.minC;
    if (dr === 0 && dc === 0 && !this.placed.has(id)) return false;
    const moved = movedPiece(p, dr, dc);
    const occ = this.boardOccupied(id);
    for (const [r, c] of moved.cells) {
      if (r < 0 || c < 0 || r >= this.level.rows || c >= this.level.cols) return false;
      if (occ.has(cellKey(r, c))) return false;
    }
    return true;
  }

  /** True when the cut segment passes through a whole (tied) piece. */
  crossesWhole(cut: Cut): boolean {
    for (const p of this.boardPieces()) {
      if (!p.whole) continue;
      const set = new Set(p.cells.map(([r, c]) => cellKey(r, c)));
      for (const [r, c] of p.cells) {
        const side = cut.axis === 'v' ? c === cut.line - 1 && set.has(cellKey(r, c + 1)) && r >= cut.from && r < cut.to : r === cut.line - 1 && set.has(cellKey(r + 1, c)) && c >= cut.from && c < cut.to;
        if (side) return true;
      }
    }
    return false;
  }

  /** Records a successful cut. Returns false when nothing was split or steps are used up. */
  cut(cut: Cut): boolean {
    if (this.isBladeLevel || !this.canCut) return false;
    const onBoard = this.boardPieces();
    const nextId = { ...this.nextId };
    const next = applyCut(onBoard, cut, nextId);
    if (!next) return false;
    this.push();
    this.nextId = nextId;
    const placedIds = new Set(this.placed.keys());
    this.pieces = [...this.pieces.filter((p) => placedIds.has(p.id)), ...next];
    this.cuts++;
    return true;
  }

  /** Repositions a movable board piece. Moving is free and never costs a cut. */
  moveTo(id: number, r0: number, c0: number): boolean {
    if (!this.canMoveTo(id, r0, c0)) return false;
    const p = this.piece(id)!;
    const b = bbox(p.cells);
    this.push();
    this.placed.delete(id);
    const moved = movedPiece(p, r0 - b.minR, c0 - b.minC);
    this.pieces = this.pieces.map((q) => (q.id === id ? moved : q));
    this.moves++;
    return true;
  }

  /**
   * Cuts after aligning movable pieces so the knife crosses their chosen internal line.
   * Used by the solver's playback: `align` maps a movable piece id to the internal line
   * (1-based, within its own shape) that must line up with the knife. Fixed pieces are
   * cut by the knife's absolute line; movable pieces named in `align` are cut at their
   * own internal line and their fragments are normalised, matching the solver exactly.
   */
  flexCut(cut: Cut, align: { id: number; line: number }[]): boolean {
    if (!this.canCut) return false;
    const alignMap = new Map(align.map((a) => [a.id, a.line]));
    const onBoard = this.boardPieces();
    const out: Piece[] = [];
    let changed = false;
    for (const p of onBoard) {
      const k = alignMap.get(p.id);
      if (p.movable && !p.whole && k != null) {
        // split this movable piece at its own internal line k, in normalized local coords
        const b = bbox(p.cells);
        const local = p.cells.map(([r, c]) => [r - b.minR, c - b.minC] as Cell);
        const set = new Set(local.map(([r, c]) => cellKey(r, c)));
        const edges: string[] = [];
        for (const [r, c] of local) {
          const cutHere = cut.axis === 'v' ? c === k - 1 : r === k - 1;
          if (set.has(cellKey(r, c + 1)) && !(cut.axis === 'v' && cutHere)) edges.push(cellKey(r, c) + '|' + cellKey(r, c + 1));
          if (set.has(cellKey(r + 1, c)) && !(cut.axis === 'h' && cutHere)) edges.push(cellKey(r, c) + '|' + cellKey(r + 1, c));
        }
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
        for (const e of edges) {
          const [a, b2] = e.split('|');
          parent.set(find(a), find(b2));
        }
        const groups = new Map<string, Cell[]>();
        for (const cell of local) {
          const root = find(cellKey(cell[0], cell[1]));
          if (!groups.has(root)) groups.set(root, []);
          groups.get(root)!.push(cell);
        }
        if (groups.size > 1) {
          changed = true;
          for (const comp of groups.values()) {
            const sigils = p.sigils
              ?.filter((s) => comp.some(([r, c]) => r === s.at[0] - b.minR && c === s.at[1] - b.minC))
              .map((s) => ({ at: [s.at[0] - b.minR, s.at[1] - b.minC] as Cell, code: s.code }));
            out.push(makePiece(this.nextId.value++, p.food, comp, false, true, sigils));
          }
        } else out.push(p);
        continue;
      }
      const res = applyCut([p], cut, this.nextId);
      if (res && res.length > 1) {
        changed = true;
        out.push(...res);
      } else out.push(p);
    }
    if (!changed) return false;
    this.push();
    const placedIds = new Set(this.placed.keys());
    this.pieces = [...this.pieces.filter((p) => placedIds.has(p.id)), ...out];
    this.cuts++;
    return true;
  }

  /** The active blade as an absolute Cut, applied to whatever sits under its fixed window. */
  bladeAsCut(): Cut {
    const b = this.activeBlade()!;
    return { axis: b.axis, line: b.line, from: b.from, to: b.to };
  }

  /** Physical blade stroke: slide pieces under the fixed window, then cut. */
  bladeCut(): boolean {
    if (!this.isBladeLevel || !this.canCut) return false;
    const nextId = { ...this.nextId };
    const next = applyCut(this.boardPieces(), this.bladeAsCut(), nextId);
    if (!next) return false;
    this.push();
    this.nextId = nextId;
    const placedIds = new Set(this.placed.keys());
    this.pieces = [...this.pieces.filter((p) => placedIds.has(p.id)), ...next];
    this.cuts++;
    return true;
  }

  /**
   * Logical playback of a blade stroke for the solver. Each aligned piece is cut at its own
   * internal `line` over the perpendicular window `[offset, offset + window)`, exactly matching
   * where that line lands when the piece is physically slid under the fixed blade.
   */
  bladeCutAt(align: { id: number; line: number; offset: number }[], angle = this.bladeAngle): boolean {
    if (!this.isBladeLevel || !this.canCut) return false;
    const map = new Map(align.map((a) => [a.id, a]));
    const variants = bladeVariants(this.level.blade!);
    const spec = variants[angle] ?? variants[0];
    this.bladeAngle = variants[angle] ? angle : 0;
    const win = spec.to - spec.from;
    const axis = spec.axis;
    const onBoard = this.boardPieces();
    const out: Piece[] = [];
    let changed = false;
    for (const p of onBoard) {
      const a = map.get(p.id);
      if (a && !p.whole) {
        const frags = bladeSplit(p, axis, a.line, a.offset, win, this.nextId);
        const partial = frags.length === 1 && frags[0].links.length !== p.links.length;
        if (frags.length > 1 || partial) {
          changed = true;
          out.push(...frags);
          continue;
        }
      }
      out.push(p);
    }
    if (!changed) return false;
    this.push();
    const placedIds = new Set(this.placed.keys());
    this.pieces = [...this.pieces.filter((p) => placedIds.has(p.id)), ...out];
    this.cuts++;
    return true;
  }

  place(id: number, br: number, bc: number): boolean {
    if (!this.canPlace(id, br, bc)) return false;
    const old = this.placed.get(id);
    if (old && old.br === br && old.bc === bc) return false;
    this.push();
    this.placed.set(id, { br, bc });
    return true;
  }

  canReturn(id: number): boolean {
    const p = this.piece(id);
    const occ = this.boardOccupied(id);
    return !!p && this.placed.has(id) && p.cells.every(([r,c]) => !occ.has(cellKey(r,c)));
  }

  unplace(id: number): boolean {
    if (!this.canReturn(id)) return false;
    this.push();
    this.placed.delete(id);
    return true;
  }

  /** Why the piece cannot go there, as a message for the player. Null when placement is fine. */
  placeError(id: number, br: number, bc: number): string | null {
    const p = this.piece(id);
    if (!p || this.canPlace(id, br, bc)) return null;
    const b = bbox(p.cells);
    const occupied = this.occupied(id);
    const wrongFood = new Set<string>();
    const wrongSigil = new Set<string>();
    for (const [r, c] of p.cells) {
      const rr = br + r - b.minR;
      const cc = bc + c - b.minC;
      const needFood = boxFoodAt(this.level.box, rr, cc);
      if (needFood && needFood !== p.food && !occupied.has(cellKey(rr, cc))) wrongFood.add(foodOf(needFood).label);
      const needSigil = boxSigilAt(this.level.box, rr, cc);
      if (needSigil) wrongSigil.add(needSigil);
    }
    if (wrongFood.size) return `这里只能放${[...wrongFood].join('、')}`;
    // A multi-cell emblem has to be placed as a whole; a partial or misaligned match fails.
    if (wrongSigil.size) return '这里的图案要整块对齐放进去';
    return null;
  }

  solved(): boolean {
    return this.occupied().size >= this.openCount();
  }

  private openCount(): number {
    return this.level.box.reduce((s, row) => s + [...row].filter((ch) => ch !== '#').length, 0);
  }

  stars(): number {
    // Only knife strokes count. Repositioning ingredients is free and never costs a star.
    if (this.cuts <= this.level.par) return 3;
    if (this.cuts <= this.level.par + 1) return 2;
    return 1;
  }

  undo(): boolean {
    const s = this.history.pop();
    if (!s) return false;
    this.future.push(this.snapshot());
    this.restore(s);
    return true;
  }

  redo(): boolean {
    const s = this.future.pop();
    if (!s) return false;
    this.history.push(this.snapshot());
    this.restore(s);
    return true;
  }

  reset() {
    this.pieces = initialPieces(this.level);
    this.placed.clear();
    this.cuts = 0;
    this.moves = 0;
    this.bladeAngle = 0;
    this.history = [];
    this.future = [];
    this.nextId.value = this.pieces.length + 1;
  }

  /** Box cell under a world-space hit, used for snapping. */
  cellAt(box: string[], localX: number, localZ: number, size: number): Cell | null {
    const rows = box.length;
    const cols = box[0].length;
    const r = Math.floor(localZ / size + rows / 2);
    const c = Math.floor(localX / size + cols / 2);
    if (r < 0 || c < 0 || r >= rows || c >= cols) return null;
    return [r, c];
  }

  static isOpen(box: string[], r: number, c: number): boolean {
    return boxOpen(box, r, c);
  }
}
