import './style.css';
import * as THREE from 'three';
import { CHAPTERS, LEVELS } from './game/levels.ts';
import { Game } from './game/game.ts';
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
const LOCK = '<svg viewBox="0 0 24 24" style="width:18px;height:18px;fill:none;stroke:#c9b08a;stroke-width:2.2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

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

let stars: Record<string, number> = {};
try {
  stars = JSON.parse(store.get('bento-stars') ?? '{}') as Record<string, number>;
} catch {
  stars = {};
}

let game = new Game(LEVELS[0]);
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
  $ ('btn-undo').toggleAttribute('disabled', !game.canUndo);
}

let toastTimer = 0;
function toast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 1600);
}

// every level can be opened straight away so the game is easy to test
const isUnlocked = (_id: number) => true;

function showMenu() {
  const wrap = $('chapters');
  wrap.innerHTML = '';
  for (const ch of CHAPTERS) {
    const sec = document.createElement('div');
    sec.className = 'chapter';
    const h = document.createElement('h3');
    h.textContent = `第 ${ch.id} 章 · ${ch.name}`;
    const grid = document.createElement('div');
    grid.className = 'levels';
    for (const lv of LEVELS.filter((l) => l.chapter === ch.id)) {
      const b = document.createElement('button');
      const got = stars[String(lv.id)] ?? 0;
      const locked = !isUnlocked(lv.id);
      b.className = `lvl${locked ? ' locked' : ''}`;
      b.innerHTML = locked ? `${lv.id}<span class="mini">${LOCK}</span>` : `${lv.id}<span class="mini">${[0, 1, 2].map((i) => STAR.replace('<svg', i < got ? '<svg class="on"' : '<svg')).join('')}</span>`;
      if (!locked) b.addEventListener('click', () => { sfx.unlock(); sfx.click(); loadLevel(lv.id); });
      grid.appendChild(b);
    }
    sec.append(h, grid);
    wrap.appendChild(sec);
  }
  $('menu').hidden = false;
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
  const next = LEVELS.find((l) => l.id === game.level.id + 1);
  $('btn-next').textContent = next ? '下一关' : `全部通关！共 ${total} 颗星`;
  $('win').hidden = false;
  if (n > 0) {
    stars[String(game.level.id)] = Math.max(n, stars[String(game.level.id)] ?? 0);
    store.set('bento-stars', JSON.stringify(stars));
  }
}

// ---------- level flow ----------

function loadLevel(id: number) {
  const level = LEVELS.find((l) => l.id === id) ?? LEVELS[0];
  game = new Game(level);
  winShown = false;
  mode = 'idle';
  scene.setLevel(level);
  scene.sync(game);
  $('hint').textContent = level.hint;
  $('menu').hidden = true;
  $('win').hidden = true;
  updateHud();
}

function refresh(pop?: Set<number>) {
  scene.sync(game, pop);
  scene.setBladeAngle(game.bladeAngle, game.level.blade);
  updateHud();
}

function afterPlace() {
  if (!game.solved() || winShown) return;
  winShown = true;
  $('hint').textContent = '便当装满了！';
  window.setTimeout(() => {
    scene.celebrate();
    sfx.win();
  }, 260);
  window.setTimeout(showWin, 1000);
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
  if (!game.canCut && !game.solved()) {
    $ ('hint').textContent = '刀用完了。撤销几步换一种切法，或者点重新开始。';
    window.setTimeout(() => toast('刀用完了，先撤销几步'), 350);
  }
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
  if (!game.canCut && !game.solved()) {
    $('hint').textContent = '刀用完了。撤销几步换一种切法，或者点重新开始。';
    window.setTimeout(() => toast('刀用完了，先撤销几步'), 350);
  }
  return true;
}

/** Swing a rotatable blade rig between its two fixed orientations (free action). */
function doRotateBlade(): boolean {
  if (mode === 'drag' || !game.isRotatable) return false;
  if (!game.rotateBlade()) return false;
  scene.setBladeAngle(game.bladeAngle, game.level.blade);
  sfx.click();
  scene.burst(scene.bladeWorld(), '#ffd166', 8, 0.8);
  updateHud();
  return true;
}

function doPlace(id: number, br: number, bc: number): boolean {
  if (!game.place(id, br, bc)) return false;
  scene.settle(game, id, 'drop');
  sfx.place();
  updateHud();
  afterPlace();
  return true;
}

/** Repositions a movable ingredient on the cutting board (a free action). */
function doMove(id: number, r0: number, c0: number): boolean {
  if (!game.moveTo(id, r0, c0)) return false;
  scene.settle(game, id, 'glide');
  sfx.place();
  refresh();
  return true;
}

// ---------- pointer input ----------

const toNdc = (e: PointerEvent) => new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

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
  if (mode !== 'idle') return;
  const ndc = toNdc(e);
  const id = scene.pickPiece(ndc);
  if (id >= 0) {
    dragId = id;
    mode = 'drag';
    document.body.classList.add('dragging');
    if (game.placed.has(id)) game.unplace(id);
    scene.beginDrag(id, dragOffset);
    const here = scene.pieceWorld(id)!;
    const hit = scene.pickPlane(ndc, here.y)!;
    dragOffset.copy(here).sub(hit);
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
  cutStart = local;
  activeCut = null;
  mode = 'cut';
  document.body.classList.add('cutting');
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (mode === 'idle') return;
  const ndc = toNdc(e);
  if (mode === 'drag') {
    const hit = scene.pickPlane(ndc, BOARD_T + 0.55);
    if (!hit) return;
    hit.add(dragOffset);
    const piece = game.piece(dragId);
    if (!piece) return;
    const target = scene.targetCell(piece, hit);
    const boardTarget = game.canMove(dragId) ? scene.boardTargetCell(piece, hit) : null;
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
  activeCut = cutFrom(cutStart, scene.boardLocal(hit));
  scene.showCut(activeCut);
});

function endPointer() {
  if (mode === 'drag') {
    const id = dragId;
    const target = pending;
    const boardTarget = boardPending;
    const ok = !!target && game.canPlace(id, target.br, target.bc);
    const moveOk = !target && !!boardTarget && game.canMoveTo(id, boardTarget.r0, boardTarget.c0);
    scene.endDrag(id);
    if (ok && target) {
      doPlace(id, target.br, target.bc);
    } else if (moveOk && boardTarget) {
      doMove(id, boardTarget.r0, boardTarget.c0);
    } else {
      scene.settle(game, id, 'glide');
      if (target) {
        sfx.bad();
        toast(game.placeError(id, target.br, target.bc) ?? '这里放不下，换个位置试试');
      }
    }
    dragId = -1;
    pending = null;
    boardPending = null;
  } else if (mode === 'cut') {
    scene.showCut(null);
    if (activeCut) doCut(activeCut);
    activeCut = null;
    cutStart = null;
  }
  mode = 'idle';
  document.body.classList.remove('dragging', 'cutting');
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (game.isBladeLevel && mode === 'idle') doBladeCut();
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
$('btn-undo').addEventListener('click', () => {
  if (mode !== 'idle') return;
  sfx.unlock();
  if (game.undo()) {
    sfx.click();
    refresh();
  }
});
$('btn-reset').addEventListener('click', () => {
  if (mode !== 'idle') return;
  sfx.unlock();
  game.reset();
  sfx.click();
  refresh();
  $('hint').textContent = game.level.hint;
  toast('重新开始这一关');
});
$('btn-menu').addEventListener('click', () => {
  sfx.unlock();
  sfx.click();
  showMenu();
});
$('btn-close-menu').addEventListener('click', () => {
  sfx.click();
  $('menu').hidden = true;
});
$('btn-replay').addEventListener('click', () => {
  sfx.click();
  loadLevel(game.level.id);
});
$('btn-next').addEventListener('click', () => {
  sfx.click();
  const next = LEVELS.find((l) => l.id === game.level.id + 1);
  if (next) loadLevel(next.id);
  else {
    $('win').hidden = true;
    showMenu();
  }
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
scene.onLayout = () => scene.sync(game);


const fit = () => scene.resize(window.innerWidth, window.innerHeight);
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', () => window.setTimeout(fit, 120));

/** Called once the painted textures are in memory, so the first visible frame is complete. */
function startGame() {
  fit();
  loadLevel(Number(params.get('level')) || 1);
  if (!store.get('bento-seen')) $('tut').hidden = false;
}

// Test / automation hook (same code paths as the UI).
const api = {
  get ready() {
    return ready;
  },
  level: () => game.level.id,
  cuts: () => game.cuts,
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
