import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Game } from './game.ts';
import type { BladeSpec, Cell, Cut, LevelDef, Piece } from './model.ts';
import { bbox } from './model.ts';
import { foodOf } from './foods.ts';
import { foodFromCode, boxSigilAt, boxSigilGroups, sigilGroups } from './model.ts';
import { buildPieceGeometry } from './geometry.ts';
import { getTexture, sigilInk, sigilTexture, tiled } from './textures.ts';

export const CELL = 1;
export const PIECE_H = 0.5;
export const BOARD_T = 0.16;
export const BOX_FLOOR = 0.12;
export const DRAG_LIFT = 0.55;
const BOX_RIM = 0.46;
const BEVEL = 0.06;
const GAP = 0.07;
const FOV = 40;

interface PieceView {
  piece: Piece;
  group: THREE.Group;
  capMat: THREE.MeshStandardMaterial;
  sideMat: THREE.MeshStandardMaterial;
}

interface Tween {
  obj: THREE.Object3D;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  kind: 'drop' | 'glide';
}

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

type Tint = 'none' | 'ok' | 'bad';

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

function gridTexture(cols: number, rows: number): THREE.CanvasTexture {
  const px = 64;
  const c = document.createElement('canvas');
  c.width = cols * px;
  c.height = rows * px;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(110,70,30,0.42)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, c.width - 3, c.height - 3);
  ctx.strokeStyle = 'rgba(110,70,30,0.22)';
  ctx.lineWidth = 2;
  for (let i = 1; i < cols; i++) {
    ctx.beginPath();
    ctx.moveTo(i * px, 0);
    ctx.lineTo(i * px, c.height);
    ctx.stroke();
  }
  for (let i = 1; i < rows; i++) {
    ctx.beginPath();
    ctx.moveTo(0, i * px);
    ctx.lineTo(c.width, i * px);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Sticker quads for one emblem. A straight two/three-cell emblem draws one wide sticker;
 * shaped emblems (L / T / 王 / #) draw one sticker per marked cell so the shape stays legible
 * and no picture bleeds into cells the emblem does not own.
 */
function sigilQuads(cells: Cell[], edge = 0.1): { r: number; c: number; w: number; h: number }[] {
  const b = bbox(cells);
  const rows = b.maxR - b.minR + 1;
  const cols = b.maxC - b.minC + 1;
  if (cells.length === rows * cols) {
    return [{ r: (b.minR + b.maxR) / 2, c: (b.minC + b.maxC) / 2, w: cols * CELL - edge, h: rows * CELL - edge }];
  }
  return cells.map(([r, c]) => ({ r, c, w: CELL * 0.7, h: CELL * 0.7 }));
}

/** Owns the three.js scene: table, wall, cutting board, bento box and the ingredient blocks. */
export class BentoScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private table: THREE.Mesh;
  private boardGroup = new THREE.Group();
  private boxGroup = new THREE.Group();
  private piecesGroup = new THREE.Group();
  private decor = new THREE.Group();
  private cutLine = new THREE.Group();
  private bladeGroup = new THREE.Group();
  private pieceViews = new Map<number, PieceView>();
  private geoCache = new Map<string, THREE.ExtrudeGeometry>();
  private tweens: Tween[] = [];
  private particles: Particle[] = [];
  private level: LevelDef | null = null;
  private bladeAngle = 0;
  private width = 1;
  private height = 1;
  private tableMat: THREE.MeshStandardMaterial;
  /** Called after the play area moves (resize / orientation change) so pieces can be re-homed. */
  onLayout: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    // transparent canvas: the painted kitchen is the page background behind it (see style.css)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    const hemi = new THREE.HemisphereLight('#fff6e6', '#a97f5c', 1.7);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff1d8', 2.7);
    sun.position.set(-7, 18, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -18;
    sun.shadow.camera.right = 18;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 60;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.scene.add(sun.target);

    const fill = new THREE.DirectionalLight('#ffe9f0', 0.5);
    fill.position.set(8, 6, -4);
    this.scene.add(fill);

    this.tableMat = new THREE.MeshStandardMaterial({ roughness: 0.92 });
    this.table = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.tableMat);
    this.table.receiveShadow = true;
    this.scene.add(this.table);

    this.scene.add(this.boardGroup, this.boxGroup, this.piecesGroup, this.decor);
    this.boardGroup.add(this.bladeGroup);

    const under = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#4a2a12', transparent: true, opacity: 0.45, depthTest: false }));
    const over = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthTest: false }));
    under.rotation.x = -Math.PI / 2;
    over.rotation.x = -Math.PI / 2;
    over.position.y = 0.004;
    under.renderOrder = 20;
    over.renderOrder = 21;
    this.cutLine.add(under, over);
    this.cutLine.visible = false;
    this.boardGroup.add(this.cutLine);

    const pgeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
    for (let i = 0; i < 28; i++) {
      const mesh = new THREE.Mesh(pgeo, new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      mesh.visible = false;
      this.scene.add(mesh);
      this.particles.push({ mesh, vel: new THREE.Vector3(), life: 0 });
    }
  }

  // ---------- level construction ----------

  setLevel(level: LevelDef) {
    this.level = level;
    this.tweens.length = 0;
    this.dragging.clear();
    this.showCut(null);
    for (const v of this.pieceViews.values()) this.disposeView(v);
    this.pieceViews.clear();
    for (const g of [this.boardGroup, this.boxGroup, this.decor]) {
      for (const child of [...g.children]) {
        if (child === this.cutLine || child === this.bladeGroup) continue;
        g.remove(child);
        disposeTree(child);
      }
    }
    this.buildBoard();
    this.buildBox();
    this.buildDecor();
    this.buildBlade();
    this.layout();
  }

  /** Persistent marker for the bolted blade on blade chapters. */
  private buildBlade() {
    this.bladeAngle = 0;
    this.renderBlade();
  }

  /** Re-render the blade marker after the rig is rotated. */
  setBladeAngle(angle: number, _rig: unknown) {
    if (angle === this.bladeAngle) return;
    this.bladeAngle = angle;
    this.renderBlade();
  }

  private renderBlade() {
    for (const child of [...this.bladeGroup.children]) {
      this.bladeGroup.remove(child);
      disposeTree(child);
    }
    const rig = this.level?.blade;
    if (!rig) return;
    const variants = rig.rotateTo ? [rig, rig.rotateTo] : [rig];
    const blade: BladeSpec = variants[this.bladeAngle] ?? rig;
    const { rows, cols } = this.level!;
    const win = blade.to - blade.from;
    const mid = ((blade.from + blade.to) / 2 - (blade.axis === 'v' ? rows : cols) / 2) * CELL;
    const line = blade.axis === 'v' ? (blade.line - cols / 2) * CELL : (blade.line - rows / 2) * CELL;
    const len = win * CELL;

    // soft glowing band over the sweep window
    const band = new THREE.Mesh(
      new THREE.PlaneGeometry(blade.axis === 'v' ? CELL * 0.92 : len, blade.axis === 'v' ? len : CELL * 0.92),
      new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.22, depthWrite: false }),
    );
    band.rotation.x = -Math.PI / 2;
    band.position.set(blade.axis === 'v' ? line : mid, BOARD_T + 0.006, blade.axis === 'v' ? mid : line);
    band.renderOrder = 2;

    // the steel blade itself, sitting across the window
    const steel = new THREE.Mesh(
      new RoundedBoxGeometry(blade.axis === 'v' ? 0.1 : len, 0.07, blade.axis === 'v' ? len : 0.1, 2, 0.02),
      new THREE.MeshStandardMaterial({ color: '#dfe7ee', roughness: 0.25, metalness: 0.75, emissive: '#6b7a88', emissiveIntensity: 0.35 }),
    );
    steel.position.set(blade.axis === 'v' ? line : mid, BOARD_T + PIECE_H + 0.06, blade.axis === 'v' ? mid : line);
    steel.castShadow = true;

    // two brass end-stops so the fixed length reads clearly
    const capMat = new THREE.MeshStandardMaterial({ color: '#c99a2e', roughness: 0.4, metalness: 0.4 });
    const capGeo = new THREE.BoxGeometry(blade.axis === 'v' ? 0.26 : 0.14, 0.14, blade.axis === 'v' ? 0.14 : 0.26);
    for (const s of [-1, 1]) {
      const along = mid + s * (len / 2);
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(blade.axis === 'v' ? line : along, BOARD_T + PIECE_H + 0.06, blade.axis === 'v' ? along : line);
      this.bladeGroup.add(cap);
    }
    this.bladeGroup.add(band, steel);
  }

  private buildBoard() {
    const { rows, cols } = this.level!;
    const bw = cols * CELL + 1.0;
    const bd = rows * CELL + 1.5;
    const board = new THREE.Mesh(
      new RoundedBoxGeometry(bw, BOARD_T, bd, 4, 0.06),
      new THREE.MeshStandardMaterial({ map: tiled('wood_board', bw, bd, 3.2), roughness: 0.9 }),
    );
    board.position.y = BOARD_T / 2;
    board.castShadow = true;
    board.receiveShadow = true;
    this.boardGroup.add(board);
    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(cols * CELL, rows * CELL),
      new THREE.MeshBasicMaterial({ map: gridTexture(cols, rows), transparent: true, opacity: 0.55, depthWrite: false }),
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = BOARD_T + 0.003;
    grid.renderOrder = 1;
    this.boardGroup.add(grid);
  }

  private buildBox() {
    const box = this.level!.box;
    const rows = box.length;
    const cols = box[0].length;
    const w = cols * CELL;
    const d = rows * CELL;
    const rimMat = new THREE.MeshStandardMaterial({ map: tiled('wood_box', w + 0.8, BOX_RIM, 1.4), roughness: 0.85 });
    const lacquer = new THREE.MeshStandardMaterial({ color: '#7c2f22', roughness: 0.6 });

    const base = new THREE.Mesh(new RoundedBoxGeometry(w + 0.8, 0.1, d + 0.8, 3, 0.04), lacquer);
    base.position.y = 0.05;
    base.castShadow = true;
    base.receiveShadow = true;
    this.boxGroup.add(base);

    const floor = new THREE.Mesh(new THREE.BoxGeometry(w, BOX_FLOOR, d), new THREE.MeshStandardMaterial({ color: '#4b241a', roughness: 0.95 }));
    floor.position.y = BOX_FLOOR / 2;
    floor.receiveShadow = true;
    this.boxGroup.add(floor);

    const sideGeo = new RoundedBoxGeometry(0.32, BOX_RIM, d + 0.8, 3, 0.06);
    for (const sx of [-1, 1]) {
      const m = new THREE.Mesh(sideGeo, rimMat);
      m.position.set(sx * (w / 2 + 0.24), BOX_RIM / 2, 0);
      m.castShadow = true;
      m.receiveShadow = true;
      this.boxGroup.add(m);
    }
    const capGeo = new RoundedBoxGeometry(w + 0.16, BOX_RIM, 0.32, 3, 0.06);
    for (const sz of [-1, 1]) {
      const m = new THREE.Mesh(capGeo, rimMat);
      m.position.set(0, BOX_RIM / 2, sz * (d / 2 + 0.24));
      m.castShadow = true;
      m.receiveShadow = true;
      this.boxGroup.add(m);
    }

    const blockGeo = new RoundedBoxGeometry(CELL, BOX_RIM, CELL, 3, 0.06);
    const inlayGeo = new THREE.PlaneGeometry(CELL - 0.1, CELL - 0.1);
    const inlayMat = new THREE.MeshStandardMaterial({ color: '#6a3226', roughness: 0.95 });
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c + 0.5 - cols / 2) * CELL;
        const z = (r + 0.5 - rows / 2) * CELL;
        const ch = box[r][c];
        if (ch === '#') {
          const m = new THREE.Mesh(blockGeo, rimMat);
          m.position.set(x, BOX_RIM / 2, z);
          m.castShadow = true;
          m.receiveShadow = true;
          this.boxGroup.add(m);
        } else {
          const m = new THREE.Mesh(inlayGeo, inlayMat);
          m.rotation.x = -Math.PI / 2;
          m.position.set(x, BOX_FLOOR + 0.003, z);
          m.receiveShadow = true;
          this.boxGroup.add(m);
          if (!boxSigilAt(box, r, c) && ch !== '.') {
            // printed food pattern: a tinted frame with a faded stamp of the food's own texture
            const food = foodOf(foodFromCode(ch));
            const frame = new THREE.Mesh(inlayGeo, new THREE.MeshBasicMaterial({ color: food.side, transparent: true, opacity: 0.85, depthWrite: false }));
            frame.scale.setScalar(1.06);
            frame.rotation.x = -Math.PI / 2;
            frame.position.set(x, BOX_FLOOR + 0.005, z);
            frame.renderOrder = 2;
            const stamp = new THREE.Mesh(
              new THREE.PlaneGeometry(CELL - 0.2, CELL - 0.2),
              new THREE.MeshBasicMaterial({ map: getTexture(foodFromCode(ch)), color: '#d9c2a6', transparent: true, opacity: 0.8, depthWrite: false }),
            );
            stamp.rotation.x = -Math.PI / 2;
            stamp.position.set(x, BOX_FLOOR + 0.006, z);
            stamp.renderOrder = 3;
            this.boxGroup.add(frame, stamp);
          }
        }
      }
    }

    // One emblem per code: rectangular groups get one wide stamp, shaped groups get a stamp
    // on every target cell so a 王 / # target reads as the exact cells that must be filled.
    for (const [code, cells] of boxSigilGroups(box)) {
      for (const q of sigilQuads(cells)) {
        const cx = (q.c + 0.5 - cols / 2) * CELL;
        const cz = (q.r + 0.5 - rows / 2) * CELL;
        const frame = new THREE.Mesh(
          new THREE.PlaneGeometry(q.w, q.h),
          new THREE.MeshBasicMaterial({ color: sigilInk(code), transparent: true, opacity: 0.5, depthWrite: false }),
        );
        frame.rotation.x = -Math.PI / 2;
        frame.position.set(cx, BOX_FLOOR + 0.005, cz);
        frame.renderOrder = 2;
        const stamp = new THREE.Mesh(
          new THREE.PlaneGeometry(q.w, q.h),
          new THREE.MeshBasicMaterial({ map: sigilTexture(code), transparent: true, opacity: 0.62, depthWrite: false }),
        );
        stamp.rotation.x = -Math.PI / 2;
        stamp.position.set(cx, BOX_FLOOR + 0.007, cz);
        stamp.renderOrder = 3;
        this.boxGroup.add(frame, stamp);
      }
    }
  }

  private buildDecor() {
    const wood = new THREE.MeshStandardMaterial({ color: '#c8985f', roughness: 0.8 });
    const stickGeo = new THREE.CylinderGeometry(0.045, 0.075, 4.6, 10);
    for (const dx of [-0.13, 0.13]) {
      const stick = new THREE.Mesh(stickGeo, wood);
      stick.rotation.x = Math.PI / 2;
      stick.position.set(dx, 0.075, 0);
      stick.castShadow = true;
      this.decor.add(stick);
    }

    const cloth = new THREE.Mesh(new RoundedBoxGeometry(2.4, 0.05, 2.4, 2, 0.02), new THREE.MeshStandardMaterial({ color: '#f6d7c3', roughness: 1 }));
    cloth.rotation.y = 0.25;
    cloth.position.set(7.5, 0.025, 0.4);
    cloth.receiveShadow = true;
    cloth.castShadow = true;
    this.decor.add(cloth);

    const cup = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.5, 0.8, 28), new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.5 }));
    body.position.y = 0.4;
    body.castShadow = true;
    body.receiveShadow = true;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.63, 0.6, 0.16, 28), new THREE.MeshStandardMaterial({ color: '#6f8f5a', roughness: 0.6 }));
    band.position.y = 0.5;
    const tea = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.02, 24), new THREE.MeshStandardMaterial({ color: '#8a9a3c', roughness: 0.3 }));
    tea.position.y = 0.78;
    cup.add(body, band, tea);
    cup.position.set(7.5, 0.05, 0.4);
    this.decor.add(cup);

    const dish = new THREE.Group();
    const dbody = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.7, 0.24, 28), new THREE.MeshStandardMaterial({ color: '#3d3a36', roughness: 0.5 }));
    dbody.position.y = 0.12;
    dbody.castShadow = true;
    dbody.receiveShadow = true;
    const soy = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.66, 0.02, 24), new THREE.MeshStandardMaterial({ color: '#1d120c', roughness: 0.2 }));
    soy.position.y = 0.235;
    dish.add(dbody, soy);
    dish.position.set(9.2, 0, -1.4);
    this.decor.add(dish);
  }

  // ---------- layout & camera ----------

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.layout();
  }

  private layout() {
    if (!this.level) return;
    const { rows, cols, box } = this.level;
    const aspect = this.width / this.height;
    const bw = cols * CELL + 1.0;
    const bd = rows * CELL + 1.5;
    const xw = box[0].length * CELL + 0.8;
    const xd = box.length * CELL + 0.8;
    const gap = 1.0;
    const stacked = aspect < 1.05;
    let extX: number;
    let extZ: number;
    if (stacked) {
      const total = bd + gap + xd;
      this.boardGroup.position.set(0, 0, -total / 2 + bd / 2);
      this.boxGroup.position.set(0, 0, total / 2 - xd / 2);
      extX = Math.max(bw, xw);
      extZ = total;
    } else {
      const total = bw + gap + xw;
      this.boardGroup.position.set(-total / 2 + bw / 2, 0, 0);
      this.boxGroup.position.set(total / 2 - xw / 2, 0, 0);
      extX = total;
      extZ = Math.max(bd, xd);
    }
    const pitch = stacked ? 64 : 58;
    const tan = Math.tan((FOV * Math.PI) / 360);
    const marginX = stacked ? 1.1 : 2.0;
    const dist = Math.max((extX / 2 + marginX) / (tan * aspect), ((extZ / 2) * Math.sin((pitch * Math.PI) / 180) + 2.2) / tan);
    // look slightly past the play area so more of the painted kitchen shows above the table
    const target = new THREE.Vector3(0, 0, stacked ? -0.7 : -0.9);
    const dir = new THREE.Vector3(0, Math.sin((pitch * Math.PI) / 180), Math.cos((pitch * Math.PI) / 180));
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();

    // the table ends a little behind the board, so the painted kitchen shows above it
    const zFar = this.boardGroup.position.z - bd / 2 - 1.5;
    const tableDepth = 30;
    this.table.scale.set(90, 0.5, tableDepth);
    this.table.position.set(0, -0.25, zFar + tableDepth / 2);
    this.tableMat.map?.dispose();
    this.tableMat.map = tiled('wood_table', 90, tableDepth, 4.5);
    this.tableMat.needsUpdate = true;
    // the page background image is sized to end exactly at the table's far edge
    const edge = Math.max(60, Math.round(this.screenOf(new THREE.Vector3(0, 0, zFar)).y));
    // portrait: image spans the width and is `edge` tall; landscape: full width, natural aspect,
    // shifted up so its windowsill sits just above the table edge
    const full = (this.width * 1050) / 2016;
    document.body.style.setProperty('--wall-h', `${edge}px`);
    document.body.style.setProperty('--wall-top', `${Math.round(edge * 1.1 - full)}px`);

    // decor follows the play area: chopsticks beside the board; tea, cloth and soy dish
    // to the right of the box (landscape) or in a row below it (portrait)
    const d = this.decor.children;
    const bp = this.boardGroup.position;
    const xp = this.boxGroup.position;
    d[0].position.set(bp.x - bw / 2 - 1.05, 0.075, bp.z + 0.3);
    d[1].position.set(bp.x - bw / 2 - 0.75, 0.075, bp.z - 0.2);
    const teaX = stacked ? 1.5 : xp.x + xw / 2 + 1.4;
    const teaZ = stacked ? xp.z + xd / 2 + 1.25 : xp.z + 0.5;
    d[2].position.set(teaX, 0.025, teaZ);
    d[3].position.set(teaX, 0.05, teaZ);
    d[4].position.set(stacked ? -1.3 : xp.x + xw / 2 + 0.5, 0, stacked ? xp.z + xd / 2 + 1.1 : xp.z - 1.7);
    this.onLayout?.();
  }

  // ---------- pieces ----------

  private geometryFor(piece: Piece): THREE.ExtrudeGeometry {
    const key = [...piece.cells].map((c) => c.join(',')).sort().join(';');
    let geo = this.geoCache.get(key);
    if (!geo) {
      geo = buildPieceGeometry(piece.cells, CELL, PIECE_H, BEVEL, GAP);
      this.geoCache.set(key, geo);
    }
    return geo;
  }

  private makeView(piece: Piece): PieceView {
    const food = foodOf(piece.food);
    const capMat = new THREE.MeshStandardMaterial({ map: getTexture(piece.food), roughness: 0.82 });
    const sideMat = new THREE.MeshStandardMaterial({ color: food.side, roughness: 0.9 });
    const mesh = new THREE.Mesh(this.geometryFor(piece), [capMat, sideMat]);
    mesh.rotation.x = -Math.PI / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.pieceId = piece.id;
    const group = new THREE.Group();
    group.add(mesh);
    // One sticker per emblem code, centred on its cells. Straight multi-cell emblems keep a
    // single wide picture; shaped emblems get one sticker per cell so every marked cell is
    // identifiable after a cut. Stamps always follow their fragment.
    const b = bbox(piece.cells);
    const centerC = (b.minC + b.maxC + 1) / 2;
    const centerR = (b.minR + b.maxR + 1) / 2;
    for (const [code, cells] of sigilGroups(piece.sigils)) {
      for (const q of sigilQuads(cells, 0.07)) {
        const x = (q.c + 0.5 - centerC) * CELL;
        const z = (q.r + 0.5 - centerR) * CELL;
        const stamp = new THREE.Mesh(
          new THREE.PlaneGeometry(q.w, q.h),
          new THREE.MeshBasicMaterial({ map: sigilTexture(code), transparent: true, opacity: 0.96, depthWrite: false }),
        );
        stamp.rotation.x = -Math.PI / 2;
        stamp.position.set(x, PIECE_H + 0.02, z);
        stamp.renderOrder = 4;
        group.add(stamp);
      }
    }
    if (piece.movable && !piece.whole) {
      // a small brass "move" ring marks ingredients that can be repositioned on the board
      const b = bbox(piece.cells);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.14, 0.035, 8, 20),
        new THREE.MeshStandardMaterial({ color: '#d4a017', roughness: 0.5, metalness: 0.3 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set((b.minC - (b.minC + b.maxC + 1) / 2) * CELL - 0.1, PIECE_H + 0.02, (b.minR - (b.minR + b.maxR + 1) / 2) * CELL - 0.1);
      group.add(ring);
    }
    if (piece.whole) {
      // a string tied across the top marks an ingredient that cannot be cut
      const b = bbox(piece.cells);
      const h = b.maxR - b.minR + 1;
      const w = b.maxC - b.minC + 1;
      const along = w >= h;
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(along ? w * CELL - 0.16 : 0.14, 0.035, along ? 0.14 : h * CELL - 0.16),
        new THREE.MeshStandardMaterial({ color: '#b8352a', roughness: 0.7 }),
      );
      band.position.set(0, PIECE_H + 0.012, 0);
      band.castShadow = true;
      group.add(band);
    }
    return { piece, group, capMat, sideMat };
  }

  private disposeView(v: PieceView) {
    v.group.removeFromParent();
    v.capMat.dispose();
    v.sideMat.dispose();
  }

  /** Makes the 3D pieces match the model. Pieces in `pop` drop in with a little bounce. */
  sync(game: Game, pop?: Set<number>) {
    // State restoration and resize must supersede in-flight drop animations.
    this.tweens.length = 0;
    for (const v of this.pieceViews.values()) v.group.scale.setScalar(1);
    for (const [id, v] of this.pieceViews) {
      if (!game.piece(id)) {
        this.disposeView(v);
        this.pieceViews.delete(id);
      }
    }
    for (const piece of game.pieces) {
      let v = this.pieceViews.get(piece.id);
      if (!v) {
        v = this.makeView(piece);
        this.pieceViews.set(piece.id, v);
        this.piecesGroup.add(v.group);
      }
      v.piece = piece;
      const placed = game.placed.get(piece.id);
      const target = placed ? this.placedWorld(piece, placed.br, placed.bc) : this.homeWorld(piece);
      if (pop?.has(piece.id)) {
        v.group.position.copy(target);
        v.group.position.y += 0.5;
        this.tweens.push({ obj: v.group, from: v.group.position.clone(), to: target, t: 0, dur: 0.32, kind: 'drop' });
      } else if (!this.isDragging(piece.id)) {
        v.group.position.copy(target);
      }
      this.tint(v, 'none');
    }
  }

  private dragging = new Set<number>();

  private isDragging(id: number) {
    return this.dragging.has(id);
  }

  homeWorld(piece: Piece): THREE.Vector3 {
    const b = bbox(piece.cells);
    const x = ((b.minC + b.maxC + 1) / 2 - this.level!.cols / 2) * CELL;
    const z = ((b.minR + b.maxR + 1) / 2 - this.level!.rows / 2) * CELL;
    return this.boardGroup.position.clone().add(new THREE.Vector3(x, BOARD_T, z));
  }

  placedWorld(piece: Piece, br: number, bc: number): THREE.Vector3 {
    const b = bbox(piece.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    const x = (bc + w / 2 - this.level!.box[0].length / 2) * CELL;
    const z = (br + h / 2 - this.level!.box.length / 2) * CELL;
    return this.boxGroup.position.clone().add(new THREE.Vector3(x, BOX_FLOOR, z));
  }

  /** Box cell (top-left of the piece footprint) that best matches a world position, or null when clear of the box. */
  targetCell(piece: Piece, world: THREE.Vector3): { br: number; bc: number } | null {
    const b = bbox(piece.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    const rows = this.level!.box.length;
    const cols = this.level!.box[0].length;
    const lx = world.x - this.boxGroup.position.x;
    const lz = world.z - this.boxGroup.position.z;
    const bc = Math.round(lx / CELL + cols / 2 - w / 2);
    const br = Math.round(lz / CELL + rows / 2 - h / 2);
    if (bc >= cols || bc + w <= 0 || br >= rows || br + h <= 0) return null;
    return { br, bc };
  }

  /** Board cell (top-left of the footprint) that best matches a world position, for repositioning. */
  boardTargetCell(piece: Piece, world: THREE.Vector3): { r0: number; c0: number } | null {
    const b = bbox(piece.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    const rows = this.level!.rows;
    const cols = this.level!.cols;
    const lx = world.x - this.boardGroup.position.x;
    const lz = world.z - this.boardGroup.position.z;
    const c0 = Math.round(lx / CELL + cols / 2 - w / 2);
    const r0 = Math.round(lz / CELL + rows / 2 - h / 2);
    if (c0 + w <= 0 || c0 >= cols || r0 + h <= 0 || r0 >= rows) return null;
    return { r0, c0 };
  }

  /** Where a piece should sit on the board when its footprint starts at (r0, c0). */
  boardHomeWorld(piece: Piece, r0: number, c0: number): THREE.Vector3 {
    const b = bbox(piece.cells);
    const h = b.maxR - b.minR + 1;
    const w = b.maxC - b.minC + 1;
    const x = (c0 + w / 2 - this.level!.cols / 2) * CELL;
    const z = (r0 + h / 2 - this.level!.rows / 2) * CELL;
    return this.boardGroup.position.clone().add(new THREE.Vector3(x, BOARD_T, z));
  }

  private dragOffset = new THREE.Vector3();

  beginDrag(id: number, offset: THREE.Vector3) {
    this.dragOffset.copy(offset);
    this.pieceViews.get(id)?.group.scale.setScalar(1);
    this.dragging.add(id);
    this.tweens = this.tweens.filter((t) => t.obj !== this.pieceViews.get(id)?.group);
  }

  endDrag(id: number) {
    this.dragging.delete(id);
  }

  setPieceWorld(id: number, pos: THREE.Vector3) {
    const v = this.pieceViews.get(id);
    if (v) v.group.position.copy(pos);
  }

  pieceWorld(id: number): THREE.Vector3 | null {
    const v = this.pieceViews.get(id);
    return v ? v.group.position.clone() : null;
  }

  /** Centre of a cut segment, in world space (for the crumb burst). */
  cutWorld(cut: Cut): THREE.Vector3 {
    const { rows, cols } = this.level!;
    const mid = ((cut.from + cut.to) / 2 - (cut.axis === 'v' ? rows : cols) / 2) * CELL;
    const line = cut.axis === 'v' ? (cut.line - cols / 2) * CELL : (cut.line - rows / 2) * CELL;
    return this.boardGroup.position.clone().add(new THREE.Vector3(cut.axis === 'v' ? line : mid, BOARD_T + PIECE_H / 2, cut.axis === 'v' ? mid : line));
  }

  /** Centre of the active fixed blade window, in world space. */
  bladeWorld(): THREE.Vector3 {
    const rig = this.level!.blade!;
    const variants = rig.rotateTo ? [rig, rig.rotateTo] : [rig];
    const blade: BladeSpec = variants[this.bladeAngle] ?? rig;
    const { rows, cols } = this.level!;
    const mid = ((blade.from + blade.to) / 2 - (blade.axis === 'v' ? rows : cols) / 2) * CELL;
    const line = blade.axis === 'v' ? (blade.line - cols / 2) * CELL : (blade.line - rows / 2) * CELL;
    return this.boardGroup.position.clone().add(new THREE.Vector3(blade.axis === 'v' ? line : mid, BOARD_T + PIECE_H / 2, blade.axis === 'v' ? mid : line));
  }

  tint(v: PieceView, mode: Tint) {
    const color = mode === 'ok' ? '#2f9e44' : mode === 'bad' ? '#c0392b' : '#000000';
    const k = mode === 'none' ? 0 : 0.45;
    v.capMat.emissive.set(color);
    v.capMat.emissiveIntensity = k;
    v.sideMat.emissive.set(color);
    v.sideMat.emissiveIntensity = k;
  }

  setTint(id: number, mode: Tint) {
    const v = this.pieceViews.get(id);
    if (v) this.tint(v, mode);
  }

  /** Glides a piece to where the model says it belongs. */
  settle(game: Game, id: number, kind: 'drop' | 'glide' = 'glide') {
    const v = this.pieceViews.get(id);
    const piece = game.piece(id);
    if (!v || !piece) return;
    const placed = game.placed.get(id);
    const to = placed ? this.placedWorld(piece, placed.br, placed.bc) : this.homeWorld(piece);
    this.tint(v, 'none');
    this.tweens = this.tweens.filter(t => t.obj !== v.group);
    this.tweens.push({ obj: v.group, from: v.group.position.clone(), to, t: 0, dur: kind === 'drop' ? 0.22 : 0.3, kind });
  }

  celebrate() {
    const c = this.boxGroup.position.clone();
    c.y = 1;
    this.burst(c, '#ffd166', 28, 1.6);
    this.burst(c, '#ef476f', 28, 1.6);
    this.burst(c, '#06d6a0', 28, 1.6);
  }

  burst(pos: THREE.Vector3, color: string, count = 14, speed = 1) {
    let n = 0;
    for (const p of this.particles) {
      if (p.life > 0) continue;
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      p.mesh.position.copy(pos);
      p.mesh.visible = true;
      p.vel.set((Math.random() - 0.5) * 2, Math.random() * 1.6 + 0.6, (Math.random() - 0.5) * 2).multiplyScalar(speed * 2.2);
      p.life = 0.6 + Math.random() * 0.3;
      if (++n >= count) break;
    }
  }

  // ---------- picking ----------

  /** Ingredient block under a normalised screen position, or -1. */
  pickPiece(ndc: THREE.Vector2): number {
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes = [...this.pieceViews.values()].map((v) => v.group.children[0] as THREE.Mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? (hit.object.userData.pieceId as number) : -1;
  }

  /** Point on a horizontal plane at height y under a normalised screen position. */
  pickPlane(ndc: THREE.Vector2, y: number): THREE.Vector3 | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    this.groundPlane.constant = -y;
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, out) ? out : null;
  }

  /** World point -> CSS pixels (used by the automated pointer test). */
  screenOf(world: THREE.Vector3): { x: number; y: number } {
    this.camera.updateMatrixWorld();
    const v = world.clone().project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /** Where the pointer must be (after grabbing the piece at piecePoint) for it to snap onto board cell (r0, c0). */
  movePointFor(piece: Piece, r0: number, c0: number): { x: number; y: number } {
    const p = this.boardHomeWorld(piece, r0, c0);
    p.y = BOARD_T + 0.55;
    p.sub(this.dragOffset);
    return this.screenOf(p);
  }

  /** Where the pointer must be for the dragged piece to snap to box cell (br, bc). */
  dragPointFor(piece: Piece, br: number, bc: number): { x: number; y: number } {
    const p = this.placedWorld(piece, br, bc);
    p.y = BOARD_T + 0.55;
    p.sub(this.dragOffset);
    return this.screenOf(p);
  }

  /** Screen position of a point on the board surface, in board-local units. */
  boardPointLocal(x: number, z: number): { x: number; y: number } {
    return this.screenOf(this.boardGroup.position.clone().add(new THREE.Vector3(x, BOARD_T, z)));
  }

  boardLocal(world: THREE.Vector3): THREE.Vector3 {
    return world.clone().sub(this.boardGroup.position);
  }

  // ---------- cut preview ----------

  showCut(cut: Cut | null) {
    this.cutLine.visible = !!cut;
    if (!cut || !this.level) return;
    const { rows, cols } = this.level;
    const len = (cut.to - cut.from) * CELL;
    const mid = ((cut.from + cut.to) / 2 - (cut.axis === 'v' ? rows : cols) / 2) * CELL;
    const line = cut.axis === 'v' ? (cut.line - cols / 2) * CELL : (cut.line - rows / 2) * CELL;
    const under = this.cutLine.children[0];
    const over = this.cutLine.children[1];
    this.cutLine.position.set(cut.axis === 'v' ? line : mid, BOARD_T + PIECE_H + 0.04, cut.axis === 'v' ? mid : line);
    under.scale.set(cut.axis === 'v' ? 0.16 : len + 0.1, cut.axis === 'v' ? len + 0.1 : 0.16, 1);
    over.scale.set(cut.axis === 'v' ? 0.07 : len, cut.axis === 'v' ? len : 0.07, 1);
  }

  // ---------- frame ----------

  render(dt: number) {
    for (const t of this.tweens) {
      t.t += dt / t.dur;
      const k = t.kind === 'drop' ? easeOutBack(Math.min(t.t, 1)) : easeOutCubic(Math.min(t.t, 1));
      t.obj.position.lerpVectors(t.from, t.to, k);
      if (t.kind === 'drop') {
        // little squash on landing
        const s = t.t < 1 ? 1 + 0.12 * Math.sin(t.t * Math.PI) * (1 - t.t) : 1;
        t.obj.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
      }
    }
    this.tweens = this.tweens.filter((t) => t.t < 1);
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.vel.y -= 9 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += dt * 6;
      p.mesh.rotation.z += dt * 5;
      const s = Math.max(0.001, Math.min(1, p.life / 0.3));
      p.mesh.scale.setScalar(s);
      if (p.life <= 0) p.mesh.visible = false;
    }
    this.renderer.render(this.scene, this.camera);
  }
}

function disposeTree(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}
