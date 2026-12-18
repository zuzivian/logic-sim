import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { parseLayout } from '../src/core/layout.js';
import { busDisplay, counterDisplay } from '../src/core/examples.js';
import { encodeCell, decodeCell, boardToData, dataToBoard } from '../src/core/serialize.js';

const set = (e, [x, y], on) => {
  if (!!e.grid.get(x, y).on !== !!on) e.toggle(x, y);
};
const settle = (e, n = 3) => {
  for (let i = 0; i < n; i++) e.tick();
};
const engineOf = ({ grid }) => {
  const e = new Engine(grid);
  e.build(0);
  return e;
};

test('bus & display: every 4-bit value goes onto the bus, the display and back out', () => {
  const b = busDisplay();
  const e = engineOf(b);
  for (let n = 0; n < 16; n++) {
    b.io.in.forEach((c, i) => set(e, c, (n >> (3 - i)) & 1));
    settle(e);
    assert.equal(e.compAt(...b.io.display).value, n, `display shows ${n}`);
    const out = b.io.out.map(([x, y]) => (e.isLit(x, y) ? 1 : 0)).join('');
    assert.equal(parseInt(out, 2), n, `splits read ${n}`);
  }
});

test('join and split each take one tick, like gates', () => {
  const b = busDisplay();
  const e = engineOf(b);
  set(e, b.io.in[3], 1); // bit 0
  assert.equal(e.compAt(...b.io.display).value, 0);
  e.tick();
  assert.equal(e.compAt(...b.io.display).value, 1, 'join: one tick to reach the bus');
  assert.equal(e.isLit(...b.io.out[3]), false);
  e.tick();
  assert.equal(e.isLit(...b.io.out[3]), true, 'split: one more tick to the lamp');
});

test('bit traces and buses never connect, even when they touch', () => {
  // A toggle's trace runs right up against a bus; the lamp on the bus side
  // must stay dark, and the display must read 0.
  const e = new Engine(parseLayout(`
O==uu7
...u..
...L..
`, { legend: { u: { type: 'bus' }, 7: { type: 'display' } } }));
  e.build(0);
  settle(e);
  assert.equal(e.compAt(5, 0).value, 0);
  assert.equal(e.isLit(3, 2), false);
  assert.equal(e.isLit(2, 0), true); // the trace itself is live
});

test('two joins on the same bit OR together; split reads the chosen bit', () => {
  const legend = {
    u: { type: 'bus' },
    j: { type: 'join', dir: 1, bit: 2 },
    k: { type: 'join', dir: 1, bit: 2 },
    s: { type: 'split', dir: 3, bit: 2 },
    t: { type: 'split', dir: 3, bit: 1 },
  };
  const e = new Engine(parseLayout(`
L.L
=.=
s.t
uuuuu
j.k
=.=
o.o
`, { legend }));
  e.build(0);
  set(e, [0, 6], 1);
  settle(e);
  assert.equal(e.isLit(0, 0), true, 'bit 2 set by the first join');
  assert.equal(e.isLit(2, 0), false, 'bit 1 untouched');
  set(e, [2, 6], 1);
  settle(e);
  assert.equal(e.isLit(0, 0), true, 'still set with both joins on');
  set(e, [0, 6], 0);
  settle(e);
  assert.equal(e.isLit(0, 0), true, 'second join keeps it set');
});

test('counter on a display counts 1..15, 0, 1… on the digit', () => {
  const PERIOD = 8;
  const c = counterDisplay(PERIOD);
  const e = engineOf(c);
  const seen = [];
  for (let t = 0; t < PERIOD * 18; t++) {
    e.tick();
    if (t % PERIOD === PERIOD - 1) seen.push(e.compAt(...c.io.display).value);
  }
  assert.deepEqual(seen, Array.from({ length: 18 }, (_, i) => (i + 1) % 16));
});

test('bus parts round-trip through save codes and share data', () => {
  for (const cell of [
    { type: 'bus' },
    { type: 'display' },
    { type: 'join', dir: 2, bit: 5 },
    { type: 'split', dir: 1, bit: 7 },
  ]) {
    assert.deepEqual(decodeCell(encodeCell(cell)), cell);
  }
  assert.deepEqual(decodeCell('y0.99'), { type: 'split', dir: 0, bit: 7 }); // clamped
  const { grid, meta } = busDisplay();
  const back = dataToBoard(JSON.parse(JSON.stringify(boardToData(grid, meta))));
  assert.equal(back.grid.cells.size, grid.cells.size);
});
