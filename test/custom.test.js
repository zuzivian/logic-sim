import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectIO, starterFrom, sanitizeSpec, customLevel, recordFrom } from '../src/core/custom.js';
import { halfAdder, memory, busDisplay } from '../src/core/examples.js';
import { packBoard, unpackBoard } from '../src/core/serialize.js';

// An author builds a working half adder, then makes a level from it.
function halfAdderLevel(extra = {}) {
  const { grid } = halfAdder();
  const io = detectIO(grid);
  const draft = { v: 1, name: 'My half adder', brief: 'Add A and B', hint: 'XOR and AND', ...io, goal: { table: [] }, forbid: [], starter: starterFrom(grid), ...extra };
  return { grid, spec: recordFrom(grid, sanitizeSpec(draft)) };
}

test('detectIO finds toggles and lamps in reading order with default names', () => {
  const { inputs, outputs } = detectIO(halfAdder().grid);
  assert.deepEqual(inputs.map((i) => i[0]), ['A', 'B']);
  assert.deepEqual(outputs.map((o) => o[0]), ['Q', 'R']);
  assert.deepEqual(inputs[0].slice(1), [-1, 0]);
});

test('recording a truth table from the author\'s board gives the right goal', () => {
  const { spec } = halfAdderLevel();
  // Outputs in reading order: carry (1,6) then sum (3,6).
  assert.deepEqual(spec.goal.table, [[0, 0], [0, 1], [0, 1], [1, 0]]);
});

test('the shared starter has no logic; the author\'s board passes, the starter fails', () => {
  const { grid, spec } = halfAdderLevel();
  const level = customLevel(spec);
  const starter = level.build();
  assert.ok([...starter.cells.values()].every((c) => ['switch', 'lamp', 'display', 'label'].includes(c.type)));
  assert.equal(level.check(starter).pass, false);
  const r = level.check(grid);
  assert.equal(r.pass, true, r.details.map((d) => d.text).join('; '));
});

test('forbidden parts in a custom level are enforced', () => {
  const { grid, spec } = halfAdderLevel({ forbid: ['xor'] });
  const r = customLevel(spec).check(grid);
  assert.equal(r.pass, false);
  assert.ok(r.details.some((d) => /XOR gate/.test(d.text)));
});

test('sequence goals grade memory: a latch level recorded from the memory example', () => {
  const { grid } = memory();
  // Inputs: S toggle (4,-1) and R toggle (4,3); output: latch Q lamp (7,1).
  const draft = {
    v: 1,
    name: 'Latch it',
    inputs: [['S', 4, -1], ['R', 4, 3]],
    outputs: [['Q', 7, 1]],
    goal: {
      steps: [
        { set: { R: 1 }, ticks: 6 }, { set: { R: 0 }, ticks: 6 },
        { set: { S: 1 }, ticks: 6 }, { set: { S: 0 }, ticks: 6 },
        { set: { R: 1 }, ticks: 6 },
      ],
    },
    starter: starterFrom(grid),
  };
  const spec = recordFrom(grid, sanitizeSpec(draft));
  assert.deepEqual(spec.goal.steps.map((s) => s.expect.Q), [0, 0, 1, 1, 0]);
  const level = customLevel(spec);
  assert.equal(level.check(grid).pass, true);
  assert.equal(level.check(level.build()).pass, false);
});

test('display outputs record and grade hex values', () => {
  const b = busDisplay();
  const io = detectIO(b.grid); // 4 toggles; outputs: 4 lamps then the display, in reading order
  const spec = recordFrom(b.grid, sanitizeSpec({ v: 1, ...io, goal: { table: [] }, starter: starterFrom(b.grid) }));
  const dispIndex = io.outputs.findIndex(([, x, y]) => x === 13 && y === 0);
  assert.ok(dispIndex >= 0);
  assert.deepEqual(spec.goal.table.map((row) => row[dispIndex]), Array.from({ length: 16 }, (_, n) => n));
  assert.equal(customLevel(spec).check(b.grid).pass, true);
});

test('a level survives a share link and grades the same', async () => {
  const { grid, spec } = halfAdderLevel();
  const back = sanitizeSpec(await unpackBoard(await packBoard(spec)));
  assert.deepEqual(back.goal, spec.goal);
  assert.equal(customLevel(back).check(grid).pass, true);
});

test('hand-edited or junk specs are cleaned up or rejected', () => {
  assert.throws(() => sanitizeSpec({ v: 2 }));
  assert.throws(() => sanitizeSpec({ v: 1, inputs: [], outputs: [], starter: { v: 1, cells: [] } }), /no goal/);
  assert.throws(() => sanitizeSpec({ v: 1, goal: { table: [] }, starter: 'nope' }));
  const s = sanitizeSpec({
    v: 1,
    name: 'x'.repeat(500),
    inputs: [['A<script>', 0, 0], ['B', 'no', 0]],
    outputs: [['Q', 5, 0]],
    goal: { table: [[99], ['a'], [1]] },
    forbid: ['xor', 'rm -rf', 'lamp'],
    starter: { v: 1, cells: [[0, 0, 'g0'], [5, 0, 'l']] },
  });
  assert.equal(s.name.length, 60);
  assert.deepEqual(s.inputs, [['Ascript', 0, 0]]);
  assert.deepEqual(s.goal.table, [[15], [0]]); // 2 rows for 1 input, values clamped
  assert.deepEqual(s.forbid, ['xor']);
});
