import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { Engine } from '../src/core/engine.js';
import { WireStroke, EraseStroke } from '../src/core/wiring.js';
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
  const laid = s.added().map(String);
  s.lay();
  for (const [k, c] of before) assert.equal(grid.cells.get(k).type, JSON.parse(c).type, `${k} was replaced`);
  e.ensureBuilt();
  return { s, e, links, laid };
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
  assert.deepEqual(links.map((l) => String(l.to)).sort(), ['0,0', '5,0']);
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

test('a route goes round other wires when there is room', () => {
  const g = board(Array.from({ length: 5 }, (_, i) => [i + 1, 1, T]));
  const { links, laid } = drag(g, [[0, -2], [8, 3]]);
  assert.deepEqual(links, []);
  assert.equal(laid.length, 14);
});

test('passing beside a wire, a lamp or a gate input joins nothing', () => {
  const lane = Array.from({ length: 5 }, (_, i) => [i + 2, 1, T]); // from before masks
  const g = board([...lane, [8, 1, { type: 'lamp' }], [10, 1, { type: 'nand', dir: 0 }], [3, -1, { type: 'switch' }]]);
  const { links, e } = drag(g, [[0, 0], [14, 0]]);
  assert.deepEqual(links, []);
  assert.ok(!joined(e, '3,0', '3,1'));
  for (const port of ['8,1:3', '10,1:3', '3,-1:1']) assert.notEqual(e.portNet.get(port), e.wires.get('0,0').net, port);
});

test('starting or ending on a wire joins it, and so does dragging across it', () => {
  const lane = () => { const g = new Grid(); drag(g, [[2, 1], [6, 1]]); return g; };
  const onto = drag(lane(), [[4, -2], [4, 1]]);
  assert.deepEqual(onto.links.map((l) => String(l.to)), ['4,1']);
  assert.ok(joined(onto.e, '4,-2', '2,1'));
  assert.ok(joined(drag(lane(), [[4, 1], [4, -2]]).e, '4,-2', '6,1'));
  const across = drag(lane(), [[4, -2], [4, 4]]).e;
  assert.ok(joined(across, '4,-2', '4,1') && joined(across, '4,4', '4,1'));
});

test('two wires already side by side are joined by dragging from one to the other', () => {
  const g = new Grid();
  drag(g, [[0, 0], [6, 0]]);
  const { e } = drag(g, [[0, 1], [6, 1]]);
  assert.ok(!joined(e, '3,0', '3,1'));
  assert.ok(joined(drag(g, [[3, 0], [3, 1]]).e, '3,0', '3,1'));
});

test('a wire dragged onto a lamp and on past it joins the lamp; backing off undoes that', () => {
  const lamp = () => board([[4, 0, { type: 'lamp' }]]);
  const on = drag(lamp(), [[0, 0], [4, 0], [4, 3], [8, 3]]);
  assert.equal(on.e.portNet.get('4,0:2'), on.e.wires.get('0,0').net);
  const off = drag(lamp(), [[0, 0], [4, 0], [2, 0], [2, 3]]);
  assert.notEqual(off.e.portNet.get('4,0:2'), off.e.wires.get('0,0').net);
});

test('a hairpin keeps both its lanes, unjoined', () => {
  const { e, laid } = drag(new Grid(), [[0, 0], [0, 4], [1, 4], [1, 0]]);
  assert.equal(laid.length, 10);
  assert.equal(e.wires.get('0,1').conn, 0b1010);
  assert.equal(e.wires.get('1,1').conn, 0b1010);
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

// Every wire step of the guided contracts, however the player splits it into
// strokes and taps, each drawn either way.
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) / (0x7fffffff >> 8);
for (const [id, guide] of Object.entries(GUIDES)) {
  test(`guide ${id}: drawing its cells solves it, in any pieces`, () => {
    for (let seed = 0; seed < 100; seed++) {
      const rand = rng(seed + 1);
      const g = levelById(id).build();
      const drawn = [];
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
        for (const r of runs) {
          for (let i = 0, n; i < r.length; i += n) {
            n = seed ? 1 + Math.floor(rand() * r.length) : r.length;
            drawn.push(r.slice(i, i + n));
            if (seed && rand() < 0.4) drawn.at(-1).reverse();
            drag(g, drawn.at(-1));
          }
        }
      }
      const res = levelById(id).check(g);
      assert.equal(res.pass, true, `seed ${seed}: ${JSON.stringify(drawn)}`);
    }
  });
}

// --- Which pin a drag reaches ------------------------------------------------------
const SW = { type: 'switch' }, LAMP = { type: 'lamp' };
const gate = (type, dir = 0) => ({ type, dir });
function aimed(g, points) {
  const e = new Engine(g);
  const s = new WireStroke(e, 'trace');
  s.start(...points[0]);
  for (const p of points.slice(1)) s.move(...p);
  s.aim();
  const links = s.links();
  s.lay();
  e.ensureBuilt();
  return { s, e, links, net: (id) => e.portNet.get(id) ?? e.wires.get(id)?.net };
}

test('a wire to a gate takes a free input, not the one another wire is on', () => {
  for (const pts of [[[0, 4], [1, 3], [2, 2], [3, 1], [5, 0], [6, 0]], [[0, 4], [4, 0], [6, 0]], [[0, 4], [6, 0]], [[0, 4], [9, 4], [9, 0], [6, 0]]]) {
    const g = board([[0, 0, SW], [0, 4, SW], [6, 0, gate('nand')]]);
    aimed(g, [[0, 0], [6, 0]]);
    const { net, links } = aimed(g, pts);
    assert.notEqual(net('0,0:0'), net('0,4:0'), `A and B stay apart: ${JSON.stringify(pts)}`);
    assert.ok([1, 3].some((d) => net(`6,0:${d}`) === net('0,4:3') || net(`6,0:${d}`) === net('0,4:0')), JSON.stringify(pts));
    assert.ok(links.some((l) => l.pin && String(l.to) === '6,0'), 'and the pin is marked before you let go');
  }
});

test('a wire from a gate to a lamp leaves by its output, whichever way it is pulled', () => {
  for (const type of ['nand', 'not']) for (const out of [[5, 0], [6, 1], [6, -1], [7, 0]]) {
    const { net } = aimed(board([[6, 0, gate(type)], [12, 3, LAMP]]), [[6, 0], out, [12, 3]]);
    assert.ok([0, 1, 2, 3].some((d) => net(`12,3:${d}`) === net('6,0:0')), `${type} pulled out at ${out}`);
    for (const d of [1, 2, 3]) if (net(`6,0:${d}`) !== undefined) assert.notEqual(net(`6,0:${d}`), net('6,0:0'));
  }
});

test('drawn backwards, from an input to the gate that feeds it, still works', () => {
  const { net } = aimed(board([[4, 0, gate('or')], [9, 0, gate('and')]]), [[9, 0], [4, 0]]);
  assert.equal(net('4,0:0'), net('9,0:2'));
});

test('a wire round a gate never ties its output to its own input', () => {
  for (const type of ['nand', 'not', 'xor', 'and', 'or']) {
    const g = board([[0, 0, SW], [6, 0, gate(type)], [12, 0, LAMP]]);
    aimed(g, [[0, 0], [6, 0]]);
    aimed(g, [[6, 0], [12, 0]]);
    const { net, links } = aimed(g, [[4, 0], [4, 2], [8, 2], [8, 0]]);
    assert.notEqual(net('6,0:2'), net('6,0:0'), type);
    assert.ok(links.some((l) => l.no), 'the refused joint is marked');
  }
});

test('a loop on purpose is still allowed: gate to itself, or a flip-flop\'s feedback', () => {
  const n = aimed(board([[6, 0, gate('not')]]), [[6, 0], [7, 0], [7, 2], [5, 2], [5, 0], [6, 0]]);
  assert.equal(n.net('6,0:0'), n.net('6,0:2'));
  const g = board([[6, 0, gate('dff')]]);
  const f = aimed(g, [[6, 1], [6, 2], [4, 2], [4, 0], [5, 0]]);
  assert.equal(f.net('6,0:1'), f.net('6,0:2'), 'not-Q back to D');
});

test('an erase drag that starts on a wire takes only wires; elsewhere it takes everything but what is fixed', () => {
  const lay = () => board([[0, 0, SW], [1, 0, T], [2, 0, T], [3, 0, gate('nand')], [4, 0, T], [5, 0, LAMP]]);
  const rub = (from, keep) => {
    const g = lay(), e = new EraseStroke(g, keep);
    e.start(...from);
    e.move(5, 0);
    assert.equal(g.cells.size, 6, 'nothing goes until you let go');
    e.apply();
    return [...g.cells.keys()].join(' ');
  };
  assert.equal(rub([1, 0]), '0,0 3,0 5,0');
  assert.equal(rub([0, 0]), '');
  assert.equal(rub([0, 0], (x) => x === 0 || x === 5), '0,0 5,0');
});
