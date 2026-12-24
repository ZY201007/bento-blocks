// Builds src/game/levels.ts from the hand-written early levels and the generated pattern levels
// in tools/selected.json (picked by tools/pick.mjs out of the generator output).
//   node tools/build-levels.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const ORIG = new URL('../../bento-blocks-advanced/src/game/levels.ts', import.meta.url);
const src = readFileSync(ORIG, 'utf8').replace(/\r\n/g, '\n');
const from = src.indexOf('  {\n    id: 1,');
const to = src.indexOf('  {\n    id: 15,');
if (from < 0 || to < 0) throw new Error('could not find levels 1-14 in the original level table');
const early = src.slice(from, to).replace(/\s+$/, '');

const selected = JSON.parse(readFileSync(new URL('./selected.json', import.meta.url), 'utf8'));

const range = (n) => Array.from({ length: n }, (_, i) => i);
function rect(ing) {
  const rs = ing.cells.map((c) => c[0]);
  const cs = ing.cells.map((c) => c[1]);
  const h = Math.max(...rs) - Math.min(...rs) + 1;
  const w = Math.max(...cs) - Math.min(...cs) + 1;
  if (ing.cells.length !== h * w) throw new Error('non-rectangular ingredient');
  return `${ing.whole ? 'W' : 'R'}('${ing.food}', ${Math.min(...rs)}, ${Math.min(...cs)}, ${h}, ${w})`;
}
const q = (s) => `'${s.replace(/'/g, "\\'")}'`;

let id = 15;
const entries = [];
function add(level) {
  id += 0;
  entries.push(level);
  id = level.id + 1;
}

// ---------- hand-written bridge levels ----------
add({
  id: 15,
  chapter: 2,
  name: '看图装盒',
  rows: 2,
  cols: 3,
  ingredients: "R('rice', 0, 0, 1, 1), R('tamago', 0, 1, 1, 1), R('nori', 0, 2, 1, 1), R('rice', 1, 0, 1, 1)",
  box: ["'rt'", "'nr'"],
  par: 0,
  hint: '便当盒里印着食材图案，这样的格子只能放相同的食材。',
});
add({
  id: 16,
  chapter: 2,
  name: '一刀双拼',
  rows: 2,
  cols: 4,
  ingredients: "R('rice', 0, 0, 1, 3), R('tamago', 1, 0, 1, 3)",
  box: ["'rr'", "'tt'"],
  par: 1,
  max: 3,
  hint: '两种食材上下对齐，一条竖线就能同时切开它们。刀数有限，想好再切。',
});
add({
  id: 17,
  chapter: 3,
  name: '四色拼盘',
  rows: 4,
  cols: 6,
  ingredients: "R('rice', 0, 0, 2, 3), R('salmon', 0, 3, 2, 3), R('tamago', 2, 0, 2, 3), R('nori', 2, 3, 2, 3)",
  box: ["'rrss'", "'rrss'", "'ttnn'", "'ttnn'"],
  par: 2,
  max: 4,
  hint: '图案交错了。先想清楚哪一刀能同时帮到几种食材。',
});

// ---------- generated pattern levels ----------
for (const lv of selected) {
  add({
    id,
    chapter: lv.chapter,
    name: lv.name,
    rows: lv.rows,
    cols: lv.cols,
    ingredients: lv.ingredients.map(rect).join(', '),
    box: lv.box.map((b) => `'${b}'`),
    par: lv.par,
    max: lv.max,
    hint: lv.hint,
  });
}

const text = entries
  .map((lv) => {
    const lines = ['  {', `    id: ${lv.id},`, `    chapter: ${lv.chapter},`, `    name: ${q(lv.name)},`, `    rows: ${lv.rows},`, `    cols: ${lv.cols},`, `    ingredients: [${lv.ingredients}],`, `    box: [${lv.box.join(', ')}],`, `    par: ${lv.par},`];
    if (lv.max !== undefined) lines.push(`    max: ${lv.max},`);
    lines.push(`    hint: ${q(lv.hint)},`, '  },');
    return lines.join('\n');
  })
  .join('\n');

const header = `import type { Cell, IngredientDef, LevelDef } from './model.ts';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Axis-aligned block of cells: height h, width w, top-left at (r0, c0). */
const R = (food: string, r0: number, c0: number, h: number, w: number): IngredientDef => ({
  food,
  cells: range(h).flatMap((r) => range(w).map((c) => [r0 + r, c0 + c] as Cell)),
});

/** A block tied with a string: it can never be cut and must be used whole. */
const W = (food: string, r0: number, c0: number, h: number, w: number): IngredientDef => ({ ...R(food, r0, c0, h, w), whole: true });

/** Arbitrary shape. */
const C = (food: string, cells: Cell[]): IngredientDef => ({ food, cells });

export { C, R, W };

export const CHAPTERS = [
  { id: 1, name: '小厨房' },
  { id: 2, name: '便当大师' },
  { id: 3, name: '图案便当' },
  { id: 4, name: '主厨试炼' },
];

/**
 * Box cells: '.' any food, '#' divider, or a food code printed on the cell (see FOOD_CODE in
 * model.ts): only that food may be placed there.
 *
 * \`par\` is the verified minimum number of cuts (\`npm run solve\`), so three stars need a perfect
 * solution. \`max\` is the level's cut limit: once it is reached the knife is unusable, so even one
 * star takes planning. Levels 1-16 have no or a generous limit; they teach the rules.
 */
export const LEVELS: LevelDef[] = [
`;

const last = entries[entries.length - 1];
const chapters = [...new Set([1, 2, 3, 4])];
void chapters;
writeFileSync(
  new URL('../src/game/levels.ts', import.meta.url),
  `${header}${early}\n${text}\n];\n`,
);
console.log(`wrote src/game/levels.ts: levels 1-${last.id}`);
