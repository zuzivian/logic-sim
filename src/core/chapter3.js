// Campaign chapter 3: the memory tier. Bus registers, RAM and programmable
// ROM, as single blocks. Each starter has the customer's pins already on
// their buses; you place and wire the memory and program what needs it.
import { Grid } from './grid.js';
import { SW, label, scripted } from './grading.js';

const BUS = () => ({ type: 'bus' });
const T = () => ({ type: 'trace' });

// Four toggles (8·4·2·1, top to bottom) joined onto a bus that runs east
// along row `y` from x = 0 to `x1`. Returns the toggle positions, MSB first.
function busIn(g, y, x1, names) {
  for (let x = 0; x <= x1; x++) g.set(x, y, BUS());
  const at = [];
  [0, 2, 4, 6].forEach((x, i) => {
    const bit = 3 - i;
    g.set(x, y + 1, { type: 'join', dir: 1, bit }); // back (north) on the bus
    g.set(x, y + 2, T());
    g.set(x, y + 3, SW());
    g.set(x, y + 4, label(names ? names[i] : String(1 << bit), 'center'));
    at.push([x, y + 3]);
  });
  return at;
}

// Four toggles on a bus that comes down column `x` from the north into row
// y - 1 (so a part at (x, y) facing east sees it on its left side).
function busDown(g, x, y, names) {
  for (let yy = y - 9; yy <= y - 1; yy++) g.set(x, yy, BUS());
  const at = [];
  [-8, -6, -4, -2].forEach((dy, i) => {
    const bit = 3 - i;
    g.set(x + 1, y + dy, { type: 'join', dir: 0, bit }); // front (east) from the toggle, back (west) on the bus
    g.set(x + 2, y + dy, T());
    g.set(x + 3, y + dy, SW());
    g.set(x + 4, y + dy, label(names ? names[i] : String(1 << bit)));
    at.push([x + 3, y + dy]);
  });
  return at;
}

// A display fed by a short bus stub at (x, y).
function busOut(g, x, y) {
  g.set(x, y, BUS());
  g.set(x + 1, y, { type: 'display' });
  return [x + 1, y];
}

export const IO3 = {};

function lutStarter() {
  const g = new Grid();
  IO3.lut = { in: busIn(g, 0, 6), digit: busOut(g, 8, 0) };
  g.set(0, -3, label('Level 26 · a lookup table in ROM'));
  return g;
}

function regStarter() {
  const g = new Grid();
  const io = { in: busIn(g, 0, 6), digit: busOut(g, 8, 0), clock: [7, -4] };
  g.set(7, -4, SW());
  g.set(8, -4, label('Clock'));
  IO3.reg = io;
  g.set(0, -6, label('Level 27 · capture the bus on a clock edge'));
  return g;
}

function ramStarter() {
  const g = new Grid();
  const io = { addr: busIn(g, 0, 6, ['a8', 'a4', 'a2', 'a1']), data: busDown(g, 7, 0, ['d8', 'd4', 'd2', 'd1']), digit: busOut(g, 8, 0), write: [10, 1] };
  g.set(10, 1, SW());
  g.set(11, 1, label('Write'));
  IO3.ram = io;
  g.set(0, -11, label('Level 28 · 16 words of RAM'));
  return g;
}

function fifoStarter() {
  const g = new Grid();
  const io = { in: busIn(g, 0, 6), digit: busOut(g, 11, 0), clock: [8, -5] };
  g.set(8, -5, SW());
  g.set(9, -5, label('Shift'));
  IO3.fifo = io;
  g.set(0, -7, label('Level 29 · a two-deep FIFO'));
  return g;
}

// Set the four toggles of `names` (MSB first) to the value n.
const word = (names, n) => Object.fromEntries(names.map((name, i) => [name, (n >> (3 - i)) & 1]));
const ioMap = (pairs) => Object.fromEntries(pairs);
const inNames = ['b3', 'b2', 'b1', 'b0'];

export const TIMES3 = Array.from({ length: 16 }, (_, x) => (3 * x) & 15);

// Build each starter once so IO3 is filled in before the checks are made.
const STARTERS = { lut: lutStarter, reg: regStarter, ram: ramStarter, fifo: fifoStarter };
for (const make of Object.values(STARTERS)) make();
const fresh = (id) => () => STARTERS[id]();

export const CHAPTER3 = [
  {
    id: 'lut',
    name: 'Times-three table',
    learned: 'A ROM is a lookup table: any function of its address, stored as data.',
    brief: 'Show (3 × the toggles) mod 16 on the display, for all 16 inputs.',
    hint: 'Place a ROM (back on the address bus, front on the display bus). Click it with the ROM tool again to program 16 hex words: 0 3 6 9 C F 2 5 …',
    build: fresh('lut'),
    check: scripted({
      io: ioMap([...IO3.lut.in.map((c, i) => [inNames[i], [c, 'switch']]), ['Digit', [IO3.lut.digit, 'display']]]),
      steps: () =>
        Array.from({ length: 16 }, (_, n) => ({ set: word(inNames, n), ticks: 6, expect: { Digit: TIMES3[n] }, text: `x = ${n}` })),
    }),
  },
  {
    id: 'bus-reg',
    name: 'Latch the bus',
    learned: 'A register is a row of flip-flops sharing one clock: a whole number captured at once.',
    brief: 'When Clock goes from off to on, the display takes the number on the toggles, and holds it until the next rising edge.',
    hint: 'A Register block copies its back bus to its front bus on a rising edge of its left side. Run a trace from Clock to its left.',
    build: fresh('reg'),
    check: scripted({
      io: ioMap([...IO3.reg.in.map((c, i) => [inNames[i], [c, 'switch']]), ['Clock', [IO3.reg.clock, 'switch']], ['Digit', [IO3.reg.digit, 'display']]]),
      steps: [
        { ticks: 4, text: 'start' },
        { set: word(inNames, 5), ticks: 6, expect: { Digit: 0 }, text: 'toggles 5, no clock yet' },
        { set: { Clock: 1 }, ticks: 6, expect: { Digit: 5 }, text: 'clock: captures 5' },
        { set: { Clock: 0, ...word(inNames, 9) }, ticks: 6, expect: { Digit: 5 }, text: 'toggles 9, holds 5' },
        { set: { Clock: 1 }, ticks: 6, expect: { Digit: 9 }, text: 'clock: captures 9' },
        { set: { Clock: 0, ...word(inNames, 0) }, ticks: 6, expect: { Digit: 9 }, text: 'toggles 0, holds 9' },
      ],
    }),
  },
  {
    id: 'ram16',
    name: 'Scratchpad RAM',
    learned: 'RAM decodes the address for you: one word in, one word out, sixteen places to keep it.',
    brief: 'Address on the bottom toggles, data on the right toggles. While Write is on, store the data at the address; the display always shows the word at the address.',
    hint: 'A RAM block: address bus at the back, data bus on the left, write enable on the right, the word out the front.',
    build: fresh('ram'),
    check: scripted({
      io: ioMap([
        ...IO3.ram.addr.map((c, i) => [`a${3 - i}`, [c, 'switch']]),
        ...IO3.ram.data.map((c, i) => [`d${3 - i}`, [c, 'switch']]),
        ['Write', [IO3.ram.write, 'switch']],
        ['Digit', [IO3.ram.digit, 'display']],
      ]),
      steps: () => {
        const A = ['a3', 'a2', 'a1', 'a0'], D = ['d3', 'd2', 'd1', 'd0'];
        const steps = [{ ticks: 4, text: 'start' }];
        const writes = [[2, 3], [5, 7], [9, 12], [15, 1]];
        for (const [a, d] of writes) {
          steps.push({ set: { ...word(A, a), ...word(D, d) }, ticks: 4, text: `set address ${a}, data ${d}` });
          steps.push({ set: { Write: 1 }, ticks: 4, expect: { Digit: d }, text: `write ${d} at ${a}` });
          steps.push({ set: { Write: 0 }, ticks: 4, expect: { Digit: d }, text: `write off at ${a}` });
        }
        for (const [a, d] of [...writes, [0, 0], [7, 0]]) steps.push({ set: { ...word(A, a), ...word(D, 6) }, ticks: 5, expect: { Digit: d }, text: `read address ${a}` });
        return steps;
      },
    }),
  },
  {
    id: 'fifo2',
    name: 'Two-deep FIFO',
    learned: 'Chain registers on one clock and numbers march through them in order: first in, first out.',
    brief: 'Each time Shift goes on, the number on the toggles enters the queue. The display shows the number that entered two shifts ago.',
    hint: 'Two Register blocks in a row, both clocked by Shift. The first feeds the second; the second feeds the display.',
    build: fresh('fifo'),
    check: scripted({
      io: ioMap([...IO3.fifo.in.map((c, i) => [inNames[i], [c, 'switch']]), ['Shift', [IO3.fifo.clock, 'switch']], ['Digit', [IO3.fifo.digit, 'display']]]),
      steps: () => {
        const steps = [{ ticks: 4, text: 'start' }];
        const seq = [4, 11, 6, 13];
        // registers move together: after shift i the display shows input i - 1
        seq.forEach((n, i) => {
          const before = seq[i - 2] ?? 0, after = seq[i - 1] ?? 0;
          steps.push({ set: word(inNames, n), ticks: 4, expect: { Digit: before }, text: `toggles ${n}` });
          steps.push({ set: { Shift: 1 }, ticks: 6, expect: { Digit: after }, text: `shift in ${n}` });
          steps.push({ set: { Shift: 0 }, ticks: 4, expect: { Digit: after }, text: 'shift off' });
        });
        return steps;
      },
    }),
  },
];
