import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { adder4, fullAdder, halfAdder, gallery, EXAMPLES } from '../src/core/examples.js';

const setSwitch = (e, [x, y], on) => {
  if (!!e.grid.get(x, y).on !== !!on) e.toggle(x, y);
};
const lit = (e, [x, y]) => (e.isLit(x, y) ? 1 : 0);
const bitsOf = (n, width) => Array.from({ length: width }, (_, i) => (n >> (width - 1 - i)) & 1);
const toNumber = (bits) => bits.reduce((acc, b) => acc * 2 + b, 0);

test('every example uses only real cells and builds cleanly', () => {
  for (const ex of EXAMPLES) {
    const { grid } = ex.build();
    const e = new Engine(grid);
    assert.doesNotThrow(() => {
      e.build(0);
      for (let i = 0; i < 4; i++) e.tick();
    }, ex.id);
    assert.ok(grid.cells.size > 10, ex.id);
  }
});

test('half adder truth table', () => {
  const { grid, io } = halfAdder();
  const e = new Engine(grid);
  e.build(0);
  for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    setSwitch(e, io.a, a);
    setSwitch(e, io.b, b);
    e.tick();
    assert.equal(lit(e, io.sum), a ^ b, `sum ${a}+${b}`);
    assert.equal(lit(e, io.carry), a & b, `carry ${a}+${b}`);
  }
});

test('full adder truth table (all 8 rows)', () => {
  const { grid, io } = fullAdder();
  const e = new Engine(grid);
  e.build(0);
  for (let n = 0; n < 8; n++) {
    const [a, b, c] = bitsOf(n, 3);
    setSwitch(e, io.a, a);
    setSwitch(e, io.b, b);
    setSwitch(e, io.cin, c);
    e.tick();
    const total = a + b + c;
    assert.equal(lit(e, io.sum), total & 1, `sum of ${a}${b}${c}`);
    assert.equal(lit(e, io.cout), total >> 1, `carry of ${a}${b}${c}`);
  }
});

// Ripple-carry: stage i's carry is ready i+1 ticks after the inputs change,
// so the 5-bit result is final within 5 ticks.
const SETTLE_TICKS = 5;

test('4-bit adder: all 256 input pairs add correctly', () => {
  const { grid, io } = adder4();
  const e = new Engine(grid);
  e.build(0);
  const failures = [];
  for (let a = 0; a < 16; a++) {
    for (let b = 0; b < 16; b++) {
      bitsOf(a, 4).forEach((v, i) => setSwitch(e, io.a[i], v));
      bitsOf(b, 4).forEach((v, i) => setSwitch(e, io.b[i], v));
      for (let t = 0; t < SETTLE_TICKS; t++) e.tick();
      const got = toNumber(io.out.map((c) => lit(e, c)));
      if (got !== a + b) failures.push(`${a}+${b}=${got}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('4-bit adder: the carry visibly ripples, one stage per tick', () => {
  const { grid, io } = adder4();
  const e = new Engine(grid);
  e.build(0);
  // 15 + 0 settles to 01111.
  io.a.forEach((c) => setSwitch(e, c, 1));
  for (let t = 0; t < SETTLE_TICKS; t++) e.tick();
  assert.equal(toNumber(io.out.map((c) => lit(e, c))), 15);
  // Now add 1: the carry has to travel through all four stages.
  setSwitch(e, io.b[3], 1);
  const frames = [];
  for (let t = 0; t < SETTLE_TICKS; t++) {
    e.tick();
    frames.push(io.out.map((c) => lit(e, c)).join(''));
  }
  assert.equal(frames.at(-1), '10000');
  // Intermediate states differ: the result is genuinely computed over time.
  assert.ok(new Set(frames).size >= 3, frames.join(' '));
  assert.notEqual(frames[0], '10000');
});

test('4-bit adder: result is stable once settled (no oscillation)', () => {
  const { grid, io } = adder4();
  const e = new Engine(grid);
  e.build(0);
  bitsOf(11, 4).forEach((v, i) => setSwitch(e, io.a[i], v));
  bitsOf(7, 4).forEach((v, i) => setSwitch(e, io.b[i], v));
  for (let t = 0; t < SETTLE_TICKS; t++) e.tick();
  const snap = () => io.out.map((c) => lit(e, c)).join('');
  const first = snap();
  for (let t = 0; t < 20; t++) {
    e.tick();
    assert.equal(snap(), first);
  }
  assert.equal(parseInt(first, 2), 18);
});

test('readout metadata points at real switches and lamps', () => {
  for (const build of [adder4, fullAdder, halfAdder]) {
    const { grid, meta } = build();
    for (const r of meta.readouts) {
      for (const [x, y] of r.cells) {
        const c = grid.get(x, y);
        assert.ok(c, `${meta.title} ${r.label} ${x},${y}`);
        assert.equal(c.type, r.result ? 'lamp' : 'switch', `${meta.title} ${r.label}`);
      }
    }
  }
  assert.ok(gallery().grid.cells.size > 0);
});
