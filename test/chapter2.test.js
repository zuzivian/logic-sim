import { test } from 'node:test';
import { logicCount } from '../src/core/daily.js';
import { contractById, NAND_BUILDS, ownedParts, dieSize, dieFor, dieRect } from '../src/core/career.js';
import assert from 'node:assert/strict';
import { LEVELS, levelById, CHAPTERS } from '../src/core/campaign.js';
import { IO2 } from '../src/core/chapter2.js';
import { register4, counterDisplay } from '../src/core/examples.js';

const T = { type: 'trace' };
const BR = { type: 'bridge' };
const fill = (g, cells) => {
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
  return g;
};
const row = (x0, x1, y, c = T) => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y, c]);
const col = (x, y0, y1, c = T) => Array.from({ length: y1 - y0 + 1 }, (_, i) => [x, y0 + i, c]);
const part = (type, dir = 0, extra = {}) => ({ type, dir, ...extra });

// Known-good solutions, built on each level's starter.
const SOLUTIONS = {
  // Three one-input ANDs in a row: three ticks of delay.
  echo: (g) => fill(g, [...row(1, 2, 0), [3, 0, part('and')], ...row(4, 5, 0), [6, 0, part('and')], ...row(7, 8, 0), [9, 0, part('and')], ...row(10, 11, 0)]),
  // A AND NOT(A): the NOT answers a tick late.
  pulse: (g) => fill(g, [...row(1, 5, 0), ...col(2, 1, 2), [3, 2, part('not')], ...row(4, 6, 2), [6, 1, T], [6, 0, part('and')], ...row(7, 11, 0)]),
  // D flip-flop clocked by T, with Q̄ (south) fed back into D (west).
  'toggle-ff': (g) => fill(g, [...row(1, 6, -4), ...col(6, -3, -1), [6, 0, part('dff')], [6, 1, T], [5, 1, T], [5, 0, T], ...row(7, 11, 0)]),
  // Two toggle stages (flip-flops facing south), the second clocked by the first's Q̄.
  presses: (g) =>
    fill(g, [
      [11, 0, T], [10, 0, part('dff', 1)], [9, 0, T], [9, -1, T], [10, -1, T], [10, 1, T],
      [8, 0, T], [7, 0, part('dff', 1)], [6, 0, T], [6, -1, T], [7, -1, T], [7, 1, T],
    ]),
  // Four flip-flops in a row on one clock line.
  shift: (g) =>
    fill(g, [
      [3, 0, T], ...row(3, 16, -2),
      ...[4, 8, 12, 16].flatMap((x) => [[x, 0, part('dff')], [x, -1, T]]),
      ...[4, 8, 12].flatMap((x) => [...row(x + 1, x + 3, 0), [x + 2, 1, T]]),
      [17, 0, T], [18, 0, T], [18, 1, T],
    ]),
  // Two flip-flops sharing D; clocks are Write AND NOT W, and Write AND W.
  slots: (g) =>
    fill(g, [
      ...col(8, 0, 7), [8, 3, BR], [9, 0, T], [9, 6, T], // D to both
      [10, 0, part('dff')], [10, 6, part('dff')],
      [10, -2, part('and', 1)], [10, -1, T], [10, 4, part('and', 1)], [10, 5, T],
      ...row(3, 7, 3), [9, 3, T], [10, 3, T], // W into AND1's north side (bridge over D)
      ...col(4, -3, 2), [5, -3, part('not')], ...row(6, 10, -3), // NOT W into AND0's north side
      ...col(13, -3, 4), [12, -2, T], [11, -2, T], [12, 4, T], [11, 4, T], // Write into both ANDs' east sides
    ]),
  // The 4-bit register example, each Q joined onto a bus down to the display.
  hold: (g) => {
    const { grid } = register4();
    for (const [k, c] of grid.cells) if (c.type !== 'lamp') g.cells.set(k, { ...c });
    g.version++;
    [0, 4, 8, 12].forEach((y, i) => g.set(6, y, part('join', 2, { bit: 3 - i })));
    return fill(g, col(7, 0, 12, { type: 'bus' }));
  },
  // Split each bit off bus A and join it onto bus B at the mirrored bit.
  reverse: (g) =>
    fill(g, [
      ...[1, 3, 5, 7].flatMap((x, i) => [
        [x, -1, part('split', 3, { bit: 3 - i })], [x, -2, T], [x, -3, part('join', 1, { bit: i })],
      ]),
      ...row(0, 12, -4, { type: 'bus' }),
    ]),
  // A one-hot ring: D0 = NOT (Q0 OR Q1), D1 = Q0, D2 = Q1, all on one clock.
  traffic: (g) =>
    fill(g, [
      [2, 0, part('or')], [3, 0, part('not')],
      ...[4, 8, 12].flatMap((x) => [[x, 0, part('dff')], [x, -1, T]]),
      ...row(4, 13, -2), [14, -2, { type: 'clock', period: 8 }],
      ...row(5, 7, 0), ...row(9, 11, 0), // Q0 -> D1, Q1 -> D2
      ...col(5, 1, 3), ...row(2, 4, 3), ...col(2, 1, 2), // Q0 back to the OR's south side
      ...col(9, 1, 5), ...row(0, 8, 5), ...col(0, -1, 4), [1, -1, T], [2, -1, T], // Q1 round to its north side
    ]),
  // A ripple counter where each next clock is Q̄ XOR Down, joined onto a bus.
  updown: (g) => {
    const xs = [16, 12, 8, 4];
    const cells = [[18, 0, { type: 'clock', period: 8 }], [17, 0, T], ...row(3, 17, 4, { type: 'bus' })];
    xs.forEach((x, i) => {
      cells.push([x, 0, part('dff', 1)], [x - 1, 0, T], [x - 1, -1, T], [x, -1, T]); // not-Q back to D
      cells.push([x, 1, T], [x, 2, i < 3 ? BR : T], [x, 3, part('join', 3, { bit: i })]);
      if (i < 3) cells.push([x - 2, 0, part('xor', 2)], [x - 3, 0, T], [x - 2, 1, T]);
    });
    for (let x = 6; x <= 18; x++) if (![8, 12, 16].includes(x)) cells.push([x, 2, T]); // the Down line
    return fill(g, cells);
  },
};

const CH2 = LEVELS.filter((l) => l.chapter === 2);

test('chapter 2 has 10 levels after chapter 1, each with a brief, hint and lesson', () => {
  assert.equal(CH2.length, 10);
  assert.equal(CH2[0].number, 16);
  assert.equal(CH2.at(-1).number, 25);
  assert.deepEqual(CHAPTERS.map((c) => c.n), [1, 2, 3, 4, 5, 6]);
  for (const l of CH2) assert.ok(l.brief && l.hint && l.learned && l.name, l.id);
});

for (const level of CH2) {
  test(`level ${level.number} (${level.id}): starter fails, a solution passes`, () => {
    assert.equal(level.check(level.build()).pass, false, 'starter must not be pre-solved');
    const solved = SOLUTIONS[level.id](level.build());
    const r = level.check(solved);
    assert.equal(r.pass, true, r.details.filter((d) => !d.ok).map((d) => d.text).join('; '));
    const gates = logicCount(solved);
    // As a career contract: the reference uses only parts the contract's shop
    // needs unlock (plus what the customer's starter gives you), inside the die.
    const contract = contractById(level.id);
    const starter = level.build();
    const allowed = new Set([...NAND_BUILDS, ...ownedParts({ owned: contract.needs }), ...[...starter.cells.values()].map((c) => c.type)]);
    for (const c of solved.cells.values()) assert.ok(allowed.has(c.type), `${level.id}: ${c.type} is not unlocked by ${contract.needs}`);
    const size = dieSize({ owned: contract.needs });
    assert.ok(dieFor(starter.bounds()) <= size, `${level.id}: starter needs a bigger die`);
    const die = dieRect(starter.bounds(), size);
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

test('near misses fail', () => {
  // Echo: only two gates (two ticks) is too fast; a delay part is not allowed.
  const echo = levelById('echo');
  const two = fill(echo.build(), [...row(1, 2, 0), [3, 0, part('and')], ...row(4, 5, 0), [6, 0, part('and')], ...row(7, 11, 0)]);
  assert.equal(echo.check(two).pass, false);
  const delay = fill(echo.build(), [...row(1, 5, 0), [6, 0, part('delay', 0, { delay: 3 })], ...row(7, 11, 0)]);
  assert.equal(echo.check(delay).pass, false);
  // Pulse: a plain wire stays on the whole time A is on.
  const pulse = levelById('pulse');
  assert.equal(pulse.check(fill(pulse.build(), row(1, 11, 0))).pass, false);
  // Toggle: a flip-flop with D tied to T is not a toggle.
  const tff = levelById('toggle-ff');
  assert.equal(tff.check(fill(tff.build(), row(1, 11, 0))).pass, false);
  // Shift register with only the first stage.
  const shift = levelById('shift');
  const one = fill(shift.build(), [[3, 0, T], ...row(3, 4, -2), [4, -1, T], [4, 0, part('dff')], ...row(5, 6, 0), [6, 1, T]]);
  assert.equal(shift.check(one).pass, false);
  // Traffic light: a bare clock on red only blinks red.
  const tl = levelById('traffic');
  assert.equal(tl.check(fill(tl.build(), [[4, 1, { type: 'clock', period: 4 }], [5, 1, T]])).pass, false);
  // Up/down: the plain counter on a display only counts up.
  const ud = levelById('updown');
  const c = counterDisplay();
  const up = ud.build();
  const [dx, dy] = IO2.updown.Digit;
  const [cx, cy] = c.io.display;
  for (const [k, cell] of c.grid.cells) {
    if (cell.type === 'label' || cell.type === 'display') continue;
    const [x, y] = k.split(',').map(Number);
    up.set(x + dx - cx, y + dy - cy, { ...cell });
  }
  assert.equal(ud.check(up).pass, false);
  assert.match(ud.check(up).details[0].text, /Down off/);
  assert.equal(ud.check(up).details[0].ok, true, 'it does count up');
});
