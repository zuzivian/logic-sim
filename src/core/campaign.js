// The campaign: 15 levels in order, from a single wire to a 4-bit counter
// driving a display. Each level has a starter board (inputs, outputs,
// labels), a brief, a hint and a check() graded by the engine on a private
// copy of the player's board.
//
// check(grid) -> { pass, summary, details: [{ ok, text }] }
import { Grid } from './grid.js';
import { Engine } from './engine.js';
import { CHALLENGES, cloneGrid, findIO, result, watch } from './challenges.js';
import { dailyPuzzle } from './daily.js';
import { halfAdder, fullAdder, register4, busDisplay, counterDisplay } from './examples.js';

const SW = () => ({ type: 'switch', on: false });
const LAMP = () => ({ type: 'lamp' });
const label = (text, align) => ({ type: 'label', text, ...(align ? { align } : {}) });
const TYPE_NAME = { switch: 'toggle', lamp: 'lamp', display: 'display' };

// --- Generic pieces ----------------------------------------------------

// A starter board from named inputs and outputs: { name: [x, y] }.
function ioBoard(inputs, outputs, title, extra = {}) {
  const g = new Grid();
  for (const [name, [x, y]] of Object.entries(inputs)) {
    g.set(x, y, SW());
    g.set(x - 2, y, label(name));
  }
  for (const [name, [x, y]] of Object.entries(outputs)) {
    g.set(x, y, extra.display === name ? { type: 'display' } : LAMP());
    g.set(x + 2, y, label(name));
  }
  const ys = [...Object.values(inputs), ...Object.values(outputs)].map((p) => p[1]);
  const xs = [...Object.values(inputs), ...Object.values(outputs)].map((p) => p[0]);
  g.set(Math.min(...xs) - 2, Math.min(...ys) - 3, label(title));
  return g;
}

// Keep only an example board's inputs, outputs and short labels.
export function stripToIO(grid, title) {
  const g = new Grid();
  for (const [k, c] of grid.cells) {
    const keep = c.type === 'switch' || c.type === 'lamp' || c.type === 'display' || (c.type === 'label' && c.text.length <= 6);
    if (keep) g.cells.set(k, { ...c });
  }
  let minX = Infinity, minY = Infinity;
  for (const k of g.cells.keys()) {
    const [x, y] = k.split(',').map(Number);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
  }
  g.set(minX, minY - 3, label(title));
  return g;
}

export const PART_NAME = {
  not: 'a NOT gate', and: 'an AND gate', or: 'an OR gate', xor: 'an XOR gate',
  latch: 'the SR latch part', dff: 'the flip-flop part', delay: 'a delay', clock: 'a clock',
  source: 'a spring', bridge: 'a bridge', bus: 'a bus', join: 'a join', split: 'a split',
};

function forbidden(grid, types) {
  const found = new Set();
  for (const c of grid.cells.values()) if (types.includes(c.type)) found.add(c.type);
  return [...found].map((t) => `This level doesn't allow ${PART_NAME[t] || t}. Build it from other parts.`);
}

// Run a script of steps on one engine, in order (state carries over, so
// this grades memory as well as logic). io: { name: { at: [x, y], type } }.
// steps: [{ set: { name: 0|1 }, ticks, expect: { name: value }, text }].
function runScript(grid, io, steps) {
  const g = cloneGrid(grid);
  const e = new Engine(g);
  e.build(0);
  const read = ({ at: [x, y], type }) => (type === 'display' ? e.compAt(x, y).value & 15 : e.isLit(x, y) ? 1 : 0);
  return steps.map(({ set = {}, ticks = 12, expect = {}, text }) => {
    for (const [name, v] of Object.entries(set)) g.get(...io[name].at).on = !!v;
    e.settle(0);
    const names = Object.keys(expect);
    const want = names.map((n) => expect[n]);
    const { ok, latency } = watch(e, ticks, () => names.every((n, i) => read(io[n]) === want[i]));
    const got = names.map((n) => read(io[n]));
    const show = (vals) => names.map((n, i) => `${n}=${vals[i]}`).join(' ');
    const d = { ok, text: `${text}: got ${show(got)}${ok ? '' : `, want ${show(want)}`}` };
    if (names.length) d.latency = latency;
    return d;
  });
}

// A level graded by a script. ioSpec: { name: [[x, y], type] }.
export function scripted({ io: ioSpec, steps, forbid = [] }) {
  return (grid) => {
    const io = Object.fromEntries(Object.entries(ioSpec).map(([n, [at, type]]) => [n, { at, type }]));
    const missing = findIO(grid, Object.entries(ioSpec).map(([n, [at, type]]) => [`${n} (${TYPE_NAME[type]})`, at, type]));
    if (missing.length) return result([], missing);
    return result(runScript(grid, io, typeof steps === 'function' ? steps() : steps), forbidden(grid, forbid));
  };
}

// Every combination of the named inputs, expecting fn(inputs) -> outputs.
function truthTable(names, fn, ticks = 12) {
  const steps = [];
  for (let n = 0; n < 1 << names.length; n++) {
    const set = Object.fromEntries(names.map((name, i) => [name, (n >> (names.length - 1 - i)) & 1]));
    steps.push({ set, ticks, expect: fn(set), text: names.map((k) => `${k}=${set[k]}`).join(' ') });
  }
  return steps;
}

const byId = (id) => CHALLENGES.find((c) => c.id === id);

// --- Levels ------------------------------------------------------------

const A0 = [0, 0], B4 = [0, 4], Q12 = [12, 0];

const half = halfAdder();
const full = fullAdder();
const reg = register4();
const bus = busDisplay();
const cdisp = counterDisplay();

export const LEVELS = [
  {
    id: 'wire',
    learned: 'A trace is just a wire: everything it touches shares one signal, instantly.',
    name: 'Light it up',
    brief: 'Make the lamp Q follow the toggle A.',
    hint: 'Pick Trace (T) and drag a line from A to Q. Traces join their neighbours, but never diagonally.',
    build: () => ioBoard({ A: A0 }, { Q: Q12 }, 'Level 1 · connect A to Q'),
    check: scripted({ io: { A: [A0, 'switch'], Q: [Q12, 'lamp'] }, steps: truthTable(['A'], ({ A }) => ({ Q: A })) }),
  },
  {
    id: 'not',
    learned: 'NOT flips a signal. Every gate takes one tick to answer.',
    name: 'Opposite day',
    brief: 'Light Q when A is off, and only then.',
    hint: 'A NOT gate (N) outputs the opposite of its back input. Its front is the side the nub points to.',
    build: () => ioBoard({ A: A0 }, { Q: Q12 }, 'Level 2 · Q is the opposite of A'),
    check: scripted({ io: { A: [A0, 'switch'], Q: [Q12, 'lamp'] }, steps: truthTable(['A'], ({ A }) => ({ Q: A ? 0 : 1 })) }),
  },
  {
    id: 'and',
    learned: 'AND is on only when all its inputs are: think "series switches".',
    name: 'Both',
    brief: 'Light Q only when A and B are both on.',
    hint: 'An AND gate (A) combines every wired input on its back and sides. Bring B round to one side.',
    build: () => ioBoard({ A: A0, B: B4 }, { Q: Q12 }, 'Level 3 · Q = A and B'),
    check: scripted({
      io: { A: [A0, 'switch'], B: [B4, 'switch'], Q: [Q12, 'lamp'] },
      steps: truthTable(['A', 'B'], ({ A, B }) => ({ Q: A & B })),
    }),
  },
  {
    id: 'or',
    learned: 'OR is on when any input is, and touching traces already behave like an OR.',
    name: 'Either',
    brief: 'Light Q when A or B (or both) is on.',
    hint: 'OR (O) works like AND, but needs only one input on. Watch out: two traces that touch become one wire.',
    build: () => ioBoard({ A: A0, B: B4 }, { Q: Q12 }, 'Level 4 · Q = A or B'),
    check: scripted({
      io: { A: [A0, 'switch'], B: [B4, 'switch'], Q: [Q12, 'lamp'] },
      steps: truthTable(['A', 'B'], ({ A, B }) => ({ Q: A | B })),
    }),
  },
  {
    id: 'xor-build',
    learned: 'Any logic can be built from AND, OR and NOT. XOR is "or, but not both".',
    name: 'One or the other',
    brief: 'Light Q when exactly one of A and B is on. No XOR gate allowed.',
    hint: 'XOR = (A or B) and not (A and B). A bridge (B) lets one trace cross another.',
    build: () => ioBoard({ A: [0, 0], B: [0, 8] }, { Q: [7, 10] }, 'Level 5 · build XOR from AND, OR and NOT'),
    check: scripted({
      io: { A: [[0, 0], 'switch'], B: [[0, 8], 'switch'], Q: [[7, 10], 'lamp'] },
      steps: truthTable(['A', 'B'], ({ A, B }) => ({ Q: A ^ B })),
      forbid: ['xor'],
    }),
  },
  { ...pick('not-without-not'), id: 'not-without-not', learned: 'XOR with a constant 1 is a NOT: gates can stand in for each other.' },
  {
    id: 'half-adder',
    learned: 'Binary addition is just XOR (the sum) and AND (the carry).',
    name: 'Half adder',
    brief: 'Add two bits: Sum is the low bit of A + B, Carry is the high bit.',
    hint: 'Sum is on when exactly one input is on (XOR). Carry is on when both are (AND).',
    build: () => stripToIO(half.grid, 'Level 7 · half adder: A + B as Carry, Sum'),
    check: scripted({
      io: { A: [half.io.a, 'switch'], B: [half.io.b, 'switch'], Carry: [half.io.carry, 'lamp'], Sum: [half.io.sum, 'lamp'] },
      steps: truthTable(['A', 'B'], ({ A, B }) => ({ Carry: A & B, Sum: A ^ B })),
    }),
  },
  {
    id: 'full-adder',
    learned: 'Chain a carry in, and one block adds a whole column. Parity is the sum.',
    name: 'Full adder',
    brief: 'Add three bits (A, B and a carry in) into Sum and Carry out.',
    hint: 'XOR is parity, so one three-input XOR gives Sum. Carry is on when any two inputs are on: three ANDs onto one wire.',
    build: () => stripToIO(full.grid, 'Level 8 · full adder: A + B + Cin'),
    check: scripted({
      io: {
        A: [full.io.a, 'switch'], B: [full.io.b, 'switch'], Cin: [full.io.cin, 'switch'],
        Cout: [full.io.cout, 'lamp'], Sum: [full.io.sum, 'lamp'],
      },
      steps: truthTable(['A', 'B', 'Cin'], ({ A, B, Cin }) => ({ Cout: (A + B + Cin) >> 1, Sum: (A + B + Cin) & 1 })),
    }),
  },
  { ...pick('adder-2'), id: 'adder-2', learned: 'Ripple carry: each column waits for the one to its right, one tick per bit.' },
  { ...pick('blinker'), id: 'blinker', learned: 'A clock plus a one-tick delay can pick out an edge: the moment something changes.' },
  {
    id: 'latch-build',
    learned: 'Feed outputs back into inputs and a circuit can remember: that is memory.',
    name: 'Remember',
    brief: 'S turns Q on, R turns it off, and Q remembers when both are off. Build it from gates (no latch part). The check starts with R.',
    hint: 'Two NOR gates (OR then NOT) feeding each other: Q = not (R or Q̄), Q̄ = not (S or Q).',
    build: () => ioBoard({ S: [0, 4], R: [0, 0] }, { Q: [11, 0] }, 'Level 11 · a memory from gates'),
    check: scripted({
      io: { S: [[0, 4], 'switch'], R: [[0, 0], 'switch'], Q: [[11, 0], 'lamp'] },
      steps: [
        { set: { R: 1 }, expect: { Q: 0 }, text: 'R on' },
        { set: { R: 0 }, expect: { Q: 0 }, text: 'R off: stays off' },
        { set: { S: 1 }, expect: { Q: 1 }, text: 'S on' },
        { set: { S: 0 }, expect: { Q: 1 }, text: 'S off: remembers on' },
        { set: { R: 1 }, expect: { Q: 0 }, text: 'R on again' },
        { set: { R: 0 }, expect: { Q: 0 }, text: 'R off: remembers off' },
        { set: { S: 1 }, expect: { Q: 1 }, text: 'S on again' },
      ],
      forbid: ['latch', 'dff'],
    }),
  },
  {
    id: 'edge',
    learned: 'A flip-flop listens only at the clock edge, so the whole circuit can move in step.',
    name: 'On the edge',
    brief: 'Q takes the value of D only at the moment Clock turns on.',
    hint: 'That is exactly a D flip-flop (P): D at its back, clock on its left, Q out the front.',
    build: () => ioBoard({ D: [0, 0], Clock: [0, -4] }, { Q: [12, 0] }, 'Level 12 · sample D on the clock edge'),
    check: scripted({
      io: { D: [[0, 0], 'switch'], Clock: [[0, -4], 'switch'], Q: [[12, 0], 'lamp'] },
      steps: [
        { set: { D: 1 }, expect: { Q: 0 }, text: 'D on, no clock' },
        { set: { Clock: 1 }, expect: { Q: 1 }, text: 'Clock on: Q takes D' },
        { set: { D: 0 }, expect: { Q: 1 }, text: 'D off while Clock is on' },
        { set: { Clock: 0 }, expect: { Q: 1 }, text: 'Clock off: no change' },
        { set: { Clock: 1 }, expect: { Q: 0 }, text: 'Clock on again: Q takes D' },
      ],
    }),
  },
  {
    id: 'register',
    learned: 'Put flip-flops side by side on one clock and you can store a number.',
    name: 'Four at once',
    brief: 'When Load turns on, the Stored lamps copy the four D toggles, and keep them until the next Load.',
    hint: 'Four D flip-flops whose clocks all hang off the Load line.',
    build: () => stripToIO(reg.grid, 'Level 13 · a 4-bit register'),
    check: scripted({
      io: {
        Load: [reg.io.load, 'switch'],
        ...Object.fromEntries(reg.io.d.map((c, i) => [`D${3 - i}`, [c, 'switch']])),
        ...Object.fromEntries(reg.io.q.map((c, i) => [`Q${3 - i}`, [c, 'lamp']])),
      },
      steps: () => {
        const bits = (n, p) => Object.fromEntries([3, 2, 1, 0].map((b) => [`${p}${b}`, (n >> b) & 1]));
        const steps = [];
        for (const [n, other] of [[0b1011, 0b0100], [0b0110, 0b1001]]) {
          steps.push({ set: bits(n, 'D'), ticks: 4, text: `set D=${n.toString(2).padStart(4, '0')}` });
          steps.push({ set: { Load: 1 }, expect: bits(n, 'Q'), text: 'Load on' });
          steps.push({ set: { Load: 0, ...bits(other, 'D') }, expect: bits(n, 'Q'), text: 'Load off, D changes: holds' });
        }
        return steps;
      },
    }),
  },
  {
    id: 'show-number',
    learned: 'A bus carries several bits on one wire; a display turns bits into a digit.',
    name: 'Show a number',
    brief: 'Make the display show the 4-bit number on the toggles (8·4·2·1), for every value.',
    hint: 'Lay a Bus (U) to the display, then put each toggle onto its bit with a Join (I). Set the bit with [ and ].',
    build: () => stripToIO(bus.grid, 'Level 14 · drive the display'),
    check: scripted({
      io: {
        Digit: [bus.io.display, 'display'],
        ...Object.fromEntries(bus.io.in.map((c, i) => [`b${3 - i}`, [c, 'switch']])),
      },
      steps: () =>
        Array.from({ length: 16 }, (_, n) => ({
          set: Object.fromEntries([3, 2, 1, 0].map((b) => [`b${b}`, (n >> b) & 1])),
          ticks: 8,
          expect: { Digit: n },
          text: `toggles ${n.toString(2).padStart(4, '0')}`,
        })),
    }),
  },
  {
    id: 'counter-display',
    learned: 'Each flip-flop halves the frequency of the one before it: that is counting in binary.',
    name: 'Count to F',
    brief: 'Make the display count 0, 1, 2 … F, 0, 1 … on its own: a 4-bit counter driving the display. A one-tick flicker while the carry ripples is fine.',
    hint: 'A clock, four D flip-flops each feeding Q̄ back to D and clocking the next bit, then Joins onto a bus.',
    build: () => {
      const g = new Grid();
      g.set(...cdisp.io.display, { type: 'display' });
      g.set(cdisp.io.display[0] - 13, cdisp.io.display[1] - 7, label('Level 15 · a 4-bit counter driving the display'));
      return g;
    },
    check: countCheck(cdisp.io.display),
  },
];

function pick(id) {
  const c = byId(id);
  return { name: c.name, brief: c.brief, hint: c.hint, build: c.build, check: c.check };
}

// The display must step +1 (mod 16) through at least 17 changes in a row,
// so every digit shows and it wraps from F back to 0. A ripple counter
// flashes in-between values for a tick while its carry moves along, so
// only digits that hold for at least two ticks count.
function countCheck(at) {
  return (grid) => {
    const missing = findIO(grid, [['The display', at, 'display']]);
    if (missing.length) return result([], missing);
    const e = new Engine(cloneGrid(grid));
    e.build(0);
    const changes = [];
    let prev = null, held = 0;
    for (let t = 0; t < 1200; t++) {
      e.tick(0);
      const v = e.compAt(...at).value & 15;
      held = v === prev ? held + 1 : 1;
      prev = v;
      if (held === 2 && v !== changes.at(-1)) changes.push(v);
    }
    let best = 1, run = 1;
    for (let i = 1; i < changes.length; i++) {
      run = changes[i] === (changes[i - 1] + 1) % 16 ? run + 1 : 1;
      best = Math.max(best, run);
    }
    const shown = changes.slice(0, 18).map((v) => v.toString(16).toUpperCase()).join(' ');
    return result([{ ok: best >= 18, text: `Display showed: ${shown || '(nothing)'}${best >= 18 ? '' : ' (want 0 1 2 … F 0 1 …)'}` }]);
  };
}

LEVELS.forEach((l, i) => (l.number = i + 1));
export const levelById = (id) => {
  if (typeof id === 'string' && /^daily-\d{4}-\d{2}-\d{2}$/.test(id)) return dailyPuzzle(id.slice(6));
  return LEVELS.find((l) => l.id === id);
};
