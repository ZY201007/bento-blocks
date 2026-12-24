import * as THREE from 'three';
import { foodOf } from './foods.ts';
import rice from '../assets/img/rice.jpg';
import tamago from '../assets/img/tamago.jpg';
import salmon from '../assets/img/salmon.jpg';
import shrimp from '../assets/img/shrimp.jpg';
import nori from '../assets/img/nori.jpg';
import cucumber from '../assets/img/cucumber.jpg';
import tomato from '../assets/img/tomato.jpg';
import carrot from '../assets/img/carrot.jpg';
import broccoli from '../assets/img/broccoli.jpg';
import cheese from '../assets/img/cheese.jpg';
import corn from '../assets/img/corn.jpg';
import sausage from '../assets/img/sausage.jpg';
import fishcake from '../assets/img/fishcake.jpg';
import woodTable from '../assets/img/wood_table.jpg';
import woodBoard from '../assets/img/wood_board.jpg';
import woodBox from '../assets/img/wood_box.jpg';
import wall from '../assets/img/wall.jpg';

/**
 * Painted textures live in src/assets/img/<name>.jpg (cut from the generated sheets by
 * tools/slice_art.py). A name missing from `painted` falls back to a procedural canvas texture.
 * Names: wood_table, wood_board, wood_box, wall, and one per food (tamago, salmon, ...).
 */
const painted: Record<string, string> = {
  rice,
  tamago,
  salmon,
  shrimp,
  nori,
  cucumber,
  tomato,
  carrot,
  broccoli,
  cheese,
  corn,
  sausage,
  fishcake,
  wood_table: woodTable,
  wood_board: woodBoard,
  wood_box: woodBox,
  wall,
};

const cache = new Map<string, THREE.Texture>();
const loader = new THREE.TextureLoader();
const preloaded = new Map<string, HTMLImageElement>();

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number, rnd: () => number) => void, seed = 1): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  draw(ctx, size, mulberry(seed));
  const tex = new THREE.CanvasTexture(c);
  return finish(tex);
}

function finish(tex: THREE.Texture): THREE.Texture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Soft blob made of a radial gradient. */
function blob(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(amount > 0 ? v + (255 - v) * amount : v * (1 + amount))));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

function drawWood(ctx: CanvasRenderingContext2D, s: number, rnd: () => number, base: string, grain: number, horizontal: boolean) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 26; i++) {
    blob(ctx, rnd() * s, rnd() * s, s * (0.1 + rnd() * 0.25), shade(base, rnd() > 0.5 ? 0.12 : -0.1), 0.35);
  }
  const lines = 46;
  for (let i = 0; i < lines; i++) {
    const t = (i + rnd() * 0.8) / lines;
    const wob = s * (0.01 + rnd() * 0.03);
    const freq = 1 + Math.floor(rnd() * 3);
    const phase = rnd() * Math.PI * 2;
    ctx.strokeStyle = shade(base, -grain * (0.5 + rnd()));
    ctx.globalAlpha = 0.18 + rnd() * 0.3;
    ctx.lineWidth = 0.6 + rnd() * 2.2;
    ctx.beginPath();
    for (let k = 0; k <= 40; k++) {
      const u = (k / 40) * s;
      const off = Math.sin((u / s) * Math.PI * 2 * freq + phase) * wob + Math.sin(u * 0.11 + phase) * 1.5;
      const x = horizontal ? u : t * s + off;
      const y = horizontal ? t * s + off : u;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // knots
  for (let i = 0; i < 2; i++) {
    const x = rnd() * s;
    const y = rnd() * s;
    for (let r = 14; r > 2; r -= 3) {
      ctx.strokeStyle = shade(base, -grain);
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.6, r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function drawWall(ctx: CanvasRenderingContext2D, s: number, rnd: () => number) {
  const g = ctx.createLinearGradient(0, 0, 0, s);
  g.addColorStop(0, '#f9ecd8');
  g.addColorStop(0.55, '#f3dcc0');
  g.addColorStop(1, '#eac9a6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 14; i++) blob(ctx, rnd() * s, rnd() * s, s * (0.12 + rnd() * 0.2), rnd() > 0.5 ? '#ffffff' : '#e7b98e', 0.25);
}

function drawFood(name: string, ctx: CanvasRenderingContext2D, s: number, rnd: () => number) {
  const f = foodOf(name);
  const base = f.top;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);
  const dark = shade(base, -0.22);
  const light = shade(base, 0.35);
  switch (name) {
    case 'rice': {
      for (let i = 0; i < 90; i++) {
        const x = rnd() * s;
        const y = rnd() * s;
        const a = rnd() * Math.PI;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.fillStyle = 'rgba(120,100,80,0.25)';
        ctx.beginPath();
        ctx.ellipse(1.5, 2, s * 0.045, s * 0.02, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rnd() > 0.5 ? '#ffffff' : '#fff7ea';
        ctx.beginPath();
        ctx.ellipse(0, 0, s * 0.045, s * 0.02, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'tamago': {
      for (let i = 0; i < 5; i++) {
        ctx.strokeStyle = 'rgba(200,130,20,0.35)';
        ctx.lineWidth = s * 0.02;
        ctx.beginPath();
        const y = ((i + 0.5) / 5) * s;
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(s * 0.3, y + s * 0.03, s * 0.7, y - s * 0.03, s, y);
        ctx.stroke();
      }
      for (let i = 0; i < 40; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.05, rnd() > 0.5 ? light : dark, 0.3);
      break;
    }
    case 'salmon': {
      for (let i = 0; i < 7; i++) {
        ctx.strokeStyle = 'rgba(255,245,240,0.75)';
        ctx.lineWidth = s * 0.022;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const x = (i / 7) * s * 1.3 - s * 0.15;
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(x + s * 0.1, s * 0.33, x - s * 0.1, s * 0.66, x + s * 0.05, s);
        ctx.stroke();
      }
      for (let i = 0; i < 30; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.06, dark, 0.2);
      break;
    }
    case 'shrimp': {
      for (let i = 0; i < 6; i++) {
        const x = (i / 6) * s;
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = s * 0.03;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.quadraticCurveTo(x + s * 0.08, s * 0.5, x, s);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(200,90,80,0.35)';
        ctx.lineWidth = s * 0.015;
        ctx.beginPath();
        ctx.moveTo(x + s * 0.05, 0);
        ctx.quadraticCurveTo(x + s * 0.13, s * 0.5, x + s * 0.05, s);
        ctx.stroke();
      }
      break;
    }
    case 'nori': {
      for (let i = 0; i < 160; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.04, rnd() > 0.5 ? '#5a7a5c' : '#15251a', 0.35);
      break;
    }
    case 'cucumber': {
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = 'rgba(240,250,220,0.7)';
        ctx.beginPath();
        ctx.ellipse(rnd() * s, rnd() * s, s * 0.03, s * 0.015, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 24; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.08, rnd() > 0.5 ? light : dark, 0.25);
      break;
    }
    case 'tomato': {
      for (let i = 0; i < 30; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.1, rnd() > 0.5 ? light : dark, 0.25);
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = 'rgba(255,230,150,0.8)';
        ctx.beginPath();
        ctx.ellipse(rnd() * s, rnd() * s, s * 0.025, s * 0.015, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'carrot': {
      ctx.strokeStyle = 'rgba(255,220,170,0.6)';
      for (let i = 0; i < 40; i++) {
        ctx.lineWidth = 1 + rnd() * 2;
        const x = rnd() * s;
        const y = rnd() * s;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rnd() - 0.5) * s * 0.2, y + (rnd() - 0.5) * s * 0.2);
        ctx.stroke();
      }
      break;
    }
    case 'broccoli': {
      for (let i = 0; i < 70; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.07, rnd() > 0.5 ? '#8cc47a' : '#2d5530', 0.45);
      break;
    }
    case 'cheese': {
      for (let i = 0; i < 9; i++) {
        const x = rnd() * s;
        const y = rnd() * s;
        const r = s * (0.03 + rnd() * 0.05);
        ctx.fillStyle = 'rgba(200,140,20,0.55)';
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,240,180,0.6)';
        ctx.beginPath();
        ctx.ellipse(x - r * 0.25, y - r * 0.25, r * 0.6, r * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'corn': {
      for (let gy = 0; gy < 9; gy++) {
        for (let gx = 0; gx < 9; gx++) {
          blob(ctx, (gx + 0.5 + (gy % 2) * 0.5) * (s / 9), (gy + 0.5) * (s / 9), s / 22, light, 0.9);
        }
      }
      break;
    }
    case 'sausage': {
      for (let i = 0; i < 120; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.03, rnd() > 0.6 ? light : dark, 0.4);
      break;
    }
    case 'fishcake': {
      ctx.strokeStyle = 'rgba(240,120,130,0.8)';
      ctx.lineWidth = s * 0.05;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k <= 60; k++) {
        const t = k / 60;
        const a = t * Math.PI * 4;
        const r = s * 0.06 + t * s * 0.26;
        const x = s / 2 + Math.cos(a) * r;
        const y = s / 2 + Math.sin(a) * r;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    }
    default: {
      for (let i = 0; i < 30; i++) blob(ctx, rnd() * s, rnd() * s, s * 0.08, rnd() > 0.5 ? light : dark, 0.25);
    }
  }
}

export function getTexture(name: string): THREE.Texture {
  const hit = cache.get(name);
  if (hit) return hit;
  const url = painted[name];
  let tex: THREE.Texture;
  if (url) {
    // prefer the image preloaded at startup so the first frame is never blank
    const img = preloaded.get(name);
    tex = img ? finish(new THREE.Texture(img)) : finish(loader.load(url));
  } else if (name === 'wood_table') {
    tex = canvasTexture(1024, (ctx, s, rnd) => drawWood(ctx, s, rnd, '#d9b48a', 0.35, true), 3);
  } else if (name === 'wood_board') {
    tex = canvasTexture(1024, (ctx, s, rnd) => drawWood(ctx, s, rnd, '#ecd2a8', 0.22, false), 5);
  } else if (name === 'wood_box') {
    tex = canvasTexture(1024, (ctx, s, rnd) => drawWood(ctx, s, rnd, '#b9793f', 0.3, true), 9);
  } else if (name === 'wall') {
    tex = canvasTexture(1024, drawWall, 11);
  } else {
    tex = canvasTexture(512, (ctx, s, rnd) => drawFood(name, ctx, s, rnd), name.length * 17 + 3);
  }
  cache.set(name, tex);
  return tex;
}

const sigilCache = new Map<string, THREE.Texture>();

/**
 * Ocean-food stickers printed on ingredients. A code is one emblem that may span several
 * connected cells; the artwork is drawn once, centred, and its plane is stretched to the
 * covered area. Every emblem shares the same ink colour, outline weight, watercolour halo,
 * cheek blush and sparkle set so the four read as one consistent sticker set.
 */
type SigilArt = { body: string; light: string; fin: string; glow: string; name: string };

const INK = '#6f4a55';
const SIGIL_ART: Record<string, SigilArt> = {
  A: { body: '#ffb6a6', light: '#ffe4da', fin: '#ff8f7d', glow: '#ffe7df', name: '小鱼' },
  B: { body: '#ffb27e', light: '#ffe6cf', fin: '#f78f63', glow: '#ffe9d8', name: '甜虾' },
  C: { body: '#c7a6e6', light: '#ecdcf9', fin: '#a888d1', glow: '#efe2fb', name: '章鱼' },
  D: { body: '#ff9c8b', light: '#ffdbd1', fin: '#ef7c68', glow: '#ffe5dd', name: '螃蟹' },
  E: { body: '#ffd08f', light: '#fff0d1', fin: '#f2ab5d', glow: '#fff1d8', name: '海星' },
  F: { body: '#a9d8d2', light: '#e2f5f1', fin: '#79b9b2', glow: '#e9f8f5', name: '贝壳' },
  G: { body: '#b6cbf0', light: '#e5edfb', fin: '#8aa7df', glow: '#edf3fd', name: '水母' },
};

export function sigilName(code: string): string {
  return (SIGIL_ART[code] ?? SIGIL_ART.A).name;
}

/** Accent colour reused by the matching target slot in the box. */
export function sigilInk(code: string): string {
  return (SIGIL_ART[code] ?? SIGIL_ART.A).fin;
}

/** Draws one centred sticker into a square canvas; shapes stay inside ~0.34*s radius. */
function drawEmblem(ctx: CanvasRenderingContext2D, s: number, code: string): void {
  const art = SIGIL_ART[code] ?? SIGIL_ART.A;
  const { body, light, fin, glow } = art;

  ctx.clearRect(0, 0, s, s);
  // shared watercolour halo
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.03, s / 2, s / 2, s * 0.48);
  g.addColorStop(0, glow);
  g.addColorStop(0.6, glow);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalAlpha = 0.68;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  ctx.globalAlpha = 1;

  ctx.translate(s / 2, s / 2);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = s * 0.016;
  ctx.strokeStyle = INK;
  const fillStroke = (fill: string) => {
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  };
  const eye = (x: number, y: number, r: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#fffdfb';
    ctx.fill();
    ctx.lineWidth = s * 0.01;
    ctx.stroke();
    ctx.lineWidth = s * 0.016;
    ctx.beginPath();
    ctx.arc(x, y + r * 0.1, r * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - r * 0.28, y - r * 0.3, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  };
  const blush = (x: number, y: number) => {
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.ellipse(x, y, s * 0.026, s * 0.015, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ef8090';
    ctx.fill();
    ctx.globalAlpha = 1;
  };

  if (code === 'A') {
    // 小鱼：椭圆身子 + 扇形尾 + 背鳍 + 眼睛 + 鳞纹 + 气泡
    ctx.beginPath();
    ctx.moveTo(-s * 0.18, 0);
    ctx.lineTo(-s * 0.34, -s * 0.15);
    ctx.quadraticCurveTo(-s * 0.27, 0, -s * 0.34, s * 0.15);
    ctx.closePath();
    fillStroke(fin);
    ctx.beginPath();
    ctx.moveTo(-s * 0.05, -s * 0.14);
    ctx.lineTo(s * 0.02, -s * 0.29);
    ctx.lineTo(s * 0.11, -s * 0.14);
    ctx.closePath();
    fillStroke(fin);
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.25, s * 0.17, 0, 0, Math.PI * 2);
    fillStroke(body);
    ctx.beginPath();
    ctx.ellipse(s * 0.02, s * 0.07, s * 0.18, s * 0.07, 0, 0, Math.PI * 2);
    ctx.fillStyle = light;
    ctx.fill();
    ctx.strokeStyle = fin;
    ctx.lineWidth = s * 0.009;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(-s * 0.06 + i * s * 0.075, -s * 0.01, s * 0.055, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
    }
    ctx.lineWidth = s * 0.016;
    ctx.strokeStyle = INK;
    eye(s * 0.13, -s * 0.035, s * 0.036);
    ctx.beginPath();
    ctx.arc(s * 0.215, s * 0.03, s * 0.012, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    blush(s * 0.09, s * 0.07);
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = light;
    ctx.lineWidth = s * 0.01;
    for (const [bx, by, br] of [
      [s * 0.3, -s * 0.12, s * 0.02],
      [s * 0.35, -s * 0.2, s * 0.013],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (code === 'B') {
    // 甜虾：弯曲分节的身子 + 触须 + 尾扇 + 眼睛
    ctx.beginPath();
    ctx.moveTo(s * 0.02, -s * 0.1);
    ctx.quadraticCurveTo(s * 0.4, -s * 0.34, s * 0.33, s * 0.12);
    ctx.quadraticCurveTo(s * 0.28, s * 0.3, s * 0.05, s * 0.2);
    ctx.quadraticCurveTo(-s * 0.08, s * 0.12, s * 0.02, -s * 0.1);
    fillStroke(body);
    ctx.strokeStyle = fin;
    ctx.lineWidth = s * 0.011;
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const x = s * (0.08 + t * 0.2);
      const y = s * (-0.08 + t * 0.28);
      ctx.beginPath();
      ctx.arc(x, y, s * 0.06, Math.PI * 0.1, Math.PI * 0.95);
      ctx.stroke();
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = s * 0.014;
    ctx.beginPath();
    ctx.moveTo(s * 0.03, -s * 0.09);
    ctx.quadraticCurveTo(-s * 0.12, -s * 0.3, -s * 0.26, -s * 0.25);
    ctx.moveTo(s * 0.05, -s * 0.11);
    ctx.quadraticCurveTo(-s * 0.02, -s * 0.36, -s * 0.16, -s * 0.38);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-s * 0.02, s * 0.16);
    ctx.lineTo(-s * 0.19, s * 0.25);
    ctx.lineTo(-s * 0.1, s * 0.1);
    ctx.lineTo(-s * 0.23, s * 0.13);
    ctx.lineTo(-s * 0.06, s * 0.05);
    ctx.closePath();
    fillStroke(fin);
    eye(s * 0.07, -s * 0.11, s * 0.028);
    blush(s * 0.13, -s * 0.02);
  } else if (code === 'C') {
    // 章鱼：圆头 + 八条卷曲触手 + 大眼睛 + 腮红
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * (0.12 + (i * 0.76) / 5);
      const sx = Math.cos(a) * s * 0.13;
      const sy = s * 0.05 + Math.sin(a) * s * 0.05;
      const ex = Math.cos(a) * s * 0.29;
      const ey = s * 0.14 + Math.sin(a) * s * 0.16;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(ex * 1.12, ey * 0.9, ex, ey);
      ctx.quadraticCurveTo(ex * 0.8, ey + s * 0.05, ex * 0.72, ey - s * 0.02);
      ctx.quadraticCurveTo(ex * 0.86, ey + s * 0.02, sx, sy + s * 0.02);
      ctx.closePath();
      fillStroke(fin);
    }
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.06, s * 0.21, s * 0.2, 0, 0, Math.PI * 2);
    fillStroke(body);
    ctx.beginPath();
    ctx.ellipse(-s * 0.05, -s * 0.13, s * 0.1, s * 0.06, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = light;
    ctx.fill();
    eye(-s * 0.08, -s * 0.05, s * 0.042);
    eye(s * 0.08, -s * 0.05, s * 0.042);
    ctx.beginPath();
    ctx.arc(0, s * 0.03, s * 0.018, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.strokeStyle = INK;
    ctx.lineWidth = s * 0.012;
    ctx.stroke();
    blush(-s * 0.14, s * 0.01);
    blush(s * 0.14, s * 0.01);
  } else if (code === 'E') {
    // 海星：五条圆润腕足 + 小雀斑 + 笑脸，和海鲜贴纸共用描边与光晕
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? s * 0.3 : s * 0.12;
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.quadraticCurveTo(Math.cos(a - Math.PI / 10) * s * 0.16, Math.sin(a - Math.PI / 10) * s * 0.16, x, y);
    }
    ctx.closePath();
    fillStroke(body);
    ctx.fillStyle = light;
    for (const [x, y, r] of [[-0.12, -0.1, 0.022], [0.14, -0.08, 0.018], [0.02, 0.14, 0.02]]) {
      ctx.beginPath();
      ctx.arc(x * s, y * s, r * s, 0, Math.PI * 2);
      ctx.fill();
    }
    eye(-s * 0.07, -s * 0.02, s * 0.03);
    eye(s * 0.07, -s * 0.02, s * 0.03);
    ctx.beginPath();
    ctx.arc(0, s * 0.05, s * 0.045, 0.12 * Math.PI, 0.88 * Math.PI);
    ctx.strokeStyle = INK;
    ctx.lineWidth = s * 0.011;
    ctx.stroke();
    blush(-s * 0.13, s * 0.05);
    blush(s * 0.13, s * 0.05);
  } else if (code === 'F') {
    // 贝壳：扇形壳 + 放射纹 + 珍珠 + 眼睛
    ctx.beginPath();
    ctx.moveTo(0, s * 0.2);
    ctx.quadraticCurveTo(-s * 0.34, -s * 0.04, -s * 0.22, -s * 0.24);
    ctx.quadraticCurveTo(0, -s * 0.34, s * 0.22, -s * 0.24);
    ctx.quadraticCurveTo(s * 0.34, -s * 0.04, 0, s * 0.2);
    ctx.closePath();
    fillStroke(body);
    ctx.strokeStyle = fin;
    ctx.lineWidth = s * 0.011;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(0, s * 0.17);
      ctx.quadraticCurveTo(i * s * 0.1, -s * 0.1, i * s * 0.13, -s * 0.24);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, s * 0.09, s * 0.075, 0, Math.PI * 2);
    fillStroke(light);
    eye(-s * 0.09, s * 0.02, s * 0.027);
    eye(s * 0.09, s * 0.02, s * 0.027);
    blush(-s * 0.15, s * 0.08);
    blush(s * 0.15, s * 0.08);
  } else if (code === 'G') {
    // 水母：伞盖 + 波浪触手 + 大眼睛 + 腮红
    for (let i = -2; i <= 2; i++) {
      const x = i * s * 0.09;
      ctx.beginPath();
      ctx.moveTo(x, s * 0.02);
      ctx.bezierCurveTo(x - s * 0.07, s * 0.12, x + s * 0.08, s * 0.2, x, s * 0.31);
      ctx.strokeStyle = fin;
      ctx.lineWidth = s * 0.014;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-s * 0.24, s * 0.03);
    ctx.quadraticCurveTo(-s * 0.24, -s * 0.3, 0, -s * 0.3);
    ctx.quadraticCurveTo(s * 0.24, -s * 0.3, s * 0.24, s * 0.03);
    ctx.quadraticCurveTo(s * 0.12, -s * 0.02, 0, s * 0.03);
    ctx.quadraticCurveTo(-s * 0.12, -s * 0.02, -s * 0.24, s * 0.03);
    fillStroke(body);
    ctx.beginPath();
    ctx.ellipse(-s * 0.08, -s * 0.17, s * 0.09, s * 0.05, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = light;
    ctx.fill();
    eye(-s * 0.08, -s * 0.07, s * 0.032);
    eye(s * 0.08, -s * 0.07, s * 0.032);
    blush(-s * 0.15, -s * 0.01);
    blush(s * 0.15, -s * 0.01);
  } else {
    // 螃蟹：圆壳 + 两只钳子 + 腿 + 眼柄 + 微笑
    ctx.strokeStyle = INK;
    ctx.lineWidth = s * 0.013;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const y = -s * 0.04 + i * s * 0.075;
        ctx.beginPath();
        ctx.moveTo(side * s * 0.15, y);
        ctx.lineTo(side * s * 0.28, y - s * 0.05);
        ctx.lineTo(side * s * 0.33, y + s * 0.04);
        ctx.stroke();
      }
    }
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * s * 0.27, -s * 0.16, s * 0.1, s * 0.075, side * 0.3, 0, Math.PI * 2);
      fillStroke(fin);
      ctx.beginPath();
      ctx.moveTo(side * s * 0.29, -s * 0.23);
      ctx.lineTo(side * s * 0.36, -s * 0.28);
      ctx.moveTo(side * s * 0.29, -s * 0.23);
      ctx.lineTo(side * s * 0.22, -s * 0.3);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.22, s * 0.16, 0, 0, Math.PI * 2);
    fillStroke(body);
    ctx.beginPath();
    ctx.ellipse(0, s * 0.06, s * 0.13, s * 0.05, 0, 0, Math.PI * 2);
    ctx.fillStyle = light;
    ctx.fill();
    ctx.strokeStyle = INK;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * s * 0.09, -s * 0.14);
      ctx.lineTo(side * s * 0.11, -s * 0.24);
      ctx.stroke();
      eye(side * s * 0.11, -s * 0.26, s * 0.03);
    }
    ctx.beginPath();
    ctx.arc(0, s * 0.02, s * 0.035, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.strokeStyle = INK;
    ctx.lineWidth = s * 0.012;
    ctx.stroke();
    blush(-s * 0.15, s * 0.06);
    blush(s * 0.15, s * 0.06);
  }

  // shared hand-drawn sparkles
  ctx.globalAlpha = 0.6;
  ctx.fillStyle = INK;
  for (const [x, y, r] of [
    [-0.3, -0.24, 0.013],
    [0.31, 0.2, 0.011],
  ]) {
    ctx.beginPath();
    ctx.arc(x * s, y * s, r * s, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function sigilTexture(code: string): THREE.Texture {
  const hit = sigilCache.get(code);
  if (hit) return hit;
  const tex = canvasTexture(256, (ctx, s) => drawEmblem(ctx, s, code), 7);
  sigilCache.set(code, tex);
  return tex;
}

/** Warms the browser cache for every painted texture (the page shows a loader until this settles). */
export async function preload(): Promise<void> {
  await Promise.all(
    Object.entries(painted).map(
      ([name, url]) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            preloaded.set(name, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        }),
    ),
  );
}

/** Repeats a cloned texture across a surface of the given world size. */
export function tiled(name: string, worldW: number, worldH: number, unitsPerTile: number): THREE.Texture {
  const t = getTexture(name).clone();
  t.wrapS = THREE.MirroredRepeatWrapping;
  t.wrapT = THREE.MirroredRepeatWrapping;
  t.repeat.set(worldW / unitsPerTile, worldH / unitsPerTile);
  t.needsUpdate = true;
  return t;
}
