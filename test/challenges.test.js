import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHALLENGES, challengeById } from '../src/core/challenges.js';
import { adderN } from '../src/core/examples.js';

const T = { type: 'trace' };
const fill = (g, cells) => {
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
};
const row = (x0, x1, y) => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y, T]);

test('every starter board fails its own check (nothing is pre-solved)', () => {
  for (const ch of CHALLENGES) {
    const r = ch.check(ch.build());
    assert.equal(r.pass, false, ch.id);
    assert.ok(r.details.length > 0, ch.id);
  }
});

test('NOT without NOT: XOR with a spring solves it', () => {
  const ch = challengeById('not-without-not');
  const g = ch.build();
  // A (0,2) -> trace -> XOR east-facing at (6,2), spring on its north side.
  fill(g, [...row(1, 5, 2), [6, 2, { type: 'xor', dir: 0 }], [6, 1, { type: 'source' }], ...row(7, 11, 2)]);
  const r = ch.check(g);
  assert.equal(r.pass, true, JSON.stringify(r.details));
});

test('NOT without NOT: using a NOT gate is rejected even though it works', () => {
  const ch = challengeById('not-without-not');
  const g = ch.build();
  fill(g, [...row(1, 5, 2), [6, 2, { type: 'not', dir: 0 }], ...row(7, 11, 2)]);
  const r = ch.check(g);
  assert.equal(r.pass, false);
  assert.ok(r.details.some((d) => !d.ok && /NOT gate/.test(d.text)));
  // The truth table itself was fine.
  assert.ok(r.details.filter((d) => d.text.startsWith('A=')).every((d) => d.ok));
});

test('NOT without NOT: a plain wire (Q = A) fails the truth table', () => {
  const ch = challengeById('not-without-not');
  const g = ch.build();
  fill(g, row(1, 11, 2));
  assert.equal(ch.check(g).pass, false);
});

test('2-bit adder: the reference adder passes all 16 sums', () => {
  const ch = challengeById('adder-2');
  const r = ch.check(adderN(2).grid);
  assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).join('; '));
  assert.equal(r.details.length, 16);
});

test('2-bit adder: a broken adder (one gate removed) is caught', () => {
  const ch = challengeById('adder-2');
  const { grid } = adderN(2);
  // Remove the XOR in the low block: its sum bit dies.
  for (const [k, c] of grid.cells) {
    if (c.type === 'xor') {
      grid.cells.delete(k);
      grid.version++;
      break;
    }
  }
  assert.equal(ch.check(grid).pass, false);
});

test('2-bit adder: deleting an input toggle is reported, not crashed on', () => {
  const ch = challengeById('adder-2');
  const g = ch.build();
  const [x, y] = adderN(2).io.a[0];
  g.remove(x, y);
  const r = ch.check(g);
  assert.equal(r.pass, false);
  assert.match(r.details[0].text, /missing/);
});

test('blinker: a rising-edge detector on a period-4 clock passes', () => {
  const ch = challengeById('blinker');
  const g = ch.build();
  // Clock (0,1). Direct path into the AND's back; NOT path into its north side.
  fill(g, [
    [0, 1, { type: 'clock', period: 4 }],
    ...row(1, 2, 1),
    [0, 0, T], [0, -1, T],
    [1, -1, { type: 'not', dir: 0 }],
    [2, -1, T], [3, -1, T], [3, 0, T],
    [3, 1, { type: 'and', dir: 0 }],
    ...row(4, 9, 1),
    [9, 0, T],
  ]);
  const r = ch.check(g);
  assert.equal(r.pass, true, JSON.stringify(r.details));
});

test('blinker: a bare clock (on 2, off 2) is not the right pattern', () => {
  const ch = challengeById('blinker');
  const g = ch.build();
  fill(g, [[4, 0, { type: 'clock', period: 4 }], ...row(5, 9, 0)]);
  assert.equal(ch.check(g).pass, false);
});

test('checking never changes the player\'s board', () => {
  const ch = challengeById('adder-2');
  const { grid } = adderN(2);
  const before = JSON.stringify([...grid.cells]);
  ch.check(grid);
  assert.equal(JSON.stringify([...grid.cells]), before);
});
