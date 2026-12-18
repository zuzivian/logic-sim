import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { parseLayout } from '../src/core/layout.js';
import { memory, register4, counter4 } from '../src/core/examples.js';
import { boardToData, dataToBoard, encodeCell, decodeCell } from '../src/core/serialize.js';

const lit = (e, x, y) => (e.isLit(x, y) ? 1 : 0);
const set = (e, x, y, on) => {
  if (!!e.grid.get(x, y).on !== !!on) e.toggle(x, y);
};
const engineOf = ({ grid }) => {
  const e = new Engine(grid);
  e.build(0);
  return e;
};

// Latch facing east: S toggle north, R toggle south, Q lamp east, Q̄ lamp west.
const LATCH = `
..o..
..=..
L=Q=L
..=..
..o..
`;
const latch = () => {
  const e = new Engine(parseLayout(LATCH, { legend: { Q: { type: 'latch', dir: 0 } } }));
  e.build(0);
  return e;
};

test('SR latch: powers up reset, Q̄ is the complement', () => {
  const e = latch();
  e.tick();
  assert.deepEqual([lit(e, 4, 2), lit(e, 0, 2)], [0, 1]);
});

test('SR latch: S sets, R resets, and it holds in between', () => {
  const e = latch();
  set(e, 2, 0, 1); e.tick();
  assert.equal(lit(e, 4, 2), 1, 'set');
  set(e, 2, 0, 0); e.tick(); e.tick();
  assert.equal(lit(e, 4, 2), 1, 'holds after S is released');
  assert.equal(lit(e, 0, 2), 0);
  set(e, 2, 4, 1); e.tick();
  assert.equal(lit(e, 4, 2), 0, 'reset');
  set(e, 2, 4, 0); e.tick(); e.tick();
  assert.equal(lit(e, 4, 2), 0, 'holds after R is released');
});

test('SR latch: R wins when both are on; answers one tick after its inputs', () => {
  const e = latch();
  set(e, 2, 0, 1);
  assert.equal(lit(e, 4, 2), 0, 'nothing before the tick');
  e.tick();
  assert.equal(lit(e, 4, 2), 1);
  set(e, 2, 4, 1); e.tick();
  assert.equal(lit(e, 4, 2), 0, 'reset dominates');
});

// D flip-flop facing east: D toggle west, clock toggle north, Q lamp east,
// Q̄ lamp south.
const DFF = `
..o..
..=..
o=F=L
..=..
..L..
`;
const dff = () => {
  const e = new Engine(parseLayout(DFF, { legend: { F: { type: 'dff', dir: 0 } } }));
  e.build(0);
  return e;
};
const D = [0, 2], CLK = [2, 0], Q = [4, 2], NQ = [2, 4];
const q = (e) => lit(e, ...Q);

test('D flip-flop: captures D on a rising clock edge only', () => {
  const e = dff();
  e.tick();
  assert.equal(q(e), 0, 'powers up 0');
  set(e, ...D, 1); e.tick(); e.tick();
  assert.equal(q(e), 0, 'D alone does nothing');
  set(e, ...CLK, 1); e.tick();
  assert.equal(q(e), 1, 'rising edge captures D=1');
  assert.equal(lit(e, ...NQ), 0, 'Q̄ is the complement');
});

test('D flip-flop: ignores D while the clock stays high, and the falling edge', () => {
  const e = dff();
  e.tick(); // baseline: clock low
  set(e, ...D, 1); set(e, ...CLK, 1); e.tick();
  assert.equal(q(e), 1);
  set(e, ...D, 0); e.tick(); e.tick();
  assert.equal(q(e), 1, 'D change while clock high is ignored');
  set(e, ...CLK, 0); e.tick();
  assert.equal(q(e), 1, 'falling edge is ignored');
  set(e, ...CLK, 1); e.tick();
  assert.equal(q(e), 0, 'next rising edge captures the new D');
});

test('D flip-flop: an edge is counted once, however long the clock stays high', () => {
  const e = dff();
  e.tick();
  set(e, ...CLK, 1); e.tick(); // captures D=0
  set(e, ...D, 1);
  for (let i = 0; i < 5; i++) e.tick();
  assert.equal(q(e), 0);
});

test('D flip-flop: D and clock changing in the same tick capture the new D', () => {
  const e = dff();
  e.tick();
  set(e, ...D, 1);
  set(e, ...CLK, 1);
  e.tick();
  assert.equal(q(e), 1);
});

test('D flip-flop on a clock part: Q follows D once per period', () => {
  const e = new Engine(parseLayout(`
..C..
..=..
o=F=L
`, { legend: { F: { type: 'dff', dir: 0 }, C: { type: 'clock', period: 4 } } }));
  e.build(0);
  set(e, 0, 2, 1);
  let firstOn = -1;
  for (let t = 1; t <= 8 && firstOn < 0; t++) {
    e.tick();
    if (lit(e, 4, 2)) firstOn = t;
  }
  // Clock goes high on tick 1; the flip-flop sees it on tick 2.
  assert.equal(firstOn, 2);
});

test('memory example: latch and flip-flop behave on the example board', () => {
  const e = engineOf(memory());
  set(e, 4, -1, 1); e.tick(); set(e, 4, -1, 0); e.tick();
  assert.equal(lit(e, 7, 1), 1, 'latch remembers set');
  set(e, 13, 1, 1); set(e, 15, -1, 1); e.tick();
  assert.equal(lit(e, 18, 1), 1, 'flip-flop captured D');
  assert.equal(lit(e, 15, 3), 0);
});

test('4-bit register: loads all bits on the load edge and holds them', () => {
  const r = register4();
  const e = engineOf(r);
  const value = () => r.io.q.reduce((n, [x, y]) => n * 2 + lit(e, x, y), 0);
  const setD = (n) => r.io.d.forEach(([x, y], i) => set(e, x, y, (n >> (3 - i)) & 1));
  const pulseLoad = () => {
    set(e, ...r.io.load, 1); e.tick(); e.tick();
    set(e, ...r.io.load, 0); e.tick();
  };
  for (const n of [0b1011, 0b0110, 0b1111, 0]) {
    setD(n);
    e.tick();
    pulseLoad();
    assert.equal(value(), n, `loaded ${n}`);
    setD(~n & 15); // change D without loading
    e.tick(); e.tick();
    assert.equal(value(), n, `held ${n}`);
  }
});

test('4-bit counter: counts 0..15 and wraps, one step per clock period', () => {
  const PERIOD = 8;
  const c = counter4(PERIOD);
  const e = engineOf(c);
  const value = () => c.io.q.reduce((n, [x, y]) => n * 2 + lit(e, x, y), 0);
  const seen = [];
  for (let t = 0; t < PERIOD * 20; t++) {
    e.tick();
    // Sample just before each rising edge, when the ripple has settled.
    if (t % PERIOD === PERIOD - 1) seen.push(value());
  }
  const expect = Array.from({ length: 20 }, (_, i) => (i + 1) % 16);
  assert.deepEqual(seen, expect);
});

test('latch and flip-flop round-trip through save codes and share data', () => {
  for (const c of [{ type: 'latch', dir: 2 }, { type: 'dff', dir: 3 }]) {
    assert.deepEqual(decodeCell(encodeCell(c)), c);
  }
  const { grid, meta } = counter4();
  const back = dataToBoard(JSON.parse(JSON.stringify(boardToData(grid, meta))));
  assert.equal(back.grid.cells.size, grid.cells.size);
  assert.deepEqual(back.grid.get(10, 0), { type: 'dff', dir: 1 });
});

test('D flip-flop: a clock that is already high at power-up is not an edge', () => {
  const e = new Engine(parseLayout(`
..S..
..=..
S=F=L
`, { legend: { F: { type: 'dff', dir: 0 } } }));
  e.build(0);
  for (let i = 0; i < 4; i++) e.tick();
  assert.equal(lit(e, 4, 2), 0);
});
