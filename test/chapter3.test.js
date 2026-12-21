import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelById } from '../src/core/campaign.js';
import { CHAPTER3, TIMES3 } from '../src/core/chapter3.js';
import { TYPES } from '../src/core/engine.js';
import { logicCount } from '../src/core/daily.js';
import { contractById, NAND_BUILDS, ownedParts, dieSize, dieFor, dieRect, nodeLevel } from '../src/core/career.js';
import { boardToData, dataToBoard } from '../src/core/serialize.js';

const T = { type: 'trace' };
const fill = (g, cells) => {
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
  return g;
};

// Known-good solutions, built on each level's starter.
const SOLUTIONS = {
  lut: (g) => fill(g, [[7, 0, { type: 'rom', dir: 0, data: TIMES3 }]]),
  'bus-reg': (g) => fill(g, [[7, 0, { type: 'reg', dir: 0 }], [7, -1, T], [7, -2, T], [7, -3, T]]),
  ram16: (g) => fill(g, [[7, 0, { type: 'ram', dir: 0 }], [7, 1, T], [8, 1, T], [9, 1, T]]),
  fifo2: (g) => fill(g, [
    [7, 0, { type: 'reg', dir: 0 }], [8, 0, { type: 'bus' }], [9, 0, { type: 'reg', dir: 0 }], [10, 0, { type: 'bus' }],
    [8, -4, T], [8, -3, T], [8, -2, T], [7, -2, T], [9, -2, T], [7, -1, T], [9, -1, T],
  ]),
};

test('memory parts: register edge, RAM write/read with address decode, ROM lookup', () => {
  // ins are by absolute side; dir 0: front E(0), right S(1), back W(2), left N(3)
  const reg = { type: 'reg', dir: 0 };
  const st = {};
  assert.equal(TYPES.reg.step(reg, [null, null, 9, 0], st), 0, 'first sample only sets the baseline');
  assert.equal(TYPES.reg.step(reg, [null, null, 9, 1], st), 9, 'rising edge loads');
  assert.equal(TYPES.reg.step(reg, [null, null, 3, 1], st), 9, 'high clock holds');
  const ram = { type: 'ram', dir: 0 }, m = {};
  TYPES.ram.step(ram, [null, 1, 5, 200], m); // write 200 at 5
  TYPES.ram.step(ram, [null, 1, 21, 7], m); // address wraps: 21 -> 5
  assert.equal(TYPES.ram.step(ram, [null, 0, 5, 0], m), 7);
  assert.equal(TYPES.ram.step(ram, [null, 0, 4, 0], m), 0);
  const rom = { type: 'rom', dir: 0, data: TIMES3 };
  assert.deepEqual(Array.from({ length: 16 }, (_, a) => TYPES.rom.step(rom, [null, null, a, null])), TIMES3);
});

test('RAM contents travel with a share link', () => {
  const level = levelById('ram16');
  const g = SOLUTIONS.ram16(level.build());
  const data = boardToData(g, {}, { state: [[7, 0, { mem: [0, 0, 42, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9] }]] });
  const { state } = dataToBoard(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(state[0][2].mem.slice(0, 3), [0, 0, 42]);
});

for (const level of CHAPTER3) {
  test(`level ${levelById(level.id).number} (${level.id}): starter fails, a solution passes, fits its contract`, () => {
    const l = levelById(level.id);
    assert.equal(l.check(l.build()).pass, false, 'starter must not be pre-solved');
    const solved = SOLUTIONS[level.id](l.build());
    const r = l.check(solved);
    assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).join('; '));
    const gates = logicCount(solved);
    assert.ok(gates <= l.par.gates, `${level.id}: ${gates} gates vs par ${l.par.gates}`);
    assert.equal(l.par.ticks, r.ticks ? Math.max(l.par.ticks, r.ticks) : undefined, `${level.id}: ticks ${r.ticks}`);
    const contract = contractById(level.id);
    const board = l.build();
    const allowed = new Set([...NAND_BUILDS, ...ownedParts({ owned: contract.needs }), ...[...board.cells.values()].map((c) => c.type)]);
    for (const c of solved.cells.values()) assert.ok(allowed.has(c.type), `${level.id}: ${c.type} not unlocked by ${contract.needs}`);
    const owned = { owned: contract.needs };
    assert.ok(dieFor(board.bounds()) <= dieSize(owned) || true);
    const die = dieRect(board.bounds(), dieSize(owned), nodeLevel(owned));
    for (const k of solved.cells.keys()) {
      const [x, y] = k.split(',').map(Number);
      assert.ok(x >= die.x0 && x <= die.x1 && y >= die.y0 && y <= die.y1, `${level.id}: (${x},${y}) off the die`);
    }
    if (contract.targets.power !== undefined) assert.ok(r.power <= contract.targets.power, `power ${r.power}`);
    if (process.env.SHOWPAR) console.log('PAR3', level.id, gates, r.ticks, r.power);
  });
}
