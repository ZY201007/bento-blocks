// Chooses the generated pattern levels that go into the game and writes tools/selected.json.
// Input: tools/an/out-*.json (exact difficulty analysis, see tools/analyze.mjs).
// Levels 18-34: two three-cut levels, then four-cut levels from forgiving to strict, then the
// five-cut levels last. Inside a tier, fewer openings that keep three stars means later.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const all = [];
const load = (dir, re) => {
  if (!readdirSync(dir).length) return;
  for (const f of readdirSync(dir).filter((x) => re.test(x))) all.push(...JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
};
load('tools/an', /^out-\d+\.json$/);
load('tools', /^analyzed-\d+\.json$/);
const open = (box) => box.join('').replace(/#/g, '').length;
const seen = new Set();
const byMin = {};
for (const l of all) {
  if (!l.complete || l.firsts === undefined) continue;
  const min = l.min;
  if (min === null || min < 3 || min > 6) continue;
  const oc = open(l.box);
  if (oc < 6) continue;
  const key = l.box.join('/');
  if (seen.has(key)) continue;
  seen.add(key);
  (byMin[min] ??= []).push({ ...l, min, strict: l.keep3 / l.firsts });
}
for (const p of Object.values(byMin)) p.sort((a, b) => b.strict - a.strict || a.rows * a.cols - b.rows * b.cols);

const NAMES = {
  3: ['双色图案', '错位格纹'],
  4: ['细碎拼图', '交错图案', '对角色块', '一格之差', '碎片归位', '细缝图案', '整块与碎块', '捆好的食材', '错落有致', '精密拼图', '双拼图案', '零碎便当', '色块迷宫', '方寸之间', '刀刀关键'],
  5: ['主厨的图案', '散落的色块', '一线多用', '大师的格纹'],
  6: ['终局·满盒图案', '终局·大师便当'],
};
const HINTS = [
  '同一种食材的图案分散在好几处，先想好每一刀要同时切出哪几块。',
  '刀数上限很紧：每一刀都要尽量穿过更多食材。',
  '对照盒子里的图案，在砧板上找出形状相同的区域，再决定从哪里下刀。',
  '不要急着切：先在脑海里把切好的每块放进盒子里。',
  '第一刀最关键：切错位置就只能拿两星了。',
];
const WHOLE_HINT = '先放好捆着红绳、不能切的整块食材，再决定其余的刀从哪里下。';

const TOTAL = 17;
const have3 = byMin[3]?.length ?? 0;
const have4 = byMin[4]?.length ?? 0;
const have5 = byMin[5]?.length ?? 0;
const have6 = byMin[6]?.length ?? 0;
const n3 = Math.min(2, have3);
const n6 = Math.min(1, have6);
const n5 = Math.min(2, have5);
const n4 = Math.min(TOTAL - n3 - n5 - n6, have4);
if (n3 + n4 + n5 + n6 < 10) throw new Error(`not enough levels: 3cut=${have3} 4cut=${have4} 5cut=${have5} 6cut=${have6}`);

const order = [
  ...(byMin[3] ?? []).slice(0, n3),
  ...(byMin[4] ?? []).slice(0, n4),
  ...(byMin[5] ?? []).slice(0, n5),
  ...(byMin[6] ?? []).slice(0, n6),
];
const nameIdx = { 3: 0, 4: 0, 5: 0, 6: 0 };
const picked = order.map((l, i) => {
  const list = NAMES[l.min];
  const name = list[nameIdx[l.min] % list.length] + (nameIdx[l.min] >= list.length ? '·续' : '');
  nameIdx[l.min]++;
  const whole = l.ingredients.some((x) => x.whole);
  // chapter: first tier stays in 图案便当, harder tiers move to 主厨试炼
  const chapter = i < n3 + Math.ceil(n4 / 2) ? 3 : 4;
  return {
    chapter,
    name,
    rows: l.rows,
    cols: l.cols,
    ingredients: l.ingredients,
    box: l.box,
    par: l.min,
    // Early tiers are forgiving; from the middle on the knife allowance is tight so even
    // two/one star takes planning (a wasted cut can leave the box impossible to finish).
    max: l.min + (i < 4 ? 2 : 1),
    hint: whole ? WHOLE_HINT : HINTS[i % HINTS.length],
    stats: `openings ${l.firsts}, keep three stars ${l.keep3}, keep two ${l.keep2}, keep one ${l.keep1}`,
  };
});
writeFileSync(new URL('./selected.json', import.meta.url), JSON.stringify(picked, null, 1));
for (const l of picked) console.log(`${l.par} cuts (max ${l.max})  ${l.name}  ${l.stats}  board ${l.rows}x${l.cols} box ${l.box.join(' ')}${l.ingredients.some((x) => x.whole) ? '  [whole]' : ''}`);
console.log(`total picked: ${picked.length}`);
