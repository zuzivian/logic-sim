import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelById } from '../src/core/campaign.js';
import { CHAPTER4 } from '../src/core/chapter4.js';
import { assemble, disassemble, run, CONTROL, aluOp } from '../src/core/isa.js';
import { TYPES } from '../src/core/engine.js';
import { logicCount } from '../src/core/daily.js';
import { contractById, NAND_BUILDS, ownedParts, dieSize, dieRect, nodeLevel } from '../src/core/career.js';

const BUS = { type: 'bus' }, T = { type: 'trace' };
const fill = (g, cells) => {
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
  return g;
};
const line = (pts, c = BUS) => {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    let [x, y] = pts[i];
    const [x1, y1] = pts[i + 1];
    while (x !== x1 || y !== y1) {
      out.push([x, y, c]);
      x += Math.sign(x1 - x);
      y += Math.sign(y1 - y);
    }
  }
  out.push([...pts.at(-1), c]);
  return out;
};

test('LM-8 assembler: labels, numbers, HALT, errors', () => {
  const p = assemble(`
    ; count down from 3, showing each value
          LDI 3
    loop: OUT
          JZ done
          SUB one      ; RAM[1] holds 1
          JMP loop
    done: HALT
    one = 1`.replace('one = 1', '').replace('SUB one', 'SUB 1'));
  assert.deepEqual(p.slice(0, 6), [0x13, 0xa0, 0x95, 0x51, 0x81, 0x85]);
  assert.deepEqual(disassemble(p).slice(0, 6), ['LDI 3', 'OUT', 'JZ 5', 'SUB 1', 'JMP 1', 'HALT']);
  assert.deepEqual(run(p, { ram: [0, 1] }).outs, [3, 2, 1, 0]);
  assert.throws(() => assemble('FLY 3'), /unknown instruction/);
  assert.throws(() => assemble('LDI 99'), /0-15/);
  assert.throws(() => assemble('OUT\n'.repeat(17)), /16/);
  assert.equal(assemble('DB 0x2a')[0], 42);
});

test('LM-8 interpreter: memory, ALU ops and the decoder table agree', () => {
  const p = assemble('LDI 7\nSTA 4\nLDI 2\nADD 4\nOUT\nAND 4\nOUT\nADDI 9\nOUT\nHALT');
  assert.deepEqual(run(p).outs, [9, 1, 10]);
  assert.equal(aluOp(2, 3, 5), 254);
  assert.equal(CONTROL.length, 16);
});

test('CPU blocks: ALU ops, mux select, register enable', () => {
  // dir 0: front E(0), right S(1), back W(2), left N(3)
  const alu = { type: 'alu', dir: 0 };
  assert.deepEqual([0, 1, 2, 3].map((op) => TYPES.alu.step(alu, [null, op, 12, 10])), [10, 22, 2, 8]);
  const mux = { type: 'mux', dir: 0 };
  assert.equal(TYPES.mux.step(mux, [null, 0, 5, 9]), 5);
  assert.equal(TYPES.mux.step(mux, [null, 1, 5, 9]), 9);
  const reg = { type: 'reg', dir: 0 }, st = {};
  TYPES.reg.step(reg, [null, 0, 7, 0], st);
  assert.equal(TYPES.reg.step(reg, [null, 0, 7, 1], st), 0, 'enable off: the edge does not load');
  TYPES.reg.step(reg, [null, 1, 7, 0], st);
  assert.equal(TYPES.reg.step(reg, [null, 1, 7, 1], st), 7);
  assert.equal(TYPES.const.output({ type: 'const', value: 300 }), 255);
});

const SOLUTIONS = {
  pc4: (g) => fill(g, [
    [4, 0, { type: 'reg', dir: 0 }], [4, -1, T], [4, -2, T],
    ...line([[5, 0], [6, 0]]), ...line([[6, 1], [6, 2]]),
    [6, 3, { type: 'alu', dir: 1 }], [7, 3, { type: 'const', value: 1 }], [5, 3, { type: 'const', value: 1 }],
    ...line([[6, 4], [6, 5], [2, 5], [2, 0], [3, 0]]),
  ]),
  decoder: (g) => fill(g, [[7, 0, { type: 'rom', dir: 0, data: CONTROL }]]),
  datapath: (g) => fill(g, [
    [7, 0, { type: 'alu', dir: 0 }], ...line([[8, 0], [11, 0]]),
    [12, 0, { type: 'reg', dir: 0 }], [12, -1, T], [12, -2, T], [12, -3, T],
    ...line([[13, 1], [13, 6], [0, 6], [0, 0], [6, 0]]),
  ]),
};

for (const level of CHAPTER4) {
  test(`level ${levelById(level.id).number} (${level.id}): starter fails, a solution passes, fits its contract`, () => {
    const l = levelById(level.id);
    assert.equal(l.check(l.build()).pass, false, 'starter must not be pre-solved');
    const solved = SOLUTIONS[level.id](l.build());
    const r = l.check(solved);
    assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).slice(0, 4).join('; '));
    const gates = logicCount(solved);
    if (process.env.SHOWPAR) console.log('PAR4', level.id, gates, r.ticks, r.power);
    assert.ok(gates <= l.par.gates, `${level.id}: ${gates} gates vs par ${l.par.gates}`);
    assert.equal(l.par.ticks, r.ticks ? Math.max(l.par.ticks, r.ticks) : undefined, `${level.id}: ticks ${r.ticks}`);
    const contract = contractById(level.id);
    const board = l.build();
    const allowed = new Set([...NAND_BUILDS, ...ownedParts({ owned: contract.needs }), ...[...board.cells.values()].map((c) => c.type)]);
    for (const c of solved.cells.values()) assert.ok(allowed.has(c.type), `${level.id}: ${c.type} not unlocked by ${contract.needs}`);
    const owned = { owned: contract.needs };
    const die = dieRect(board.bounds(), dieSize(owned), nodeLevel(owned));
    for (const k of solved.cells.keys()) {
      const [x, y] = k.split(',').map(Number);
      assert.ok(x >= die.x0 && x <= die.x1 && y >= die.y0 && y <= die.y1, `${level.id}: (${x},${y}) off the die`);
    }
    if (contract.targets.power !== undefined) assert.ok(r.power <= contract.targets.power, `power ${r.power}`);
  });
}
