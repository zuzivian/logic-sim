import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { boardToData, dataToBoard, packBoard, unpackBoard, encodeCell, decodeCell } from '../src/core/serialize.js';
import { adder4, gallery } from '../src/core/examples.js';

const snapshot = (grid) =>
  [...grid.cells].map(([k, c]) => `${k}:${JSON.stringify(c, Object.keys(c).sort())}`).sort();

test('every cell kind round-trips through its code', () => {
  const cells = [
    { type: 'trace' }, { type: 'bridge' }, { type: 'source' }, { type: 'lamp' },
    { type: 'switch', on: false }, { type: 'switch', on: true },
    { type: 'not', dir: 3 }, { type: 'and', dir: 1 }, { type: 'or', dir: 2 }, { type: 'xor', dir: 0 },
    { type: 'delay', dir: 2, delay: 7 }, { type: 'clock', period: 13 },
    { type: 'label', text: 'Hello: a=b, 1+1' }, { type: 'label', text: '8', align: 'center' },
  ];
  for (const c of cells) assert.deepEqual(decodeCell(encodeCell(c)), c);
});

test('bad codes decode to nothing rather than throwing', () => {
  for (const code of ['', 'zz', 'L-no-colon', null, 42]) assert.equal(decodeCell(code), null);
  assert.deepEqual(decodeCell('c9999'), { type: 'clock', period: 64 });
  assert.deepEqual(decodeCell('d7.0'), { type: 'delay', dir: 3, delay: 1 });
});

test('a board survives data -> board round trip, meta included', () => {
  const { grid, meta } = adder4();
  const data = boardToData(grid, meta);
  const back = dataToBoard(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(snapshot(back.grid), snapshot(grid));
  assert.deepEqual(back.meta.readouts, meta.readouts);
});

test('share strings round-trip and stay compact', async () => {
  const { grid, meta } = adder4();
  const packed = await packBoard(boardToData(grid, meta));
  assert.equal(packed[0], '1'); // compressed
  assert.match(packed, /^[A-Za-z0-9_-]+$/); // URL-safe
  assert.ok(packed.length < 4000, `share string is ${packed.length} chars`);
  const back = dataToBoard(await unpackBoard(packed));
  assert.deepEqual(snapshot(back.grid), snapshot(grid));
});

test('a loaded board simulates the same as the original', async () => {
  const { grid } = gallery();
  grid.get(1, 0).on = true;
  grid.get(1, 4).on = true;
  const back = dataToBoard(await unpackBoard(await packBoard(boardToData(grid))));
  const a = new Engine(grid), b = new Engine(back.grid);
  a.build(0); b.build(0);
  for (let i = 0; i < 6; i++) { a.tick(); b.tick(); }
  assert.equal(b.isLit(6, 2), true); // AND with both inputs on
  for (const k of grid.cells.keys()) {
    const [x, y] = k.split(',').map(Number);
    assert.equal(b.isLit(x, y), a.isLit(x, y), k);
  }
});

test('garbage share strings are rejected cleanly', async () => {
  await assert.rejects(unpackBoard('9abc'));
  await assert.rejects(unpackBoard(''));
  await assert.rejects(unpackBoard('1!!!!'));
  assert.throws(() => dataToBoard({ v: 2, cells: [] }));
  // Unknown cells are skipped, the rest loads.
  const { grid } = dataToBoard({ v: 1, cells: [[0, 0, 't'], [1, 0, '??'], [2, 0, 'l'], ['x', 1, 't']] });
  assert.equal(grid.cells.size, 2);
});
