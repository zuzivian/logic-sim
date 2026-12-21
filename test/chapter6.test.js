import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelById } from '../src/core/campaign.js';
import { CHAPTER6, GPU_SOLUTION } from '../src/core/chapter6.js';
import { Engine, chipStats } from '../src/core/engine.js';
import { Grid } from '../src/core/grid.js';
import { logicCount } from '../src/core/daily.js';
import { encodeCell, decodeCell } from '../src/core/serialize.js';
import { contractById, NAND_BUILDS, ownedParts, dieSize, dieRect, nodeLevel } from '../src/core/career.js';

const KEY = { lanes4: 'lanes4', 'shade-and': 'and', 'shade-sier': 'sier' };

for (const level of CHAPTER6) {
  test(`level ${levelById(level.id).number} (${level.id}): starter fails, the reference passes, fits its contract`, () => {
    const l = levelById(level.id);
    assert.equal(l.check(l.build()).pass, false, 'starter must not be pre-solved');
    const solved = l.build();
    for (const [x, y, c] of GPU_SOLUTION[KEY[level.id]]) solved.set(x, y, { ...c });
    const r = l.check(solved);
    assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).slice(0, 4).join('; '));
    const gates = logicCount(solved);
    if (process.env.SHOWPAR) console.log('PAR6', level.id, gates, r.ticks, r.power);
    assert.ok(gates <= l.par.gates, `${gates} gates vs par ${l.par.gates}`);
    assert.equal(l.par.ticks, r.ticks ? Math.max(l.par.ticks, r.ticks) : undefined, `ticks ${r.ticks}`);
    const contract = contractById(level.id);
    const board = l.build();
    const allowed = new Set([...NAND_BUILDS, ...ownedParts({ owned: contract.needs }), ...[...board.cells.values()].map((c) => c.type)]);
    for (const c of solved.cells.values()) assert.ok(allowed.has(c.type), `${c.type} not unlocked by ${contract.needs}`);
    const owned = { owned: contract.needs };
    const die = dieRect(board.bounds(), dieSize(owned), nodeLevel(owned));
    for (const k of solved.cells.keys()) {
      const [x, y] = k.split(',').map(Number);
      assert.ok(x >= die.x0 && x <= die.x1 && y >= die.y0 && y <= die.y1, `(${x},${y}) off the die`);
    }
    if (contract.targets.power !== undefined) assert.ok(r.power <= contract.targets.power, `power ${r.power}`);
  });
}

test('the fractal shader draws the triangle', () => {
  const l = levelById('shade-sier');
  const g = l.build();
  for (const [x, y, c] of GPU_SOLUTION.sier) g.set(x, y, { ...c });
  const fb = l.check(g).framebuffer;
  const row = (y) => Array.from({ length: 16 }, (_, x) => (fb[y * 16 + x] ? '#' : '.')).join('');
  assert.equal(row(0), '################');
  assert.equal(row(1), '#.#.#.#.#.#.#.#.');
  assert.equal(row(3), '#...#...#...#...');
});

test('chips: a packaged design runs as one block; memory-free chips are compiled', () => {
  const inv = { id: 'test-inv', name: 'Inverter', depth: 3, stateful: false, cells: [[0, 0, { type: 'pin', side: 'back' }], [1, 0, { type: 'not', dir: 0 }], [2, 0, { type: 'pin', side: 'front' }]] };
  const g = new Grid();
  g.set(0, 0, { type: 'switch', on: false });
  g.set(1, 0, { type: 'trace' });
  g.set(2, 0, { type: 'chip', dir: 0, ip: inv });
  g.set(3, 0, { type: 'trace' });
  g.set(4, 0, { type: 'lamp' });
  const e = new Engine(g);
  e.build(0);
  for (let i = 0; i < 4; i++) e.tick(0);
  assert.equal(e.isLit(4, 0), true, 'NOT of off is on');
  g.get(0, 0).on = true;
  e.settle(0);
  for (let i = 0; i < 4; i++) e.tick(0);
  assert.equal(e.isLit(4, 0), false);
  const before = { ...chipStats };
  for (let i = 0; i < 50; i++) e.tick(0);
  assert.equal(chipStats.simulated, before.simulated, 'repeat inputs come from the compiled table');
  assert.ok(chipStats.compiled >= before.compiled + 50);
  // chips survive a share link with their whole design
  const back = decodeCell(encodeCell(g.get(2, 0)));
  assert.equal(back.ip.cells.length, 3);
  assert.equal(back.ip.name, 'Inverter');
});

test('benchmark: 64 compiled chips tick well inside a frame', () => {
  const ip = { id: 'bench-and', name: 'and', depth: 3, stateful: false, cells: [[0, 0, { type: 'pin', side: 'back' }], [1, 1, { type: 'pin', side: 'left' }], [1, 0, { type: 'and', dir: 0 }], [2, 0, { type: 'pin', side: 'front' }]] };
  const g = new Grid();
  for (let i = 0; i < 64; i++) {
    const y = i * 3;
    g.set(0, y, { type: 'clock', period: 2 + (i % 5) });
    g.set(1, y, { type: 'chip', dir: 0, ip });
    g.set(2, y, { type: 'lamp' });
  }
  const e = new Engine(g);
  e.build(0);
  for (let i = 0; i < 50; i++) e.tick(0);
  const t0 = performance.now();
  for (let i = 0; i < 500; i++) e.tick(0);
  const per = (performance.now() - t0) / 500;
  assert.ok(per < 1, `${per.toFixed(3)} ms per tick`);
});
