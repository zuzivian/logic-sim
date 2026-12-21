import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUIDES, guideStep, applyGuide, guideTools } from '../src/core/guide.js';
import { levelById } from '../src/core/campaign.js';
import { ownedParts } from '../src/core/career.js';

for (const [id, guide] of Object.entries(GUIDES)) {
  test(`guide ${id}: following every step solves the level`, () => {
    const level = levelById(id);
    const board = level.build();
    const step = guideStep(guide, board);
    assert.equal(step.index, 0, 'starts at step 1');
    for (const s of guide) for (const [x, y] of s.cells) assert.equal(board.get(x, y), undefined, `${id}: (${x},${y}) is already taken`);
    applyGuide(guide, board);
    assert.equal(guideStep(guide, board), null);
    const r = level.check(board);
    assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).join('; '));
  });
}

test('the first four guides use only the starting kit', () => {
  const kit = new Set(ownedParts({ owned: [] }));
  for (const id of ['wire', 'not', 'and', 'or']) for (const t of guideTools(GUIDES[id])) assert.ok(kit.has(t), `${id}: ${t}`);
});

test('a step advances as its cells are placed, and a wrong part does not count', () => {
  const board = levelById('not').build();
  board.set(6, 0, { type: 'nand', dir: 1 });
  assert.equal(guideStep(GUIDES.not, board).index, 0, 'wrong facing');
  board.set(6, 0, { type: 'nand', dir: 0 });
  const s = guideStep(GUIDES.not, board);
  assert.equal(s.index, 1);
  assert.equal(s.tool, 'trace');
  assert.deepEqual(s.todo[0], [1, 0]);
});
