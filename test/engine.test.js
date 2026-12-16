import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { Engine, TYPES } from '../src/core/engine.js';
import { parseLayout } from '../src/core/layout.js';

const engineFor = (art) => {
  const e = new Engine(parseLayout(art));
  e.build(0);
  return e;
};

test('a spring lights a lamp through a trace', () => {
  const e = engineFor('S====L');
  assert.equal(e.isLit(5, 0), true);
  for (let x = 1; x <= 4; x++) assert.equal(e.isLit(x, 0), true);
});

test('a lamp with no driver stays dark', () => {
  const e = engineFor('=====L');
  assert.equal(e.isLit(5, 0), false);
  assert.equal(e.isLit(0, 0), false);
});

test('a toggle switches its lamp on and off', () => {
  const e = engineFor('o===L');
  assert.equal(e.isLit(4, 0), false);
  e.toggle(0, 0, 10);
  assert.equal(e.isLit(4, 0), true);
  assert.equal(e.isLit(2, 0), true);
  e.toggle(0, 0, 20);
  assert.equal(e.isLit(4, 0), false);
  assert.equal(e.isLit(2, 0), false);
});

test('traces bend and branch; every branch carries the signal', () => {
  const e = engineFor(`
O==L
.=..
.===L
`);
  assert.equal(e.isLit(3, 0), true);
  assert.equal(e.isLit(4, 2), true);
});

test('separate nets do not bleed into each other', () => {
  const e = engineFor(`
S==L
....
o==L
`);
  assert.equal(e.isLit(3, 0), true);
  assert.equal(e.isLit(3, 2), false);
  assert.equal(e.isLit(1, 2), false);
});

test('diagonal neighbours are not connected', () => {
  const e = engineFor(`
S...
.=.L
`);
  assert.equal(e.isLit(1, 1), false);
});

test('two drivers on one net act as wired-OR', () => {
  const e = engineFor(`
o=
.===L
o=
`);
  // switches at (0,0) and (0,2); the column of trace joins them.
  e.grid.set(1, 1, { type: 'trace' });
  e.build(0);
  assert.equal(e.isLit(4, 1), false);
  e.toggle(0, 0);
  assert.equal(e.isLit(4, 1), true);
  e.toggle(0, 2);
  assert.equal(e.isLit(4, 1), true);
  e.toggle(0, 0);
  assert.equal(e.isLit(4, 1), true);
  e.toggle(0, 2);
  assert.equal(e.isLit(4, 1), false);
});

test('a loop of trace does not latch once its driver is removed', () => {
  const e = engineFor(`
S===
.=.=
.===L
`);
  assert.equal(e.isLit(4, 2), true);
  e.grid.remove(0, 0);
  e.build(0);
  assert.equal(e.isLit(4, 2), false);
  assert.equal(e.isLit(2, 0), false);
});

test('components that touch connect directly through facing ports', () => {
  const e = engineFor('SL');
  assert.equal(e.isLit(1, 0), true);
});

test('editing rebuilds nets: erasing a trace cuts the lamp off', () => {
  const e = engineFor('S====L');
  e.grid.remove(3, 0);
  e.settle(0);
  assert.equal(e.isLit(5, 0), false);
  assert.equal(e.isLit(2, 0), true);
  e.grid.set(3, 0, { type: 'trace' });
  e.settle(0);
  assert.equal(e.isLit(5, 0), true);
});

test('wave distances count cells from the driver along the trace', () => {
  const e = engineFor(`
S===
...=
...=L
`);
  assert.equal(e.wireAt(1, 0).dist, 0);
  assert.equal(e.wireAt(3, 0).dist, 2);
  assert.equal(e.wireAt(3, 2).dist, 4);
  assert.equal(e.wireAt(1, 0).enter, 2); // entered from the west
  assert.equal(e.wireAt(3, 1).enter, 3); // entered from the north
  assert.equal(e.compAt(4, 2).arrive[2], 5);
});

test('a change records when it happened so the renderer can animate it', () => {
  const e = engineFor('o==L');
  e.toggle(0, 0, 1234);
  assert.equal(e.wireAt(1, 0).changeAt, 1234);
  assert.equal(e.compAt(3, 0).changeAt, 1234);
});

test('ticks advance the counter and are deterministic', () => {
  const art = `
S==L.o==L
.........
O=====L..
`;
  const a = engineFor(art);
  const b = engineFor(art);
  for (let i = 0; i < 10; i++) {
    a.tick(i);
    b.tick(i);
  }
  assert.equal(a.tickCount, 10);
  const snap = (e) => [...e.grid.cells.keys()].sort().map((k) => `${k}:${+e.isLit(...k.split(',').map(Number))}`);
  assert.deepEqual(snap(a), snap(b));
});

test('clocked components sample together, then commit together', () => {
  // A throwaway one-tick buffer: output := west input on each tick.
  TYPES.__buf = {
    ports: () => ['out', 'none', 'in', 'none'],
    step: (c, ins) => ins[2],
  };
  try {
    const g = new Grid();
    g.set(0, 0, { type: 'switch', on: false });
    g.set(1, 0, { type: '__buf' });
    g.set(2, 0, { type: '__buf' });
    g.set(3, 0, { type: 'lamp' });
    const e = new Engine(g);
    e.build(0);
    e.toggle(0, 0);
    assert.equal(e.isLit(3, 0), false); // buffers haven't ticked yet
    e.tick();
    assert.equal(e.isLit(3, 0), false); // first buffer high, second still low
    e.tick();
    assert.equal(e.isLit(3, 0), true); // two ticks for two buffers
  } finally {
    delete TYPES.__buf;
  }
});
