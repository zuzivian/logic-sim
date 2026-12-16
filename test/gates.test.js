import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { parseLayout } from '../src/core/layout.js';

const engineFor = (art, legend) => {
  const e = new Engine(parseLayout(art, { legend }));
  e.build(0);
  return e;
};
const set = (e, x, y, on) => {
  if (!!e.grid.get(x, y).on !== !!on) e.toggle(x, y);
};

// Two toggles feed a gate from its north and south sides; a lamp reads it.
const twoInput = (ch) => `
.o==.....
...=.....
...${ch}==L..
...=.....
.o==.....
`;

const TRUTH = {
  A: [0, 0, 0, 1],
  R: [0, 1, 1, 1],
  X: [0, 1, 1, 0],
};

for (const [ch, table] of Object.entries(TRUTH)) {
  const name = { A: 'AND', R: 'OR', X: 'XOR' }[ch];
  test(`${name} truth table`, () => {
    const e = engineFor(twoInput(ch));
    [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(([a, b], i) => {
      set(e, 1, 0, a);
      set(e, 1, 4, b);
      e.tick();
      assert.equal(+e.isLit(6, 2), table[i], `${name}(${a},${b})`);
    });
  });
}

test('NOT truth table, input at the back', () => {
  const e = engineFor('o==N==L');
  e.tick();
  assert.equal(e.isLit(6, 0), true);
  e.toggle(0, 0);
  e.tick();
  assert.equal(e.isLit(6, 0), false);
});

test('gates use whichever input sides are wired (back + side works)', () => {
  const e = engineFor(`
.....o.
.....=.
o====A==L
`);
  set(e, 0, 2, 1);
  e.tick();
  assert.equal(e.isLit(8, 2), false);
  set(e, 5, 0, 1);
  e.tick();
  assert.equal(e.isLit(8, 2), true);
});

test('an AND with a single wired input acts as a buffer; unwired inputs are ignored', () => {
  const e = engineFor('o==A==L');
  e.toggle(0, 0);
  e.tick();
  assert.equal(e.isLit(6, 0), true);
});

test('each gate costs exactly one tick', () => {
  const e = engineFor('o=N=N=N=L');
  e.tick(); e.tick(); e.tick();
  assert.equal(e.isLit(8, 0), true); // NOT NOT NOT of 0 = 1, settled
  e.toggle(0, 0);
  e.tick();
  assert.equal(e.isLit(8, 0), true);
  e.tick();
  assert.equal(e.isLit(8, 0), true);
  e.tick();
  assert.equal(e.isLit(8, 0), false); // reached the lamp on the third tick
});

test('the output only drives the front: a trace on a gate side does not see its output', () => {
  const e = engineFor(`
...L
...=
o==N==L
`);
  e.tick();
  assert.equal(e.isLit(6, 2), true);
  // The north side of a NOT is not a port at all, so the trace above stays dark.
  assert.equal(e.isLit(3, 0), false);
});

test('rotating a gate changes which side is the output', () => {
  const e = engineFor(`
...L.
...=.
.S=N.
`);
  // Facing east: the spring feeds its back, output faces empty space.
  e.tick();
  assert.equal(e.isLit(3, 0), false);
  // Face north: output now drives the trace up to the lamp. Back = south, unwired.
  e.grid.set(3, 2, { type: 'not', dir: 3 });
  e.tick();
  assert.equal(e.isLit(3, 0), true); // NOT of an unwired input is 1
});

test('delay element holds a signal for its set number of ticks', () => {
  for (const n of [1, 2, 5]) {
    const e = engineFor('o=D=L', { D: { type: 'delay', dir: 0, delay: n } });
    e.toggle(0, 0);
    for (let t = 1; t < n; t++) {
      e.tick();
      assert.equal(e.isLit(4, 0), false, `n=${n} t=${t}`);
    }
    e.tick();
    assert.equal(e.isLit(4, 0), true, `n=${n} on`);
    e.toggle(0, 0);
    for (let t = 1; t < n; t++) e.tick();
    assert.equal(e.isLit(4, 0), true, `n=${n} still on`);
    e.tick();
    assert.equal(e.isLit(4, 0), false, `n=${n} off`);
  }
});

test('a delay passes a pulse train through intact', () => {
  const e = engineFor('o=D=L', { D: { type: 'delay', dir: 0, delay: 3 } });
  const input = [1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0];
  const out = [];
  for (const v of input) {
    set(e, 0, 0, v);
    e.tick();
    out.push(+e.isLit(4, 0));
  }
  assert.deepEqual(out.slice(2), input.slice(0, input.length - 2));
});

test('clock period and duty cycle', () => {
  for (const p of [2, 3, 8]) {
    const e = engineFor('C==L', { C: { type: 'clock', period: p } });
    const seen = [];
    for (let t = 0; t < p * 3; t++) {
      e.tick();
      seen.push(+e.isLit(3, 0));
    }
    const hi = Math.ceil(p / 2);
    const one = Array.from({ length: p }, (_, i) => (i < hi ? 1 : 0));
    assert.deepEqual(seen, [...one, ...one, ...one], `period ${p}`);
  }
});

test('changing the clock period takes effect on the next tick', () => {
  const e = engineFor('C=L', { C: { type: 'clock', period: 4 } });
  e.tick(); e.tick(); e.tick(); // phases 0 1 2
  e.grid.get(0, 0).period = 2;
  e.tick(); // phase (2+1)%2 = 1 -> low
  assert.equal(e.isLit(2, 0), false);
  e.tick();
  assert.equal(e.isLit(2, 0), true);
});

test('a bridge lets two traces cross without connecting', () => {
  const e = engineFor(`
...o...
...=...
o==+==L
...=...
...L...
`);
  assert.equal(e.isLit(6, 2), false);
  assert.equal(e.isLit(3, 4), false);
  e.toggle(0, 2);
  assert.equal(e.isLit(6, 2), true);
  assert.equal(e.isLit(3, 4), false);
  assert.equal(e.wireAt(3, 2, 'h').lit, 1);
  assert.equal(e.wireAt(3, 2, 'v').lit, 0);
  e.toggle(3, 0);
  e.toggle(0, 2);
  assert.equal(e.isLit(6, 2), false);
  assert.equal(e.isLit(3, 4), true);
});

test('bridges chain and keep their axis', () => {
  const e = engineFor(`
.o..
.=..
S++=L
.=..
.L..
`);
  assert.equal(e.isLit(4, 2), true);
  assert.equal(e.isLit(1, 4), false);
});

test('a ring of three NOTs oscillates with period 6, deterministically', () => {
  const legend = {};
  const art = `
=N=N=N=
=.....=
=======
`;
  const run = () => {
    const e = engineFor(art, legend);
    const out = [];
    for (let t = 0; t < 18; t++) {
      e.tick();
      out.push(+e.isLit(2, 0));
    }
    return out;
  };
  const a = run();
  assert.deepEqual(a, run());
  // After the start-up transient the pattern repeats every 6 ticks.
  assert.deepEqual(a.slice(6, 12), a.slice(12, 18));
  assert.equal(a.slice(6, 12).filter(Boolean).length, 3);
});

test('all gates sample before any commits: two buffers in a ring swap values', () => {
  // A (east) feeds v's west side; v (south) feeds back round to A's south side.
  const e = engineFor(`
A=v
=.=
===
`, { v: { type: 'and', dir: 1 } });
  e.compAt(0, 0).out = 1;
  e.compAt(2, 0).out = 0;
  e.settle();
  for (let t = 0; t < 4; t++) {
    const [a, v] = [e.compAt(0, 0).out, e.compAt(2, 0).out];
    e.tick();
    assert.deepEqual([e.compAt(0, 0).out, e.compAt(2, 0).out], [v, a], `tick ${t}`);
  }
});
