import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelById } from '../src/core/campaign.js';
import { decodeCell } from '../src/core/serialize.js';
import { logicCount } from '../src/core/daily.js';
import { assemble, outputTrace, run } from '../src/core/isa.js';
import { HIDDEN_PROGRAMS, CUSTOMER_PROGRAM } from '../src/core/chapter5.js';
import { contractById, NAND_BUILDS, ownedParts, dieSize, dieRect, nodeLevel } from '../src/core/career.js';

// The reference CPU: blocks placed by hand, wires routed by a maze router
// (one-off tool), saved as cells. 0 3 3 3 3 2 … on the boot test.
const CPU = JSON.parse(readFileSync(new URL('./fixtures/lm8-cpu.json', import.meta.url)));
const build = (g) => {
  for (const [x, y, code] of CPU) g.set(x, y, decodeCell(code));
  return g;
};

test('output trace agrees with the interpreter', () => {
  for (const src of [CUSTOMER_PROGRAM, ...HIDDEN_PROGRAMS]) {
    const p = assemble(src);
    const outs = run(p, { steps: 40 }).outs.map((v) => v & 15);
    const trace = outputTrace(p, 40);
    const seen = trace.filter((v, i) => v !== (trace[i - 1] ?? 0));
    assert.deepEqual(seen, outs.filter((v, i) => v !== (outs[i - 1] ?? 0) && !(i === 0 && v === 0)).slice(0, seen.length));
  }
});

test('level 33 (cpu8): starter fails, the reference CPU runs all three programs, fits its contract', () => {
  const l = levelById('cpu8');
  assert.equal(l.check(l.build()).pass, false);
  const solved = build(l.build());
  const r = l.check(solved);
  assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).slice(0, 4).join('; '));
  const gates = logicCount(solved);
  if (process.env.SHOWPAR) console.log('PAR5', gates, r.ticks, r.power);
  assert.ok(gates <= l.par.gates, `${gates} gates vs par ${l.par.gates}`);
  const contract = contractById('cpu8');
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

test('a CPU that ignores JZ fails a hidden program', () => {
  const l = levelById('cpu8');
  const g = build(l.build());
  // cut the JZ input of the jump AND gate: replace the and1 block with an empty cell
  g.remove(6, 8);
  assert.equal(l.check(g).pass, false);
});

test('crossings: bus bridge keeps two buses apart, a crossover keeps a trace and a bus apart', async () => {
  const { Grid } = await import('../src/core/grid.js');
  const { Engine } = await import('../src/core/engine.js');
  const g = new Grid();
  // bus A east-west through (2,0); bus B north-south through (2,0)
  for (const x of [1, 3]) g.set(x, 0, { type: 'bus' });
  g.set(0, 0, { type: 'const', value: 5 });
  g.set(4, 0, { type: 'display' });
  for (const y of [-1, 1]) g.set(2, y, { type: 'bus' });
  g.set(2, -2, { type: 'const', value: 9 });
  g.set(2, 2, { type: 'display' });
  g.set(2, 0, { type: 'busbridge' });
  let e = new Engine(g);
  e.build(0);
  for (let i = 0; i < 3; i++) e.tick(0);
  assert.equal(e.compAt(4, 0).value, 5);
  assert.equal(e.compAt(2, 2).value, 9);
  // crossover: trace east-west (dir 0), bus north-south
  g.set(2, 0, { type: 'xover', dir: 0 });
  g.set(0, 0, { type: 'source' });
  g.set(1, 0, { type: 'trace' });
  g.set(3, 0, { type: 'trace' });
  g.set(4, 0, { type: 'lamp' });
  e = new Engine(g);
  e.build(0);
  for (let i = 0; i < 3; i++) e.tick(0);
  assert.equal(e.isLit(4, 0), true);
  assert.equal(e.compAt(2, 2).value, 9);
});

test('nibble splitter: low nibble out the front, high nibble out the left', async () => {
  const { TYPES } = await import('../src/core/engine.js');
  const c = { type: 'nib', dir: 0 }, st = {};
  TYPES.nib.step(c, [null, null, 0xa7, null], st);
  assert.equal(TYPES.nib.drive(c, st, 0), 7);
  assert.equal(TYPES.nib.drive(c, st, 3), 10);
});
