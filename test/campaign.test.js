import { test } from 'node:test';
import { logicCount } from '../src/core/daily.js';
import { contractById, NAND_BUILDS, ownedParts, dieSize, dieFor, dieRect } from '../src/core/career.js';
import assert from 'node:assert/strict';
import { LEVELS, levelById, starsFor } from '../src/core/campaign.js';
import { parseLayout } from '../src/core/layout.js';
import { adderN, halfAdder, fullAdder, register4, busDisplay, counterDisplay } from '../src/core/examples.js';

const T = { type: 'trace' };
const fill = (g, cells) => {
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
  return g;
};
const row = (x0, x1, y, c = T) => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y, c]);
const col = (x, y0, y1, c = T) => Array.from({ length: y1 - y0 + 1 }, (_, i) => [x, y0 + i, c]);
const overlay = (g, art, legend, ox = 0, oy = 0) => parseLayout(art, { grid: g, legend, ox, oy });
const gate = (type, dir = 0) => ({ type, dir });

// A known-good solution for every level, built on that level's starter.
const SOLUTIONS = {
  wire: (g) => fill(g, row(1, 11, 0)),
  not: (g) => fill(g, [...row(1, 5, 0), [6, 0, gate('not')], ...row(7, 11, 0)]),
  and: (g) => fill(g, [...row(1, 5, 0), [6, 0, gate('and')], ...row(7, 11, 0), ...row(1, 6, 4), ...col(6, 1, 3)]),
  or: (g) => fill(g, [...row(1, 5, 0), [6, 0, gate('or')], ...row(7, 11, 0), ...row(1, 6, 4), ...col(6, 1, 3)]),
  'xor-build': (g) =>
    fill(g, [
      ...row(1, 10, 0), ...col(3, 1, 3), ...col(10, 1, 3), // A
      ...row(1, 10, 8), ...col(3, 5, 7), ...col(10, 5, 7), // B
      [7, 8, { type: 'bridge' }],
      [3, 4, gate('or')], ...row(4, 6, 4), // A or B, east into AND2's west side
      [10, 4, gate('and', 2)], [9, 4, gate('not', 2)], [8, 4, T], // not (A and B), into AND2's east side
      [7, 4, gate('and', 1)], ...col(7, 5, 7), [7, 9, T], // AND2 faces south, down to Q
    ]),
  'not-without-not': (g) => fill(g, [...row(1, 5, 2), [6, 2, gate('xor')], [6, 1, { type: 'source' }], ...row(7, 11, 2)]),
  'half-adder': () => halfAdder().grid,
  'full-adder': () => fullAdder().grid,
  'adder-2': () => adderN(2).grid,
  blinker: (g) =>
    fill(g, [
      [0, 1, { type: 'clock', period: 4 }], ...row(1, 2, 1), [0, 0, T], [0, -1, T],
      [1, -1, gate('not')], [2, -1, T], [3, -1, T], [3, 0, T],
      [3, 1, gate('and')], ...row(4, 9, 1), [9, 0, T],
    ]),
  // Two NORs (OR then NOT) feeding each other.
  'latch-build': (g) =>
    fill(g, [
      ...row(1, 2, 0), [3, 0, gate('or')], [4, 0, T], [5, 0, gate('not')], ...row(6, 10, 0), // R -> Q
      ...row(1, 2, 4), [3, 4, gate('or')], [4, 4, T], [5, 4, gate('not')], [6, 4, T], // S -> Q̄
      [6, 3, T], ...row(3, 6, 2), [3, 1, T], // Q̄ up into the R-side OR
      ...col(8, 1, 6), ...row(3, 7, 6), [3, 5, T], // Q down into the S-side OR
    ]),
  edge: (g) => fill(g, [...row(1, 5, 0), [6, 0, gate('dff')], ...row(7, 11, 0), ...row(1, 6, -4), ...col(6, -3, -1)]),
  register: () => register4().grid,
  'show-number': () => busDisplay().grid,
  'counter-display': () => counterDisplay().grid,
};

const CH1 = LEVELS.filter((l) => l.chapter === 1);

test('chapter 1 has 15 levels, numbered in order, each with a brief and a hint', () => {
  assert.equal(CH1.length, 15);
  assert.equal(LEVELS.length, 25);
  LEVELS.forEach((l, i) => {
    assert.equal(l.number, i + 1);
    assert.ok(l.brief && l.hint && l.name, l.id);
  });
  assert.equal(LEVELS[0].id, 'wire');
  assert.equal(CH1.at(-1).id, 'counter-display');
  assert.equal(new Set(LEVELS.map((l) => l.id)).size, 25);
});

for (const level of CH1) {
  test(`level ${level.number} (${level.id}): starter fails, a solution passes`, () => {
    const starter = level.check(level.build());
    assert.equal(starter.pass, false, 'starter must not be pre-solved');
    const solved = SOLUTIONS[level.id](level.build());
    const r = level.check(solved);
    assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).join('; '));
    const gates = logicCount(solved);
    // As a career contract: the reference uses only parts the contract's shop
    // needs unlock (plus what the customer's starter gives you), inside the die.
    const contract = contractById(level.id);
    const board = level.build();
    const allowed = new Set([...NAND_BUILDS, ...ownedParts({ owned: contract.needs }), ...[...board.cells.values()].map((c) => c.type)]);
    for (const c of solved.cells.values()) assert.ok(allowed.has(c.type), `${level.id}: ${c.type} is not unlocked by ${contract.needs}`);
    const size = dieSize({ owned: contract.needs });
    assert.ok(dieFor(board.bounds()) <= size, `${level.id}: starter needs a bigger die`);
    const die = dieRect(board.bounds(), size);
    for (const k of solved.cells.keys()) {
      const [x, y] = k.split(',').map(Number);
      assert.ok(x >= die.x0 && x <= die.x1 && y >= die.y0 && y <= die.y1, `${level.id}: (${x},${y}) is off the die`);
    }
    if (contract.targets.power !== undefined) assert.ok(r.power <= contract.targets.power, `${level.id}: power ${r.power} vs ${contract.targets.power}`);
    // Par is what the reference solution scores; it must stay reachable.
    assert.ok(level.par && gates <= level.par.gates, `${level.id}: ${gates} gates ${r.power} power vs par ${level.par && level.par.gates}`);
    assert.equal(level.par.ticks, r.ticks ? Math.max(level.par.ticks, r.ticks) : undefined, `${level.id}: ticks ${r.ticks} vs par ${level.par.ticks}`);
  });
}

test('forbidden parts are rejected even when the logic is right', () => {
  // Level 5 with an XOR gate.
  const xor = levelById('xor-build');
  const g = fill(xor.build(), [...row(1, 6, 0), [7, 0, gate('xor', 1)], ...col(7, 1, 9), ...row(1, 6, 8)]);
  g.set(7, 8, { type: 'bridge' });
  const r = xor.check(g);
  assert.equal(r.pass, false);
  assert.ok(r.details.some((d) => /XOR gate/.test(d.text)));
  // Level 11 with the latch part.
  const lat = levelById('latch-build');
  const g2 = overlay(lat.build(), `
=====L
.....=
.....=
.....=
.....=
`, {}, 6, 0);
  g2.set(5, 0, { type: 'latch', dir: 0 });
  assert.equal(lat.check(g2).pass, false);
});

test('near misses fail: wrong gate, no memory, counter that does not wrap', () => {
  // OR on the AND level.
  const and = levelById('and');
  assert.equal(and.check(SOLUTIONS.or(and.build())).pass, false);
  // A plain wire from S to Q has no memory.
  const lat = levelById('latch-build');
  assert.equal(lat.check(fill(lat.build(), [...row(1, 2, 4), ...col(3, 0, 4), ...row(4, 10, 0)])).pass, false);
  // A display driven straight from a clock only flickers 0/1.
  const cnt = levelById('counter-display');
  const c = counterDisplay();
  const g = cnt.build();
  const [dx, dy] = c.io.display;
  fill(g, [[dx - 3, dy, { type: 'clock', period: 4 }], [dx - 2, dy, { type: 'join', dir: 0, bit: 0 }], [dx - 1, dy, { type: 'bus' }]]);
  assert.equal(cnt.check(g).pass, false);
});

test('the counter check sees a real count on the reference board', () => {
  const r = levelById('counter-display').check(counterDisplay().grid);
  assert.match(r.details[0].text, /0 1 2 3 4 5 6 7 8 9 A B C D E F 0|1 2 3 4 5 6 7 8 9 A B C D E F 0 1/);
});

test('levels report a tick score: how long the outputs take to settle', () => {
  const ticks = (id) => levelById(id).check(SOLUTIONS[id](levelById(id).build())).ticks;
  assert.equal(ticks('wire'), 1, 'a bare wire is instant');
  assert.equal(ticks('not'), 1, 'one gate, one tick');
  assert.equal(ticks('half-adder'), 1);
  assert.equal(ticks('xor-build'), 3, 'NOT(AND) feeding AND: three gates deep');
  assert.ok(ticks('adder-2') >= 2, 'the carry ripples');
  assert.equal(levelById('blinker').check(SOLUTIONS.blinker(levelById('blinker').build())).ticks, undefined, 'pattern levels have no tick score');
});

test('every campaign level has a "what you learned" line', () => {
  for (const l of CH1) assert.ok(typeof l.learned === 'string' && l.learned.length > 20, l.id);
});

test('stars: solve, par gates, par ticks', () => {
  const full = levelById('full-adder'); // par 4 gates, 1 tick
  assert.equal(starsFor(full, undefined), 0);
  assert.equal(starsFor(full, { parts: 6, ticks: 1 }), 1);
  assert.equal(starsFor(full, { parts: 4, ticks: 2 }), 2);
  assert.equal(starsFor(full, { parts: 3, ticks: 1 }), 3);
  const blink = levelById('blinker'); // no tick score: par gates gives all three
  assert.equal(starsFor(blink, { parts: 3 }), 3);
  assert.equal(starsFor(blink, { parts: 4 }), 1);
  for (const l of LEVELS) assert.ok(Number.isInteger(l.par.gates), l.id);
});
