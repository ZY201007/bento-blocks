import './style.css';
import * as THREE from 'three';
import { CHAPTERS, LEVELS } from './game/levels.ts';
import { hintFor, nearHint, renderGuide } from './game/guideView.ts';
import { Game, type Action } from './game/game.ts';
import { BentoScene, BOARD_T, CELL } from './game/scene.ts';
import { Sfx } from './game/audio.ts';
import type { Cut } from './game/model.ts';
import heroUrl from './assets/img/hero.jpg';
import wallUrl from './assets/img/wall.jpg';
import { preload } from './game/textures.ts';

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const captureMode = params.get('capture') === '1';

const canvas = $ ('c') as HTMLCanvasElement;
const scene = new BentoScene(canvas);
const sfx = new Sfx();

const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>';

// Some embedded WebViews disable localStorage on file:// pages; fall back to memory.
const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  },
};

const stars: Record<string, number> = {};
try {
  const saved = JSON.parse(store.get('bento-stars') ?? '{}');
  for (const lv of LEVELS) {
    if ([1,2,3].includes(saved?.[lv.id])) stars[lv.id] = saved[lv.id];
  }
} catch { /* A malformed previous save must not block startup. */ }

let game = new Game(LEVELS[0]);
let trail: Action[] = [];
let undone: Action[] = [];
let guideOn = false;
let suggestion: Action | null = null;

function saveSession(action?: Action) {
  if (action) {
    trail.push(action);
    undone = [];
  }
  store.set('bento-run', JSON.stringify({ level:game.level.id, actions:trail }));
}
function restoreSession() {
  try {
    const {level,actions} = JSON.parse(store.get('bento-run') ?? 'null');
    const lv = LEVELS.find(l => l.id===level);
    if (!lv || !Array.isArray(actions) || actions.length > 2500) return false;
    const saved = new Game(lv);
    for (const a of actions) if (saved.solved() || !saved.perform(a)) return false;
    game = saved;
    trail = actions;
    return true;
  } catch { return false; }
}

function paintHint() {
  $('hint').textContent = renderGuide(game,scene,guideOn,suggestion);
}
let mode: 'idle' | 'drag' | 'cut' = 'idle';
let winShown = false;
let ready = false;
let assetsReady = false;

// painted kitchen behind the transparent canvas
document.body.style.setProperty('--wall-img', `url(${wallUrl})`);
void preload().finally(() => {
  assetsReady = true;
  startGame();
  document.getElementById('loading')?.classList.add('hide');
  window.setTimeout(() => document.getElementById('loading')?.remove(), 700);
  if (captureMode) {
    scene.render(0);
    ready = true;
  }
});

// ---------- HUD ----------

function renderStars(el: HTMLElement, n: number) {
  el.innerHTML = [0, 1, 2].map((i) => STAR.replace('<svg', i < n ? '<svg class="on"' : '<svg')).join('');
}

function updateHud() {
  const level = game.level;
  $ ('level-no').textContent = `第 ${level.id} 关`;
  $ ('level-name').textContent = level.name;
  // knife counter tracks cuts only; board moves are free. Three-star target is the cut minimum.
  $ ('cuts').textContent = level.max !== undefined ? `${game.cuts} / ${level.max}` : `${game.cuts} / ${level.par}`;
  $ ('counter').classList.toggle('over', game.cuts > level.par);
  const goal = $ ('goal');
  goal.hidden = level.max === undefined;
  goal.textContent = level.max === undefined ? '' : `三星≤${level.par}刀 二星≤${level.par + 1}刀`;
  goal.classList.toggle('lost3', game.cuts > level.par);
  goal.classList.toggle('lost2', game.cuts > level.par + 1);
  renderStars($('stars'), game.stars());
  $('btn-blade').hidden = !game.isBladeLevel;
  $('btn-blade').toggleAttribute('disabled', !game.canCut);
  $('btn-rotate').hidden = !game.isRotatable;
  $('btn-rotate').toggleAttribute('disabled', !game.canCut);
  $('btn-undo').toggleAttribute('disabled', !game.canUndo);
  $('btn-redo').toggleAttribute('disabled', !game.canRedo);
  suggestion = guideOn ? hintFor(game) : null;
  paintHint();
}

let toastTimer = 0;
function toast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 1600);
}

function nextUnfinished() {
  const order = [...LEVELS.slice(game.level.id), ...LEVELS.slice(0,game.level.id)];
  return order.find(l => !stars[l.id]) ?? order.find(l => stars[l.id] < 3);
}

const picker = $('chapter-picker') as HTMLSelectElement;
for (const ch of CHAPTERS) picker.add(new Option(`第 ${ch.id} 章 · ${ch.name}`,String(ch.id)));
function jumpToChapter() {
  const section = $('chapter-' + picker.value);
  if (section) $('chapters').scrollTop = section.offsetTop;
}
picker.addEventListener('change',jumpToChapter);
$('btn-next-open').addEventListener('click',()=>{
  const next = nextUnfinished();
  if(next) loadLevel(next.id);
});
function showMenu() {
  const wrap = $('chapters');
  wrap.innerHTML = '';
  const completed = Object.keys(stars).length;
  const total = Object.values(stars).reduce((s,v)=>s+v,0);
  $('progress').textContent = `已完成 ${completed}/${LEVELS.length}　★ ${total}/${LEVELS.length*3}`;
  const next = nextUnfinished();
  $('btn-next-open').textContent = next ? (stars[next.id] ? '补星' : '未过关') + ' · ' + next.id : '满星达成';
  $('btn-next-open').toggleAttribute('disabled', !next);
  for (const ch of CHAPTERS) {
    const sec = document.createElement('div');
    sec.id = 'chapter-' + ch.id;
    sec.className = 'chapter';
    const h = document.createElement('h3');
    const list = LEVELS.filter(l => l.chapter===ch.id);
    h.textContent = `第 ${ch.id} 章 · ${ch.name}`;
    const done = document.createElement('small');
    done.textContent = `${list.filter(l=>stars[l.id]).length} / ${list.length}`;
    h.appendChild(done);
    const grid = document.createElement('div');
    grid.className = 'levels';
    for (const lv of list) {
      const b = document.createElement('button');
      const got = stars[lv.id] ?? 0;
      b.className = 'lvl';
      b.title = lv.name;
      b.setAttribute('aria-label',`第 ${lv.id} 关 ${lv.name}，${got} 星`);
      if(lv.id===game.level.id) b.setAttribute('aria-current','step');
      b.innerHTML = `${lv.id}<span class="mini"></span>`;
      renderStars(b.querySelector('.mini')!,got);
      b.addEventListener('click', () => { sfx.unlock(); sfx.click(); loadLevel(lv.id); });
      grid.appendChild(b);
    }
    sec.append(h, grid);
    wrap.appendChild(sec);
  }
  $('menu').hidden = false;
  picker.value = String(game.level.chapter);
  jumpToChapter();
}

function recordWin() {
  stars[game.level.id] = Math.max(game.stars(), stars[game.level.id] ?? 0);
  store.set('bento-stars', JSON.stringify(stars));
}

function showWin() {
  const n = game.stars();
  const total = Object.values(stars).reduce((s, v) => s + v, 0);
  renderStars($('win-stars'), n);
  $('win-text').textContent =
    n === 3
      ? `完美的刀工！只用了 ${game.cuts} 刀。`
      : n === 2
        ? '很好吃！再少切一刀就能拿到三星。'
        : game.level.max !== undefined
          ? `过关！用了 ${game.cuts} 刀，三星需要不超过 ${game.level.par} 刀，再试一次？`
          : `便当完成了。目标是不超过 ${game.level.par} 刀，再试一次？`;
  const complete = Object.keys(stars).length===LEVELS.length;
  const next = LEVELS.find(l=>l.id===game.level.id+1);
  const firstMissing = nextUnfinished();
  $('btn-next').textContent = complete ? '返回选关' : next ? '下一关' : `挑战第 ${firstMissing?.id} 关`;
  if (complete) $('win-text').textContent += ` 已完成全部 ${LEVELS.length} 关，累计 ${total} 颗星。`;
  $('win').hidden = false;
}

// ---------- level flow ----------

function loadLevel(id: number, resume=false) {
  if (!resume) {
    game = new Game(LEVELS.find(l=>l.id===id) ?? LEVELS[0]);
    trail = [];
    undone = [];
    saveSession();
  }
  window.clearTimeout(toastTimer);
  $('toast').classList.remove('show');
  winShown = false;
  mode = 'idle';
  guideOn = false;
  suggestion = null;
  scene.setLevel(game.level);
  $('menu').hidden = true;
  $('win').hidden = true;
  $('hud').inert = false;
  refresh();
  afterPlace();
}

function refresh(pop?: Set<number>) {
  scene.sync(game, pop);
  scene.setBladeAngle(game.bladeAngle, game.level.blade);
  updateHud();
}

function afterPlace() {
  if (!game.solved() || winShown) return;
  winShown = true;
  recordWin();
  $('hud').inert = true;
  const current = game;
  window.setTimeout(() => {
    if (game !== current || !game.solved()) return;
    scene.celebrate();
    sfx.win();
  }, 260);
  window.setTimeout(() => {
    if (game === current && game.solved()) showWin();
  }, 850);
}

/** Shared by pointer input and the test API. */
function doCut(cut: Cut): boolean {
  if (mode === 'drag') return false;
  const before = new Set(game.pieces.map((p) => p.id));
  if (!game.canCut) {
    toast('刀已经用完了：撤销几步，或点重新开始');
    return false;
  }
  if (!game.cut(cut)) {
    toast(game.crossesWhole(cut) ? '捆着绳子的整块食材切不开' : '这一刀没有切开任何食材');
    return false;
  }
  const pop = new Set(game.pieces.filter((p) => !before.has(p.id)).map((p) => p.id));
  sfx.cut();
  scene.burst(scene.cutWorld(cut), '#fff3e0', 12, 1);
  refresh(pop);
  saveSession({type:'cut',cut});
  return true;
}

/** Fixed-blade stroke: triggered by right-click or the on-screen knife button. */
function doBladeCut(): boolean {
  if (mode === 'drag' || !game.isBladeLevel) return false;
  const before = new Set(game.pieces.map((p) => p.id));
  if (!game.canCut) {
    toast('刀已经用完了：撤销几步，或点重新开始');
    return false;
  }
  if (!game.bladeCut()) {
    toast('刀口下没有能切开的食材：先把食材拖到发光的刀口位置');
    return false;
  }
  const pop = new Set(game.pieces.filter((p) => !before.has(p.id)).map((p) => p.id));
  sfx.cut();
  scene.burst(scene.bladeWorld(), '#fff3e0', 12, 1);
  refresh(pop);
  saveSession({type:'blade'});
  return true;
}

/** Swing a rotatable blade rig between its two fixed orientations (free action). */
function doRotateBlade(): boolean {
  if (mode === 'drag' || !game.isRotatable) return false;
  if (!game.rotateBlade()) return false;
  saveSession({type:'rotate'});
  scene.setBladeAngle(game.bladeAngle, game.level.blade);
  sfx.click();
  scene.burst(scene.bladeWorld(), '#ffd166', 8, 0.8);
  updateHud();
  return true;
}

function doPlace(id: number, br: number, bc: number): boolean {
  if (!game.place(id, br, bc)) return false;
  saveSession({type:'place',id,br,bc});
  scene.settle(game, id, 'drop');
  sfx.place();
  updateHud();
  afterPlace();
  return true;
}

/** Repositions a movable ingredient on the cutting board (a free action). */
function doMove(id: number, r0: number, c0: number): boolean {
  if (!game.moveTo(id, r0, c0)) return false;
  saveSession({type:'move',id,r0,c0});
  scene.settle(game, id, 'glide');
  sfx.place();
  updateHud();
  return true;
}

// ---------- pointer input ----------

const toNdc = (e: PointerEvent) => new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

let activePointer: number | null = null;
let guidedStroke = false;
let dragId = -1;
let dragOffset = new THREE.Vector3();
let pending: { br: number; bc: number } | null = null;
let boardPending: { r0: number; c0: number } | null = null;
let cutStart: THREE.Vector3 | null = null;
let activeCut: Cut | null = null;

/** Cut line implied by a drag from a to b (board-local). Line position follows the current pointer. */
function cutFrom(a: THREE.Vector3, b: THREE.Vector3): Cut | null {
  const { rows, cols } = game.level;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (Math.max(Math.abs(dx), Math.abs(dz)) < 0.45) return null;
  if (Math.abs(dx) >= Math.abs(dz)) {
    if (rows < 2) return null;
    const line = clamp(Math.round(b.z / CELL + rows / 2), 1, rows - 1);
    const from = clamp(Math.round((Math.min(a.x, b.x) + 0.001) / CELL + cols / 2), 0, cols);
    const to = clamp(Math.round((Math.max(a.x, b.x) - 0.001) / CELL + cols / 2), 0, cols);
    return to - from >= 1 ? { axis: 'h', line, from, to } : null;
  }
  if (cols < 2) return null;
  const line = clamp(Math.round(b.x / CELL + cols / 2), 1, cols - 1);
  const from = clamp(Math.round((Math.min(a.z, b.z) + 0.001) / CELL + rows / 2), 0, rows);
  const to = clamp(Math.round((Math.max(a.z, b.z) - 0.001) / CELL + rows / 2), 0, rows);
  return to - from >= 1 ? { axis: 'v', line, from, to } : null;
}

function onBoard(local: THREE.Vector3): boolean {
  const { rows, cols } = game.level;
  return Math.abs(local.x) <= cols / 2 + 0.5 + 0.01 && Math.abs(local.z) <= rows / 2 + 0.75 + 0.01;
}

canvas.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  if (mode !== 'idle' || winShown || e.button !== 0 || !e.isPrimary) return;
  const ndc = toNdc(e);
  const atStart = nearHint(e.clientX,e.clientY,true);
  guidedStroke = atStart && suggestion?.type==='cut';
  const id = guidedStroke ? -1 : atStart && suggestion && 'id' in suggestion
    ? suggestion.id : scene.pickPiece(ndc);
  if (id >= 0) {
    dragId = id;
    mode = 'drag';
    document.body.classList.add('dragging');
    activePointer = e.pointerId;
    const here = scene.pieceWorld(id)!;
    const hit = scene.pickPlane(ndc, here.y + .5)!;
    dragOffset.copy(here).sub(hit);
    scene.beginDrag(id, dragOffset);
    here.y = BOARD_T + 0.55;
    scene.setPieceWorld(id, here);
    sfx.pick();
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  const hit = scene.pickPlane(ndc, BOARD_T);
  if (!hit) return;
  const local = scene.boardLocal(hit);
  if (!onBoard(local)) return;
  // On blade chapters the knife is bolted: left-drag on empty space does nothing.
  // Cut with the right mouse button or the on-screen knife button.
  if (game.isBladeLevel) return;
  if (!game.canCut) {
    toast('刀已经用完了：撤销几步，或点重新开始');
    return;
  }
  activePointer = e.pointerId;
  cutStart = local;
  activeCut = null;
  mode = 'cut';
  document.body.classList.add('cutting');
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (mode === 'idle' || e.pointerId !== activePointer) return;
  const ndc = toNdc(e);
  if (mode === 'drag') {
    const hit = scene.pickPlane(ndc, BOARD_T + 0.55);
    if (!hit) return;
    hit.add(dragOffset);
    const piece = game.piece(dragId);
    if (!piece) return;
    const snap = nearHint(e.clientX,e.clientY,false) && suggestion && 'id' in suggestion && suggestion.id===dragId ? suggestion : null;
    const target = snap?.type==='place' ? snap : snap?.type==='move' ? null : scene.targetCell(piece, hit);
    const boardTarget = snap?.type==='move' ? snap : game.canMove(dragId) ? scene.boardTargetCell(piece, hit) : null;
    pending = target;
    boardPending = boardTarget;
    if (target) {
      const snapped = scene.placedWorld(piece, target.br, target.bc);
      snapped.y = BOARD_T + 0.55;
      scene.setPieceWorld(dragId, snapped);
      scene.setTint(dragId, game.canPlace(dragId, target.br, target.bc) ? 'ok' : 'bad');
    } else if (boardTarget) {
      const snapped = scene.boardHomeWorld(piece, boardTarget.r0, boardTarget.c0);
      snapped.y = BOARD_T + 0.55;
      scene.setPieceWorld(dragId, snapped);
      scene.setTint(dragId, game.canMoveTo(dragId, boardTarget.r0, boardTarget.c0) ? 'ok' : 'bad');
    } else {
      scene.setPieceWorld(dragId, hit);
      scene.setTint(dragId, 'none');
    }
    return;
  }
  const hit = scene.pickPlane(ndc, BOARD_T);
  if (!hit || !cutStart) return;
  activeCut = guidedStroke && suggestion?.type==='cut' && nearHint(e.clientX,e.clientY,false)
    ? suggestion.cut : cutFrom(cutStart, scene.boardLocal(hit));
  scene.showCut(activeCut);
});

function endPointer(commit: boolean) {
  if (mode === 'drag') {
    const id=dragId;
    scene.endDrag(id);
    const target=pending;
    const board=boardPending;
    let ok=false;
    if (commit && target) {
      ok=doPlace(id,target.br,target.bc);
      if (!ok && !game.canPlace(id,target.br,target.bc)) {
        sfx.bad();
        toast(game.placeError(id,target.br,target.bc) ?? '这里放不下，换个位置试试');
      }
    } else if (commit && board && game.canMoveTo(id,board.r0,board.c0)) {
      ok=doMove(id,board.r0,board.c0);
    } else if (commit && !board && game.placed.has(id)) {
      // Dropping outside the box can return a fixed piece, but a tap, invalid
      // box drop, or interrupted gesture always leaves the old placement intact.
      const p = game.piece(id)!;
      if (scene.boardTargetCell(p, scene.pieceWorld(id)!)) {
        if (game.unplace(id)) {
          saveSession({type:'return',id});
          updateHud();
        } else toast('原位已被占用，请先挪开砧板上的食材');
      }
    }
    if (!ok) scene.settle(game,id,'glide');
    dragId = -1;
    pending = null;
    boardPending = null;
  } else if (mode === 'cut') {
    scene.showCut(null);
    if (commit && activeCut) doCut(activeCut);
    activeCut = null;
    cutStart = null;
  }
  mode = 'idle';
  activePointer = null;
  document.body.classList.remove('dragging', 'cutting');
}

canvas.addEventListener('pointerup', e=>{if (e.pointerId === activePointer) endPointer(true);});
for (const type of ['pointercancel','lostpointercapture']) {
  canvas.addEventListener(type,e=>{if ((e as PointerEvent).pointerId===activePointer) endPointer(false);});
}
window.addEventListener('blur',()=>endPointer(false));
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!winShown && game.isBladeLevel && mode === 'idle') doBladeCut();
});

// ---------- buttons ----------

$('btn-blade').addEventListener('click', () => {
  if (mode !== 'idle') return;
  sfx.unlock();
  doBladeCut();
});
$('btn-rotate').addEventListener('click', () => {
  if (mode !== 'idle') return;
  sfx.unlock();
  doRotateBlade();
});
function rewind(redo: boolean) {
  if(mode!=='idle' || winShown) return;
  if(redo ? game.redo() : game.undo()) {
    const a=(redo?undone:trail).pop();
    if(a) (redo?trail:undone).push(a);
    sfx.unlock();
    sfx.click();
    saveSession();
    refresh();
  }
}
$('btn-undo').addEventListener('click',()=>rewind(false));
$('btn-redo').addEventListener('click',()=>rewind(true));
$('btn-guide').addEventListener('click',()=>{
  if(mode!=='idle' || winShown) return;
  guideOn=!guideOn;
  updateHud();
});
$('btn-reset').addEventListener('click', () => {
  if (mode !== 'idle' || winShown) return;
  sfx.unlock();
  sfx.click();
  game.reset();
  trail=[];
  undone=[];
  saveSession();
  refresh();
  toast('重新开始这一关');
});
$('btn-menu').addEventListener('click', () => {
  if(mode!=='idle' || winShown) return;
  sfx.unlock();
  sfx.click();
  showMenu();
});
$('btn-rules').addEventListener('click',()=>{
  $('btn-start').textContent='返回选关';
  $('tut').hidden=false;
});
document.addEventListener('keydown',e=>{
  if(e.repeat || e.altKey) return;
  if(e.key==='Escape'){
    if(!$('tut').hidden) $('btn-start').click();
    else if(!$('menu').hidden) $('btn-close-menu').click();
    else endPointer(false);
    return;
  }
  if (mode!=='idle' || winShown || !$('tut').hidden || !$('menu').hidden) return;
  const key=e.key.toLowerCase();
  if ((e.ctrlKey||e.metaKey) && (key==='z'||key==='y')) {
    e.preventDefault();
    rewind(key==='y'||e.shiftKey);
  } else if (!e.ctrlKey && !e.metaKey && key==='h') $('btn-guide').click();
});
$('btn-close-menu').addEventListener('click', () => {
  sfx.click();
  $('menu').hidden = true;
  if(winShown) $('win').hidden=false;
});
$('btn-replay').addEventListener('click', () => {
  sfx.click();
  loadLevel(game.level.id);
});
$('btn-next').addEventListener('click', () => {
  sfx.click();
  const next = LEVELS.find((l) => l.id === game.level.id + 1);
  const missing = nextUnfinished();
  if (Object.keys(stars).length===LEVELS.length) {
    $('win').hidden = true;
    showMenu();
  } else if (next || missing) loadLevel((next ?? missing)!.id);
});
function syncSoundIcon() {
  $('icon-sound-on').toggleAttribute('hidden', sfx.muted);
  $('icon-sound-off').toggleAttribute('hidden', !sfx.muted);
}
$('btn-sound').addEventListener('click', () => {
  sfx.unlock();
  sfx.setMuted(!sfx.muted);
  sfx.click();
  syncSoundIcon();
});
syncSoundIcon();
for (const id of ['menu-hero', 'tut-hero']) $(id).setAttribute('src', heroUrl);

$('btn-start').addEventListener('click', () => {
  sfx.unlock();
  sfx.click();
  store.set('bento-seen', '1');
  $('tut').hidden = true;
});

// ---------- boot & loop ----------

// When the window shape changes, pieces follow their board / box to the new layout.
scene.onLayout = () => {
  if(mode!=='idle') endPointer(false);
  scene.sync(game);
  paintHint();
};


const fit = () => scene.resize(window.innerWidth, window.innerHeight);
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', () => window.setTimeout(fit, 120));

/** Called once the painted textures are in memory, so the first visible frame is complete. */
function startGame() {
  fit();
  const resume = !captureMode && !params.has('level') && restoreSession();
  loadLevel(Number(params.get('level')) || 1,resume);
  if (!store.get('bento-seen')) $('tut').hidden = false;
}

// Test / automation hook (same code paths as the UI).
const api = {
  get ready() {
    return ready;
  },
  level: () => game.level.id,
  cuts: () => game.cuts,
  hint: () => suggestion,
  stars: () => game.stars(),
  moves: () => game.moves,
  solved: () => game.solved(),
  isBlade: () => game.isBladeLevel,
  isRotatable: () => game.isRotatable,
  bladeAngle: () => game.bladeAngle,
  blade: () => game.level.blade ?? null,
  activeBlade: () => game.activeBlade(),
  rotateBlade: () => doRotateBlade(),
  bladeCut: () => doBladeCut(),
  bladeCutAt: (align: { id: number; line: number; offset: number }[], angle = 0) => {
    if (mode === 'drag') return false;
    const before = new Set(game.pieces.map((p) => p.id));
    if (!game.canCut) return false;
    if (!game.bladeCutAt(align, angle)) return false;
    const pop = new Set(game.pieces.filter((p) => !before.has(p.id)).map((p) => p.id));
    sfx.cut();
    scene.burst(scene.bladeWorld(), '#fff3e0', 12, 1);
    refresh(pop);
    return true;
  },
  pieces: () => game.pieces.map((p) => ({ id: p.id, food: p.food, cells: p.cells.map((c) => [c[0], c[1]]), movable: !!p.movable, sigils: p.sigils ?? [], placed: game.placed.get(p.id) ?? null })),
  cut: (c: Cut) => doCut(c),
  /** Cut while aligning movable pieces (solver playback). */
  flexCut: (c: Cut, align: { id: number; line: number }[]) => {
    if (mode === 'drag') return false;
    const before = new Set(game.pieces.map((p) => p.id));
    if (!game.canCut) return false;
    if (!game.flexCut(c, align)) return false;
    const pop = new Set(game.pieces.filter((p) => !before.has(p.id)).map((p) => p.id));
    sfx.cut();
    scene.burst(scene.cutWorld(c), '#fff3e0', 12, 1);
    refresh(pop);
    return true;
  },
  moveTo: (id: number, r0: number, c0: number) => doMove(id, r0, c0),
  place: (id: number, br: number, bc: number) => doPlace(id, br, bc),
  load: (id: number) => loadLevel(id),
  // screen-space helpers for the automated pointer test
  piecePoint: (id: number) => {
    const p = game.piece(id);
    const w = scene.homeWorld(p!);
    w.y += 0.25;
    return scene.screenOf(w);
  },
  dragPoint: (id: number, br: number, bc: number) => scene.dragPointFor(game.piece(id)!, br, bc),
  movePoint: (id: number, r0: number, c0: number) => scene.movePointFor(game.piece(id)!, r0, c0),
  boardPoint: (x: number, z: number) => scene.boardPointLocal(x, z),
  /** Renders `seconds` of animation in fixed steps (capture mode only). */
  step: (seconds: number, dt = 1 / 30) => {
    for (let t = 0; t < seconds; t += dt) scene.render(dt);
  },
};
(window as unknown as { __bento: typeof api }).__bento = api;

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  scene.render(dt);
  sfx.update(dt);
  if (assetsReady) ready = true;
}

if (captureMode) {
  // no live loop: the capture script calls __bento.step() and screenshots after each call
  // (ready is set once the textures have preloaded, see above)
} else {
  scene.renderer.setAnimationLoop(frame);
}
