import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../src/core/history.js';
import { Grid } from '../src/core/grid.js';
import { boardToData } from '../src/core/serialize.js';

const snap = (cells) => {
  const g = new Grid();
  for (const [x, y, c] of cells) g.set(x, y, c);
  return boardToData(g);
};
const A = snap([[0, 0, { type: 'trace' }]]);
const B = snap([[0, 0, { type: 'trace' }], [1, 0, { type: 'lamp' }]]);
const C = snap([[0, 0, { type: 'trace' }], [1, 0, { type: 'lamp' }], [2, 0, { type: 'source' }]]);

test('undo and redo walk back and forth through steps', () => {
  const h = new History();
  h.reset(A);
  h.commit(B);
  h.commit(C);
  assert.equal(h.undo(), B);
  assert.equal(h.undo(), A);
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), B);
  assert.equal(h.redo(), C);
  assert.equal(h.redo(), null);
});

test('a new edit after undo drops the redo branch', () => {
  const h = new History();
  h.reset(A);
  h.commit(B);
  h.undo();
  h.commit(C);
  assert.equal(h.canRedo, false);
  assert.equal(h.undo(), A);
});

test('identical boards and toggle-only changes do not create steps', () => {
  const h = new History();
  const off = snap([[0, 0, { type: 'switch', on: false }]]);
  const on = snap([[0, 0, { type: 'switch', on: true }]]);
  h.reset(off);
  assert.equal(h.commit(snap([[0, 0, { type: 'switch', on: false }]])), false);
  assert.equal(h.commit(on), false);
  assert.equal(h.canUndo, false);
  assert.equal(h.current, on); // but the latest toggle state is kept
});

test('history is capped', () => {
  const h = new History(5);
  h.reset(snap([]));
  for (let i = 0; i < 20; i++) h.commit(snap([[i, 0, { type: 'trace' }]]));
  let n = 0;
  while (h.undo()) n++;
  assert.equal(n, 5);
});
