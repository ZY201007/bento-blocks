import * as THREE from 'three';
import type { Cell } from './model.ts';

interface Pt {
  x: number;
  y: number;
}

/**
 * Traces the outline of a set of cells into closed loops.
 * Shape space: x = column, y = -row - 1 .. -row (so y is "up" on the board).
 * Every edge is directed with the piece on its left, so outer loops are CCW and holes are CW.
 */
export function outlineLoops(cells: Cell[]): Pt[][] {
  const set = new Set(cells.map(([r, c]) => `${r},${c}`));
  const has = (r: number, c: number) => set.has(`${r},${c}`);
  const starts = new Map<string, [Pt, Pt]>();
  const add = (a: Pt, b: Pt) => starts.set(`${a.x},${a.y}`, [a, b]);
  for (const [r, c] of cells) {
    const x0 = c;
    const x1 = c + 1;
    const y0 = -r - 1;
    const y1 = -r;
    if (!has(r - 1, c)) add({ x: x1, y: y1 }, { x: x0, y: y1 }); // top, right to left
    if (!has(r + 1, c)) add({ x: x0, y: y0 }, { x: x1, y: y0 }); // bottom, left to right
    if (!has(r, c - 1)) add({ x: x0, y: y1 }, { x: x0, y: y0 }); // left, top to bottom
    if (!has(r, c + 1)) add({ x: x1, y: y0 }, { x: x1, y: y1 }); // right, bottom to top
  }
  const loops: Pt[][] = [];
  const used = new Set<string>();
  for (const key of starts.keys()) {
    if (used.has(key)) continue;
    const loop: Pt[] = [];
    let cur = key;
    while (!used.has(cur)) {
      used.add(cur);
      const [a, b] = starts.get(cur)!;
      loop.push(a);
      cur = `${b.x},${b.y}`;
    }
    loops.push(simplify(loop));
  }
  return loops;
}

/** Drops collinear points. */
function simplify(loop: Pt[]): Pt[] {
  const out: Pt[] = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const p = loop[(i - 1 + n) % n];
    const q = loop[i];
    const r = loop[(i + 1) % n];
    const d1x = q.x - p.x;
    const d1y = q.y - p.y;
    const d2x = r.x - q.x;
    const d2y = r.y - q.y;
    if (d1x * d2y - d1y * d2x !== 0) out.push(q);
  }
  return out;
}

export function signedArea(loop: Pt[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i];
    const q = loop[(i + 1) % loop.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Moves every edge of an orthogonal loop `d` toward the piece (its left side). */
function insetLoop(loop: Pt[], d: number): Pt[] {
  const n = loop.length;
  return loop.map((q, i) => {
    const p = loop[(i - 1 + n) % n];
    const r = loop[(i + 1) % n];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const fx = r.x - q.x;
    const fy = r.y - q.y;
    // inward normal of edge e = (-ey, ex) normalised; orthogonal edges make this exact
    const exn = ey === 0 ? Math.sign(ex) : 0;
    const eyn = ex === 0 ? Math.sign(ey) : 0;
    const fxn = fy === 0 ? Math.sign(fx) : 0;
    const fyn = fx === 0 ? Math.sign(fy) : 0;
    // vertex = intersection of the two offset lines: take the axis each edge constrains
    const x = ey === 0 ? q.x - d * fyn : q.x - d * eyn;
    const y = ex === 0 ? q.y + d * fxn : q.y + d * exn;
    return { x, y };
  });
}

/**
 * Builds a rounded block for a polyomino. Origin at the footprint centre, bottom at y = 0.
 * Cap UVs are in whole cells so the top texture tiles seamlessly across cells.
 */
export function buildPieceGeometry(
  cells: Cell[],
  size: number,
  height: number,
  bevel: number,
  gap: number,
): THREE.ExtrudeGeometry {
  const b = { minR: Infinity, minC: Infinity, maxR: -Infinity, maxC: -Infinity };
  for (const [r, c] of cells) {
    b.minR = Math.min(b.minR, r);
    b.minC = Math.min(b.minC, c);
    b.maxR = Math.max(b.maxR, r);
    b.maxC = Math.max(b.maxC, c);
  }
  const cx = (b.minC + b.maxC + 1) / 2;
  const cy = -(b.minR + b.maxR + 1) / 2;
  const loops = outlineLoops(cells).map((l) => insetLoop(l, bevel + gap / 2));
  const outer = loops.filter((l) => signedArea(l) > 0);
  const holes = loops.filter((l) => signedArea(l) <= 0);

  const shape = new THREE.Shape();
  outer.forEach((l) => {
    l.forEach((p, i) => {
      const x = (p.x - cx) * size;
      const y = (p.y - cy) * size;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
    shape.closePath();
  });
  for (const l of holes) {
    const path = new THREE.Path();
    l.forEach((p, i) => {
      const x = (p.x - cx) * size;
      const y = (p.y - cy) * size;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    path.closePath();
    shape.holes.push(path);
  }

  // UV in cell units (integer aligned): u = column, v = row from the bottom.
  const uvFor = (i: number, v: number[]) => new THREE.Vector2(v[i * 2] / size + cx - b.minC, -v[i * 2 + 1] / size - cy - b.minR);
  const UVGenerator = {
    generateTopUV: (_g: THREE.BufferGeometry, v: number[], a: number, bb: number, c: number) => [uvFor(a, v), uvFor(bb, v), uvFor(c, v)],
    generateSideWallUV: (_g: THREE.BufferGeometry, v: number[], a: number, bb: number, c: number, d: number) =>
      [a, bb, c, d].map((i) => new THREE.Vector2(v[i * 2], v[i * 2 + 1] + v[i * 2 + 2])),
  };
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 1,
    steps: 1,
    UVGenerator,
  });
  geo.translate(0, 0, bevel);
  geo.computeVertexNormals();
  return geo;
}
