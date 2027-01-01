import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LEVELS } from '../src/game/levels.ts';
import { Game } from '../src/game/game.ts';
import { nextHint } from '../src/game/guide.ts';
const book = JSON.parse(readFileSync(new URL('./solutions.json', import.meta.url)));
const counts = {};
const key = g => JSON.stringify([g.cuts,g.moves,g.bladeAngle,g.pieces,[...g.placed]]);
let steps = 0;
for (const lv of LEVELS) {
  const g = new Game(lv);
  const actions = [];
  while (!g.solved()) {
    const before = key(g);
    const a = nextHint(g,book);
    assert.equal(key(g), before);
    assert(a && actions.length < 60, 'Stuck at level ' + lv.id + ' ' + JSON.stringify(actions));
    assert(g.perform(a));
    const after = key(g);
    assert(g.undo());
    assert.equal(key(g),before);
    assert(g.redo());
    assert.equal(key(g),after);
    assert(g.undo() && g.perform(a) && !g.canRedo);
    assert.equal(key(g),after);
    counts[a.type] = (counts[a.type] || 0) + 1;
    actions.push(a);
    steps++;
  }
  assert.equal(g.cuts,lv.par);
  assert.equal(g.stars(),3);
  const copy = new Game(lv);
  for(const a of JSON.parse(JSON.stringify(actions))) assert(copy.perform(a));
  assert.equal(key(copy),key(g));
}
console.log(LEVELS.length + ' levels, ' + steps + ' moves, all 3 stars',counts);
