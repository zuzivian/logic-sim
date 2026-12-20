import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { isAndCircuit, countParts } from '../src/core/intro.js';

test('intro: detects a wired AND gate, and only that', () => {
  const empty = new Grid();
  assert.equal(isAndCircuit(empty), false);
  // Two toggles, one AND facing right, lamp on its front.
  const g = new Grid();
  g.set(0, 0, { type: 'switch' });
  g.set(1, 0, { type: 'trace' });
  g.set(2, 0, { type: 'and', dir: 0 });
  g.set(3, 0, { type: 'lamp' });
  g.set(2, 2, { type: 'switch' });
  g.set(2, 1, { type: 'trace' });
  assert.equal(countParts(g).switch, 2);
  assert.equal(isAndCircuit(g), true);
  // Unwired B: lamp follows A alone, so not AND.
  g.remove(2, 1);
  assert.equal(isAndCircuit(g), false);
  // OR gate in its place: not AND.
  g.set(2, 1, { type: 'trace' });
  g.set(2, 0, { type: 'or', dir: 0 });
  assert.equal(isAndCircuit(g), false);
});

test('intro: a bare wire from a toggle to a lamp is not AND', () => {
  const g = new Grid();
  g.set(0, 0, { type: 'switch' });
  g.set(1, 0, { type: 'trace' });
  g.set(2, 0, { type: 'lamp' });
  g.set(0, 3, { type: 'switch' });
  assert.equal(isAndCircuit(g), false);
});
