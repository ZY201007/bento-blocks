import { type Action, type Game } from './game.ts';
import { bbox, cellKey, packingPlan, type Cut, type Piece } from './model.ts';

type Position = { id: number; r0: number; c0: number };
type Step = { cut: Cut; place?: Position[]; angle?: number };
export type Solutions = Record<string, { steps: Step[]; placements: {id:number;br:number;bc:number}[] }>;

function footprint(p: Piece, r: number, c: number) {
  const b = bbox(p.cells);
  return p.cells.map(([x,y]) => cellKey(x + r - b.minR, y + c - b.minC));
}

/**
 * A solver configuration can move several ingredients at once. Convert it to
 * single legal drags. Stage a blocker away from the target if two must swap.
 */
function align(game: Game, targets: Position[], run: (a: Action) => boolean) {
  const goals = new Set<string>();
  for (const target of targets) {
    const piece = game.piece(target.id);
    if (!piece || game.placed.has(piece.id)) return false;
    for (const k of footprint(piece, target.r0, target.c0)) goals.add(k);
  }
  for (let guard = 0; guard < 30; guard++) {
    const pending = targets.filter(t => {
      const b = bbox(game.piece(t.id)!.cells);
      return b.minR !== t.r0 || b.minC !== t.c0;
    });
    if (!pending.length) return true;
    if (pending.some(t => run({ type: 'move', id: t.id, r0: t.r0, c0: t.c0 }))) continue;

    const staged = game.boardPieces().some(p => {
      if (!game.canMove(p.id) || !p.cells.some(([r,c]) => goals.has(cellKey(r,c)))) return false;
      for (let r = game.level.rows - 1; r >= 0; r--) {
        for (let c = 0; c < game.level.cols; c++) {
          if (footprint(p, r, c).some(k => goals.has(k))) continue;
          if (run({ type: 'move', id: p.id, r0: r, c0: c })) return true;
        }
      }
      return false;
    });
    if (!staged) return false;
  }
  return false;
}

/**
 * Rebuild from the player's actual pieces and existing placements. A suggested
 * action is returned only if its complete suffix solves the box on a copy.
 * If the player has deviated too far, decline to guess and recommend undoing.
 */
export function nextHint(game: Game, book: Solutions): Action | null {
  if (game.solved()) return null;
  const g = game.copy();
  const plan: Action[] = [];
  const run = (a: Action) => {
    if (!g.perform(a)) return false;
    plan.push(a);
    return true;
  };
  const finish = () => {
    const packing = packingPlan(g.boardPieces(), g.level.box, g.occupied());
    return packing && packing.every(p => run({type:'place', ...p})) && g.solved();
  };
  if (finish()) return plan[0];
  const solution = book[g.level.id];
  // Move tied ingredients straight into their final compartment before sliding
  // other pieces. A ring can otherwise trap its center on a tightly packed board.
  for (const {id,br,bc} of solution.placements) {
    if (g.isBladeLevel && g.piece(id)?.whole && !g.placed.has(id)) run({type:'place',id,br,bc});
  }
  for (const st of solution.steps.slice(g.cuts)) {
    if (g.isBladeLevel && g.bladeAngle !== (st.angle ?? 0) && !run({type:'rotate'})) return null;
    if (!align(g, (st.place ?? []).filter(p => !g.placed.has(p.id)), run)) return null;
    if (!run(g.isBladeLevel ? {type:'blade'} : {type:'cut', cut:st.cut})) return null;
  }
  return finish() ? plan[0] : null;
}
