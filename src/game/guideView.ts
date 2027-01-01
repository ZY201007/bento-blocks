import type { Game, Action } from './game.ts';
import { bbox } from './model.ts';
import { type BentoScene, CELL, PIECE_H } from './scene.ts';
import { foodOf } from './foods.ts';
import { nextHint, type Solutions } from './guide.ts';
import solutions from '../../tools/solutions.json';

type Point = { x:number; y:number };
let routeStart: Point | undefined;
let routeEnd: Point | undefined;
// Snap close gestures to the endpoints. Grab height and perspective otherwise
// displace a finger by a full cell near the far edge of a tall phone display.
export function nearHint(x:number, y:number, start:boolean) {
  const point = start ? routeStart : routeEnd;
  if (!point || !routeStart || !routeEnd) return false;
  const length = Math.hypot(routeEnd.x-routeStart.x,routeEnd.y-routeStart.y);
  const radius = Math.min(22, length * .42);
  return Math.hypot(x-point.x,y-point.y) <= radius;
}
const path = (p: Point) => `${p.x},${p.y}`;
const route = (from: Point, to: Point) => {
  routeStart=from;
  routeEnd=to;
  return `
  <defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto">
    <path d="M0 0L10 5 0 10Z" fill="#fffae8"/></marker></defs>
  <path d="M${path(from)}L${path(to)}" stroke="#984719" stroke-width="8" stroke-linecap="round"/>
  <path d="M${path(from)}L${path(to)}" stroke="#fffae8" stroke-width="4" stroke-dasharray="8 5" marker-end="url(#head)"/>
  <circle cx="${from.x}" cy="${from.y}" r="6" fill="#fffef6" stroke="#bc5d26" stroke-width="3"/>`;
};

export function hintFor(game: Game) {
  return nextHint(game, solutions as Solutions);
}

/** Project the hint onto the actual camera so it follows portrait/landscape layout. */
export function renderGuide(game: Game, scene: BentoScene, enabled: boolean, action: Action | null) {
  const svg = document.getElementById('guide')!;
  const btn = document.getElementById('btn-guide')!;
  btn.setAttribute('aria-pressed', String(enabled));
  btn.querySelector('span')!.textContent = enabled ? '收起' : '提示';
  svg.innerHTML = '';
  routeStart=routeEnd=undefined;
  for (const type of ['blade','rotate']) {
    document.getElementById('btn-'+type)!.classList.toggle('suggested',enabled && action?.type===type);
  }
  if (game.solved()) return '便当装满了！';
  if (!enabled) {
    if (!game.canCut) return '刀数已用完，还能装盒。需要换切法时可撤销。';
    return game.level.hint;
  }
  if (!action) return '当前摆法偏离了参考路线，试试撤销一步或重新开始。';
  if (action.type==='rotate') return '点亮起的旋转按钮，换个方向用刀。';
  if (action.type==='blade') return '食材已对准刀口，点亮起的刀子按钮切开。';
  if (action.type==='cut') {
    const {rows,cols} = game.level;
    const {axis,line,from,to} = action.cut;
    const point=(at:number)=>scene.boardPointLocal(
      ((axis==='v'?line:at)-cols/2)*CELL,
      ((axis==='v'?at:line)-rows/2)*CELL,
    );
    const end = axis==='v'?rows:cols;
    const a = point(from===0 ? -.39:from);
    const b = point(to===end ? to+.39:to);
    const reverse = from!==0 && to===end;
    svg.innerHTML = route(reverse?b:a,reverse?a:b);
    return `从砧板空白处起刀，沿虚线${axis==='v'?'竖':'横'}切。`;
  }
  if (action.type==='return') return '把食材拖回砧板。';
  const piece = game.piece(action.id)!;
  const bounds = bbox(piece.cells);
  const target = action.type==='place'
    ? scene.placedWorld(piece,action.br,action.bc)
    : scene.boardHomeWorld(piece,action.r0,action.c0);
  const source = scene.homeWorld(piece);
  source.y += PIECE_H;
  target.y += .04;
  const footprint = piece.cells.map(([r,c])=>{
    const center = target.clone();
    center.x += CELL*(c-(bounds.minC+bounds.maxC)/2);
    center.z += CELL*(r-(bounds.minR+bounds.maxR)/2);
    const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>{
      const p = center.clone();
      p.x += x * CELL * .47;
      p.z += z * CELL * .47;
      return path(scene.screenOf(p));
    });
    return `<polygon points="${corners.join(' ')}" fill="#70db9b" fill-opacity=".68" stroke="#226849" stroke-width="2"/>`;
  }).join('');
  // Aim at a real cell, even on a ring or an L whose center is empty.
  const [r,c] = piece.cells[0];
  for (const v of [source,target]) {
    v.x += CELL*(c-(bounds.minC+bounds.maxC)/2);
    v.z += CELL*(r-(bounds.minR+bounds.maxR)/2);
  }
  svg.innerHTML = footprint + route(scene.screenOf(source),scene.screenOf(target));
  return `把${foodOf(piece.food).label}拖到${action.type==='place'?'盒内':'砧板上'}的绿色区域。`;
}
