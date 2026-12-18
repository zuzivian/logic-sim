import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tableFor, dailyPuzzle, streak, localDate, logicCount, parFor, DAILY_OUT } from '../src/core/daily.js';
import { levelById } from '../src/core/campaign.js';

const T = { type: 'trace' };
const fill = (g, cells) => {
  for (const [x, y, c] of cells) g.set(x, y, { ...c });
  return g;
};
const row = (x0, x1, y) => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y, T]);
const col = (x, y0, y1) => Array.from({ length: y1 - y0 + 1 }, (_, i) => [x, y0 + i, T]);

// One three-input gate at (6,4): B into its back, A from above, C from below.
const oneGate = (g, type) =>
  fill(g, [
    ...row(1, 5, 4), ...row(1, 6, 0), ...col(6, 1, 3), ...row(1, 6, 8), ...col(6, 5, 7),
    [6, 4, { type, dir: 0 }], ...row(7, DAILY_OUT[0] - 1, 4),
  ]);

test('the same date always gives the same puzzle; dates differ', () => {
  assert.deepEqual(tableFor('2026-12-18'), tableFor('2026-12-18'));
  const tables = new Set();
  for (let d = 1; d <= 28; d++) tables.add(JSON.stringify(tableFor(`2027-02-${String(d).padStart(2, '0')}`)));
  assert.ok(tables.size >= 20, `only ${tables.size} distinct puzzles in 28 days`);
});

test('puzzles are never trivial (constant, a wire or a single NOT)', () => {
  for (let d = 0; d < 365; d++) {
    const date = localDate(new Date(2027, 0, 1 + d));
    const { n, table } = tableFor(date);
    assert.ok(n === 2 || n === 3);
    assert.equal(table.length, 1 << n);
    const ones = table.filter(Boolean).length;
    assert.ok(ones > 0 && ones < table.length, date);
    for (let i = 0; i < n; i++) {
      const bit = (r) => (r >> (n - 1 - i)) & 1;
      assert.ok(!table.every((v, r) => v === bit(r)), `${date} is input ${i}`);
      assert.ok(!table.every((v, r) => v === 1 - bit(r)), `${date} is NOT input ${i}`);
    }
  }
});

test('the starter fails and a correct circuit passes, scored by part count', () => {
  const and3 = dailyPuzzle('2027-01-01', { n: 3, table: [0, 0, 0, 0, 0, 0, 0, 1] });
  assert.equal(and3.check(and3.build()).pass, false);
  const r = and3.check(oneGate(and3.build(), 'and'));
  assert.equal(r.pass, true, r.details.map((d) => d.text).join('; '));
  assert.equal(r.parts, 1);
  assert.match(r.summary, /1 gate \(par 2\)\. Under par!/);
  const xor3 = dailyPuzzle('2027-01-02', { n: 3, table: [0, 1, 1, 0, 1, 0, 0, 1] });
  assert.equal(xor3.check(oneGate(xor3.build(), 'xor')).pass, true);
  assert.equal(xor3.check(oneGate(xor3.build(), 'or')).pass, false, 'wrong gate fails');
});

test('wiring, toggles, lamps and labels do not count as parts', () => {
  const p = dailyPuzzle('2027-01-01', { n: 3, table: [0, 0, 0, 0, 0, 0, 0, 1] });
  assert.equal(logicCount(p.build()), 0);
});

test('daily ids resolve like levels, so shared daily boards keep their card', () => {
  const l = levelById('daily-2026-12-25');
  assert.ok(l && l.daily);
  assert.deepEqual(l.table, tableFor('2026-12-25').table);
  assert.equal(levelById('daily-not-a-date'), undefined);
});

test('streak counts consecutive solved days ending today or yesterday', () => {
  const s = { '2026-12-16': 3, '2026-12-17': 5, '2026-12-18': 2, '2026-12-14': 1 };
  assert.equal(streak(s, '2026-12-18'), 3);
  assert.equal(streak(s, '2026-12-19'), 3, 'today still open');
  assert.equal(streak(s, '2026-12-20'), 0, 'missed a day');
  assert.equal(streak({ '2026-12-31': 1, '2027-01-01': 1 }, '2027-01-01'), 2, 'across a year end');
});

test('par is the smallest 2-input formula; real puzzles have a sensible par', () => {
  assert.equal(parFor(2, [0, 0, 0, 1]), 1); // AND
  assert.equal(parFor(2, [0, 1, 1, 0]), 1); // XOR
  assert.equal(parFor(2, [1, 1, 1, 0]), 2); // NAND = NOT(AND)
  assert.equal(parFor(3, [0, 0, 0, 0, 0, 0, 0, 1]), 2); // AND of three = two ANDs
  assert.equal(parFor(3, [0, 1, 1, 0, 1, 0, 0, 1]), 2); // XOR of three
  for (let d = 0; d < 60; d++) {
    const date = localDate(new Date(2027, 0, 1 + d));
    const { par } = dailyPuzzle(date);
    assert.ok(par >= 1 && par <= 12, `${date} par ${par}`);
  }
});

test('a right table over par does not pass', () => {
  const p = dailyPuzzle('2027-01-03', { n: 2, table: [0, 0, 0, 1] }); // AND, par 1
  const and2 = (g) =>
    fill(g, [...row(1, 5, 4), ...row(1, 6, 0), ...col(6, 1, 3), [6, 4, { type: 'and', dir: 0 }], ...row(7, DAILY_OUT[0] - 1, 4)]);
  assert.equal(p.check(and2(p.build())).pass, true);
  const extra = and2(p.build());
  extra.set(20, 20, { type: 'not', dir: 0 });
  extra.set(22, 20, { type: 'not', dir: 0 });
  const r = p.check(extra);
  assert.equal(r.pass, false);
  assert.ok(r.details.some((d) => /par 1/.test(d.text) && !d.ok));
});
