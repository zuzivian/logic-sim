// Puzzles graded by the engine. Each challenge provides a starter board
// (input toggles, output lamps, labels) and a check() that runs test vectors
// on a private copy of the player's board.
//
// check(grid, meta) -> { pass, summary, details: [{ ok, text }] }
import { Grid, key } from './grid.js';
import { Engine } from './engine.js';
import { adderN } from './examples.js';

const SW = () => ({ type: 'switch', on: false });
const LAMP = () => ({ type: 'lamp' });
const label = (text, align) => ({ type: 'label', text, ...(align ? { align } : {}) });

export function cloneGrid(grid) {
  const g = new Grid();
  for (const [k, c] of grid.cells) g.cells.set(k, { ...c });
  g.version++;
  return g;
}

// Look up the challenge's inputs and outputs; report anything missing.
export function findIO(grid, io) {
  const problems = [];
  for (const [name, [x, y], type] of io) {
    const c = grid.get(x, y);
    if (!c || c.type !== type) problems.push(`${name} should be a ${type === 'switch' ? 'toggle' : type} at its marked spot. It's missing.`);
  }
  return problems;
}

// Tick up to `ticks` times, checking after each tick. Returns whether the
// outputs are right at the end and how many ticks they took to settle
// there for good (the tick score).
export function watch(e, ticks, matches) {
  let lastBad = 0;
  for (let t = 1; t <= ticks; t++) {
    e.tick(0);
    if (!matches()) lastBad = t;
  }
  return { ok: lastBad < ticks, latency: lastBad + 1 };
}

// Run each input vector from a fresh engine state and compare outputs.
function runVectors(grid, inputs, outputs, vectors, settle) {
  const g = cloneGrid(grid);
  const e = new Engine(g);
  e.build(0);
  const details = [];
  for (const { set, expect, text } of vectors) {
    inputs.forEach(([x, y], i) => {
      g.get(x, y).on = !!set[i];
    });
    e.settle(0);
    const read = () => outputs.map(([x, y]) => (e.isLit(x, y) ? 1 : 0));
    const { ok, latency } = watch(e, settle, () => read().every((v, i) => v === expect[i]));
    const got = read();
    details.push({ ok, latency, text: `${text} → got ${got.join('')}, want ${expect.join('')}` });
  }
  return details;
}

export function result(details, problems = []) {
  const all = [...problems.map((text) => ({ ok: false, text })), ...details];
  const passed = all.filter((d) => d.ok).length;
  const pass = all.length > 0 && passed === all.length;
  const lat = all.filter((d) => d.latency !== undefined).map((d) => d.latency);
  return {
    pass,
    ticks: lat.length ? Math.max(...lat) : undefined, // ticks to settle, worst case
    power: all.some((d) => d.power !== undefined) ? all.reduce((t, d) => t + (d.power || 0), 0) : undefined, // output flips over the test run
    summary: pass ? `Solved! All ${all.length} checks pass.` : `${passed} of ${all.length} checks pass.`,
    details: all,
  };
}

// --- 1. NOT without NOT ------------------------------------------------

const NOT_IO = { a: [0, 2], q: [12, 2] };

function notStarter() {
  const g = new Grid();
  g.set(...NOT_IO.a, SW());
  g.set(...NOT_IO.q, LAMP());
  g.set(-3, 2, label('A'));
  g.set(14, 2, label('Q'));
  g.set(-3, -1, label('Make Q the opposite of A, without a NOT gate'));
  return g;
}

function notCheck(grid) {
  const missing = findIO(grid, [['A', NOT_IO.a, 'switch'], ['Q', NOT_IO.q, 'lamp']]);
  if (missing.length) return result([], missing);
  const problems = [];
  if ([...grid.cells.values()].some((c) => c.type === 'not')) {
    problems.push('There is a NOT gate on the board. Build it from other parts instead.');
  }
  const details = runVectors(grid, [NOT_IO.a], [NOT_IO.q], [
    { set: [0], expect: [1], text: 'A=0' },
    { set: [1], expect: [0], text: 'A=1' },
    { set: [0], expect: [1], text: 'A=0 again' },
  ], 12);
  return result(details, problems);
}
notCheck.forbid = ['not'];

// --- 2. 2-bit adder -----------------------------------------------------

function adder2IO() {
  return adderN(2).io;
}

function adder2Starter() {
  // The reference adder's switches, lamps and labels, without the logic.
  const { grid } = adderN(2);
  const g = new Grid();
  for (const [k, c] of grid.cells) {
    if (c.type === 'switch' || c.type === 'lamp') g.cells.set(k, { ...c });
  }
  for (const [k, c] of grid.cells) {
    if (c.type === 'label' && !c.text.includes('ripple')) g.cells.set(k, { ...c });
  }
  g.cells.set(key(-4, -7), label('Build a 2-bit adder: A + B on the lamps (4·2·1)'));
  g.version++;
  return g;
}

function adder2Check(grid) {
  const io = adder2IO();
  const named = [
    ...io.a.map((c, i) => [`A bit ${1 - i}`, c, 'switch']),
    ...io.b.map((c, i) => [`B bit ${1 - i}`, c, 'switch']),
    ...io.out.map((c, i) => [`Sum lamp ${4 >> i}`, c, 'lamp']),
  ];
  const problems = findIO(grid, named);
  if (problems.length) return result([], problems);
  const vectors = [];
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 4; b++) {
      const s = a + b;
      vectors.push({
        set: [a >> 1, a & 1, b >> 1, b & 1],
        expect: [(s >> 2) & 1, (s >> 1) & 1, s & 1],
        text: `${a}+${b}`,
      });
    }
  }
  return result(runVectors(grid, [...io.a, ...io.b], io.out, vectors, 24));
}

// --- 3. Blinker -----------------------------------------------------------

const BLINK_LAMP = [10, 0];
const PATTERN = [1, 0, 0, 0];

function blinkStarter() {
  const g = new Grid();
  g.set(...BLINK_LAMP, LAMP());
  g.set(12, 0, label('flash'));
  g.set(-2, -3, label('Make the lamp flash: on for 1 tick, off for 3, forever'));
  return g;
}

function blinkCheck(grid) {
  const problems = findIO(grid, [['The lamp', BLINK_LAMP, 'lamp']]);
  if (problems.length) return result([], problems);
  const e = new Engine(cloneGrid(grid));
  e.build(0);
  for (let t = 0; t < 32; t++) e.tick(0); // warm up
  const seq = [];
  for (let t = 0; t < 32; t++) {
    e.tick(0);
    seq.push(e.isLit(...BLINK_LAMP) ? 1 : 0);
  }
  const matches = (k) => seq.every((v, i) => v === PATTERN[(i + k) % PATTERN.length]);
  const ok = [0, 1, 2, 3].some(matches);
  const shown = seq.slice(0, 16).join('');
  return result([
    { ok, text: `Lamp over 16 ticks: ${shown}… (want 1000 repeating)` },
  ]);
}

export const CHALLENGES = [
  {
    id: 'not-without-not',
    name: 'NOT without NOT',
    brief: 'Light Q exactly when A is off. Any part except the NOT gate.',
    hint: 'XOR flips one input when its other input is on, and a Spring is always on.',
    build: notStarter,
    check: notCheck,
  },
  {
    id: 'adder-2',
    name: '2-bit adder',
    brief: 'Wire the toggles to the lamps so the lamps show A + B, for every combination.',
    hint: 'Sum bit = XOR of the inputs. Carry = on when any two are on. Bridges let traces cross.',
    build: adder2Starter,
    check: adder2Check,
  },
  {
    id: 'blinker',
    name: 'Blinker',
    brief: 'Make the lamp flash on for 1 tick, then off for 3, forever.',
    hint: 'A period-4 clock is on for 2 ticks. AND it with a NOT of itself: the NOT arrives one tick late.',
    build: blinkStarter,
    check: blinkCheck,
  },
];

export const challengeById = (id) => CHALLENGES.find((c) => c.id === id);
