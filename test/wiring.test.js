import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { Engine } from '../src/core/engine.js';
import { WireStroke } from '../src/core/wiring.js';
import { GUIDES } from '../src/core/guide.js';
import { levelById } from '../src/core/campaign.js';

const T = { type: 'trace' };
const board = (cells) => {
  const g = new Grid();
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
  return g;
};
// Drag through the given pointer samples and drop. Returns the stroke too.
function drag(grid, points, { type = 'trace', inside } = {}) {
  const before = new Map([...grid.cells].map(([k, c]) => [k, JSON.stringify(c)]));
  const e = new Engine(grid);
  const s = new WireStroke(e, type, inside);
  s.start(...points[0]);
  for (const p of points.slice(1)) s.move(...p);
  assert.deepEqual([...grid.cells].map(([k, c]) => [k, JSON.stringify(c)]), [...before], 'the board is untouched while dragging');
  const links = s.links();
  for (const [x, y] of s.added()) grid.set(x, y, { type });
  for (const [k, c] of before) assert.equal(JSON.stringify(grid.cells.get(k)), c, `${k} was replaced`);
  e.ensureBuilt();
  return { s, e, links, laid: s.added.call({ path: s.path, grid: board([]) }).map(String) };
}
const joined = (e, a, b) => e.wires.get(a).net === e.wires.get(b).net;
const connected = (path) => path.every((p, i) => !i || Math.abs(p[0] - path[i - 1][0]) + Math.abs(p[1] - path[i - 1][1]) === 1);

test('a fast drag leaves no gaps, straight, diagonal or round a corner', () => {
  for (const pts of [[[0, 0], [9, 0]], [[0, 0], [5, 4]], [[0, 0], [6, 0], [6, 5]], [[3, 3], [-4, 1], [-4, -6]]]) {
    const { s } = drag(new Grid(), pts);
    assert.ok(connected(s.path), JSON.stringify(s.path));
    assert.deepEqual(s.path[0], pts[0]);
    assert.deepEqual(s.path.at(-1), pts.at(-1));
    for (const p of pts) assert.ok(s.path.some((q) => String(q) === String(p)), `visits ${p}`);
  }
});

test('starting on a toggle or gate wires from it and leaves it alone', () => {
  const g = board([[0, 0, { type: 'switch', on: true }], [5, 0, { type: 'nand', dir: 0 }]]);
  const { links, laid } = drag(g, [[0, 0], [5, 0]]);
  assert.deepEqual(laid, ['1,0', '2,0', '3,0', '4,0']);
  assert.equal(links.filter((l) => l.ok).length, 2);
  assert.equal(links.filter((l) => !l.ok).length, 0);
});

test('a tap on a part lays nothing', () => {
  assert.equal(drag(board([[0, 0, { type: 'nand', dir: 0 }]]), [[0, 0]]).laid.length, 0);
});

test('straight through a gate wires its input and its output, without shorting them', () => {
  const g = board([[0, 0, { type: 'switch' }], [6, 0, { type: 'nand', dir: 0 }], [12, 0, { type: 'lamp' }]]);
  const { e, laid } = drag(g, [[0, 0], [12, 0]]);
  assert.equal(laid.length, 10);
  assert.ok(!joined(e, '5,0', '7,0'));
});

test('a part with no way through is gone round, in one piece', () => {
  for (const type of ['lamp', 'switch', 'label']) {
    const { s } = drag(board([[4, 0, { type, text: 'x' }]]), [[0, 0], [8, 0]]);
    assert.ok(connected(s.path), `${type}: ${JSON.stringify(s.path)}`);
    assert.deepEqual(s.path.at(-1), [8, 0]);
  }
});

test('a diagonal flick onto a part arrives at a side that connects', () => {
  const g = board([[0, 0, { type: 'switch' }], [6, 3, { type: 'not', dir: 0 }]]);
  const { s } = drag(g, [[0, 0], [6, 3]]);
  assert.deepEqual(s.path.at(-1), [5, 3], 'NOT only listens at its back');
});

test('a route keeps clear of other wires when there is room', () => {
  const g = board(Array.from({ length: 5 }, (_, i) => [i + 1, 1, T]));
  const { links } = drag(g, [[0, -2], [8, 3]]);
  assert.equal(links.filter((l) => !l.ok).length, 0, JSON.stringify(links));
});

test('brushing past or crossing another wire is flagged; where the wire ends is not', () => {
  const lane = Array.from({ length: 5 }, (_, i) => [i + 2, 1, T]);
  const past = drag(board(lane), [[0, 0], [8, 0]]).links;
  assert.equal(past.filter((l) => !l.ok).length, 5);
  const across = drag(board(lane), [[4, -2], [4, 4]]).links;
  assert.deepEqual(across.filter((l) => !l.ok).map((l) => String(l.from)), ['4,0', '4,1', '4,2']);
  const onto = drag(board(lane), [[4, -2], [4, 1]]).links;
  assert.ok(onto.some((l) => l.ok) && onto.every((l) => l.ok), JSON.stringify(onto));
});

test('the cue matches what the engine really joins', () => {
  // a nand whose side input the wire passes, and an unrelated lane
  const g = board([[3, 1, { type: 'nand', dir: 0 }], [6, 1, T], [6, 2, T], [9, 2, T]]);
  const { links, e } = drag(g, [[0, 0], [9, 0]]);
  const flagged = new Set(links.filter((l) => !l.ok).map((l) => String(l.to)));
  assert.deepEqual([...flagged], ['6,1']);
  assert.ok(links.some((l) => l.ok && String(l.to) === '3,1'), 'the spare input shows as a plain connection');
  assert.ok(joined(e, '0,0', '6,1') && !joined(e, '0,0', '9,2'));
  assert.equal(e.portNet.get('3,1:3'), e.wires.get('0,0').net);
});

test('dragging back takes the end off; a one-cell wobble is ironed out', () => {
  assert.deepEqual(drag(new Grid(), [[0, 0], [6, 0], [2, 0]]).laid, ['0,0', '1,0', '2,0']);
  assert.deepEqual(drag(new Grid(), [[0, 0], [2, 0], [2, 1], [3, 1], [3, 0], [5, 0]]).laid, ['0,0', '1,0', '2,0', '3,0', '4,0', '5,0']);
});

test('a bridge is crossed straight, and buses and traces never merge', () => {
  const g = board([[3, 0, { type: 'bridge' }], [3, -1, T], [3, 1, T]]);
  const { e, laid } = drag(g, [[0, 0], [6, 0]]);
  assert.deepEqual(laid, ['0,0', '1,0', '2,0', '4,0', '5,0', '6,0']);
  assert.equal(e.wires.get('2,0').net, e.wires.get('4,0').net);
  assert.notEqual(e.wires.get('2,0').net, e.wires.get('3,1').net);
  const bus = drag(board([[2, 0, T]]), [[0, 0], [4, 0]], { type: 'bus' });
  assert.ok(connected(bus.s.path) && !bus.laid.includes('2,0'));
  assert.equal(bus.links.length, 0);
});

test('a wire stops at the die edge', () => {
  const { s } = drag(new Grid(), [[0, 0], [9, 0]], { inside: (x) => x <= 5 });
  assert.deepEqual(s.path.at(-1), [5, 0]);
  assert.ok(s.blocked);
});

// Every wire step of the guided contracts, dragged end to end in one go.
for (const [id, guide] of Object.entries(GUIDES)) {
  test(`guide ${id}: its wires can be dragged, with no false alarm`, () => {
    const g = levelById(id).build();
    for (const step of guide) {
      if (step.tool !== 'trace') {
        for (const [x, y] of step.cells) g.set(x, y, { type: step.tool, dir: step.dir });
        continue;
      }
      const runs = [];
      for (const p of step.cells) {
        const r = runs.find((q) => [q[0], q.at(-1)].some((o) => Math.abs(o[0] - p[0]) + Math.abs(o[1] - p[1]) === 1));
        if (!r) runs.push([p]);
        else if (Math.abs(r.at(-1)[0] - p[0]) + Math.abs(r.at(-1)[1] - p[1]) === 1) r.push(p);
        else r.unshift(p);
      }
      for (const r of runs) assert.deepEqual(drag(g, r).links.filter((l) => !l.ok), [], `${id} ${JSON.stringify(r)}`);
    }
    assert.equal(levelById(id).check(g).pass, true);
  });
}
