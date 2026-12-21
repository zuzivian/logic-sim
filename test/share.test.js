import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine, TYPES } from '../src/core/engine.js';
import { boardToData, dataToBoard, packBoard, unpackBoard, encodeCell, decodeCell } from '../src/core/serialize.js';
import { counterDisplay, register4, EXAMPLES } from '../src/core/examples.js';
import { LEVELS } from '../src/core/campaign.js';

// A representative cell for each part, with a non-default setting where it has one.
const SAMPLE = {
  trace: {}, bridge: {}, bus: {}, source: {}, lamp: {}, display: {},
  switch: { on: true },
  label: { text: 'hello' },
  not: { dir: 1 }, and: { dir: 2 }, or: { dir: 3 }, xor: { dir: 0 }, nand: { dir: 1 }, reg: { dir: 0 }, busbridge: {}, xover: { dir: 1 }, alu: { dir: 1 }, nib: { dir: 3 }, pin: { side: 'left', bus: true }, screen: { dir: 1 },
  chip: { dir: 0, ip: { id: 'inv', name: 'Inverter', depth: 4, stateful: false, cells: [[0, 0, { type: 'pin', side: 'back', bus: false }], [1, 0, { type: 'not', dir: 0 }], [2, 0, { type: 'pin', side: 'front', bus: false }]] } }, mux: { dir: 2 }, const: { value: 77 }, ram: { dir: 1 }, rom: { dir: 2, data: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 255] },
  latch: { dir: 1 }, dff: { dir: 2 },
  delay: { dir: 3, delay: 5 },
  clock: { period: 6 },
  join: { dir: 1, bit: 6 }, split: { dir: 0, bit: 3 },
};

test('every part type survives a share link', () => {
  for (const type of Object.keys(TYPES)) {
    assert.ok(SAMPLE[type], `add a sample for new part type "${type}"`);
    const cell = { type, ...SAMPLE[type] };
    assert.deepEqual(decodeCell(encodeCell(cell)), cell, type);
  }
});

const shareRoundTrip = async (data) => dataToBoard(await unpackBoard(await packBoard(JSON.parse(JSON.stringify(data)))));

test('every example and level starter survives a share link cell for cell', async () => {
  const boards = [...EXAMPLES.map((e) => e.build().grid), ...LEVELS.map((l) => l.build())];
  for (const grid of boards) {
    const back = await shareRoundTrip(boardToData(grid));
    const a = [...grid.cells].map(([k, c]) => k + encodeCell(c)).sort();
    const b = [...back.grid.cells].map(([k, c]) => k + encodeCell(c)).sort();
    assert.deepEqual(b, a);
  }
});

test('a shared running counter resumes from the same count, in lockstep', async () => {
  const c = counterDisplay(8);
  const a = new Engine(c.grid);
  a.build(0);
  for (let t = 0; t < 8 * 5 + 3; t++) a.tick(); // mid-way through a period
  const data = boardToData(c.grid, {}, { state: a.snapshotState(), sim: { tps: 9 } });
  const back = await shareRoundTrip(data);
  assert.equal(back.sim.tps, 9);
  const b = new Engine(back.grid);
  b.build(0);
  b.restoreState(back.state);
  const at = c.io.display;
  assert.equal(b.compAt(...at).value, a.compAt(...at).value);
  for (let t = 0; t < 8 * 20; t++) {
    a.tick();
    b.tick();
    assert.equal(b.compAt(...at).value, a.compAt(...at).value, `tick ${t}`);
  }
});

test('a stored register value survives a share link', async () => {
  const r = register4();
  const e = new Engine(r.grid);
  e.build(0);
  const toggle = ([x, y]) => e.toggle(x, y);
  toggle(r.io.d[0]); toggle(r.io.d[2]); // D = 1010
  e.tick(); toggle(r.io.load); e.tick(); e.tick(); toggle(r.io.load); e.tick();
  toggle(r.io.d[0]); toggle(r.io.d[2]); // D back to 0000, stored stays 1010
  e.tick(); e.tick();
  const back = await shareRoundTrip(boardToData(r.grid, {}, { state: e.snapshotState() }));
  const f = new Engine(back.grid);
  f.build(0);
  f.restoreState(back.state);
  f.tick();
  assert.equal(r.io.q.map(([x, y]) => (f.isLit(x, y) ? 1 : 0)).join(''), '1010');
});

test('bad state and settings in a link are ignored, not trusted', () => {
  const { grid, state, sim } = dataToBoard({
    v: 1,
    cells: [[0, 0, 'f0']],
    state: [[0, 0, { q: 'x', phase: -3, buf: 'nope', out: 1e9 }], 'junk', [9, 9, { q: 1 }]],
    sim: { tps: 9999 },
  });
  assert.equal(sim.tps, 20);
  const e = new Engine(grid);
  e.build(0);
  e.restoreState(state);
  const st = e.compAt(0, 0);
  assert.notEqual(st.q, 'x');
  assert.ok(!(st.phase < 0));
  assert.ok(!Array.isArray(st.buf));
  assert.notEqual(st.out, 1e9);
});
