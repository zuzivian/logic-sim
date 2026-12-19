// Campaign chapter 2: memory and buses. Ten levels graded by step scripts
// (or, for circuits that run by themselves, by watching them run).
import { Grid } from './grid.js';
import { Engine } from './engine.js';
import { cloneGrid, findIO, result } from './challenges.js';
import { SW, LAMP, label, ioBoard, stripToIO, scripted } from './grading.js';

// Input/output positions. Reference solutions in test/chapter2.test.js are
// built on exactly these spots.
export const IO2 = {
  echo: { A: [0, 0], Q: [12, 0] },
  pulse: { A: [0, 0], Q: [12, 0] },
  toggle: { T: [0, -4], Q: [12, 0] },
  presses: { Press: [12, 0], Q1: [7, 2], Q0: [10, 2] },
  shift: { D: [2, 0], Clock: [2, -2], L1: [6, 2], L2: [10, 2], L3: [14, 2], L4: [18, 2] },
  slots: { D: [8, 8], W: [2, 3], Write: [13, -4], M0: [11, 0], M1: [11, 6] },
  hold: { Load: [0, -4], D3: [2, 0], D2: [2, 4], D1: [2, 8], D0: [2, 12], Digit: [7, 13] },
  reverse: { Digit: [13, -4] },
  traffic: { Red: [6, 1], Green: [10, 1], Amber: [13, 0] },
  updown: { Down: [19, 2], Digit: [18, 4] },
};

// Let the board settle with every input off (flip-flops take their first
// look at the clock here, so the first press is a real edge).
const START = { ticks: 4, text: 'start' };

// A pulse on a toggle: on for `on` ticks, then off for `off` ticks.
const press = (name, text, expect, on = 4, off = 4) => [
  { set: { [name]: 1 }, ticks: on, expect, text: `${text}: ${name} on` },
  { set: { [name]: 0 }, ticks: off, expect, text: `${text}: ${name} off` },
];

const ioFrom = (level, types) => Object.fromEntries(Object.entries(IO2[level]).map(([n, at]) => [n, [at, types[n] || 'lamp']]));

// Starter for "Bit reverser": four toggles already joined onto bus A, and a
// display on its own waiting for bus B.
function reverseStarter() {
  const g = new Grid();
  g.set(...IO2.reverse.Digit, { type: 'display' });
  for (let x = 0; x <= 8; x++) g.set(x, 0, { type: 'bus' });
  [1, 3, 5, 7].forEach((x, i) => {
    g.set(x, 1, { type: 'join', dir: 1, bit: 3 - i });
    g.set(x, 2, { type: 'trace' });
    g.set(x, 3, SW());
    g.set(x, 4, label(String(8 >> i), 'center'));
  });
  g.set(-3, 0, label('bus A'));
  g.set(15, -4, label('reversed'));
  g.set(-3, -7, label('Level 23 · show bus A on the display with its bits reversed'));
  return g;
}
const REVERSE_IN = [1, 3, 5, 7].map((x) => [x, 3]);
const reverse4 = (n) => ((n & 1) << 3) | ((n & 2) << 1) | ((n & 4) >> 1) | ((n & 8) >> 3);

// "Rising edge": Q must flash on for exactly one tick each time A turns on,
// and stay off otherwise.
function pulseCheck(grid) {
  const missing = findIO(grid, [['A (toggle)', IO2.pulse.A, 'switch'], ['Q (lamp)', IO2.pulse.Q, 'lamp']]);
  if (missing.length) return result([], missing);
  const g = cloneGrid(grid);
  const e = new Engine(g);
  e.build(0);
  const run = (a, ticks) => {
    g.get(...IO2.pulse.A).on = !!a;
    e.settle(0);
    let ons = 0;
    for (let t = 0; t < ticks; t++) {
      e.tick(0);
      if (e.isLit(...IO2.pulse.Q)) ons++;
    }
    return ons;
  };
  const details = [];
  details.push({ ok: run(0, 8) === 0, text: 'A off at the start: Q stays off' });
  for (let i = 1; i <= 3; i++) {
    const up = run(1, 10);
    details.push({ ok: up === 1, text: `A turns on (${i}): Q was on for ${up} tick${up === 1 ? '' : 's'}, want exactly 1` });
    const down = run(0, 10);
    details.push({ ok: down === 0, text: `A turns off (${i}): Q was on for ${down} ticks, want 0` });
  }
  return result(details);
}

// Watch a self-running board: the stable values (held two ticks or more) of
// `read()` over `ticks` ticks, after a warm-up.
function stableRun(e, ticks, read, warm = 0, minHeld = 2) {
  for (let t = 0; t < warm; t++) e.tick(0);
  const seen = [];
  let prev = null, held = 0;
  for (let t = 0; t < ticks; t++) {
    e.tick(0);
    const v = read();
    held = v === prev ? held + 1 : 1;
    prev = v;
    if (held === minHeld && v !== seen.at(-1)) seen.push(v);
  }
  return seen;
}

function trafficCheck(grid) {
  const lamps = [['Red', IO2.traffic.Red], ['Green', IO2.traffic.Green], ['Amber', IO2.traffic.Amber]];
  const missing = findIO(grid, lamps.map(([n, at]) => [`${n} (lamp)`, at, 'lamp']));
  if (missing.length) return result([], missing);
  const e = new Engine(cloneGrid(grid));
  e.build(0);
  const read = () => lamps.map(([, at]) => (e.isLit(...at) ? 1 : 0)).join('');
  const seen = stableRun(e, 300, read, 40);
  const names = { 100: 'red', '010': 'green', '001': 'amber' };
  const bad = seen.find((s) => !names[s]);
  const order = ['100', '010', '001'];
  let run = 0, best = 0;
  for (let i = 1; i < seen.length; i++) {
    run = names[seen[i]] && order[(order.indexOf(seen[i - 1]) + 1) % 3] === seen[i] ? run + 1 : 0;
    best = Math.max(best, run);
  }
  const shown = seen.slice(0, 8).map((s) => names[s] || `${s} (?)`).join(' → ') || '(nothing)';
  return result([
    { ok: !bad, text: bad ? `Lights showed ${bad}: exactly one lamp should be on at a time` : 'Exactly one lamp on at a time' },
    { ok: best >= 6, text: `Sequence: ${shown}${best >= 6 ? '' : ' (want red → green → amber, repeating)'}` },
  ]);
}

function upDownCheck(grid) {
  const { Down, Digit } = IO2.updown;
  const missing = findIO(grid, [['Down (toggle)', Down, 'switch'], ['Digit (display)', Digit, 'display']]);
  if (missing.length) return result([], missing);
  const g = cloneGrid(grid);
  const e = new Engine(g);
  e.build(0);
  const read = () => e.compAt(...Digit).value & 15;
  const runOf = (seen, step) => {
    let run = 0, best = 0;
    for (let i = 1; i < seen.length; i++) {
      run = seen[i] === (seen[i - 1] + step + 16) % 16 ? run + 1 : 0;
      best = Math.max(best, run);
    }
    return best;
  };
  g.get(...Down).on = false;
  // Each stage adds an XOR and a flip-flop, so ripple flickers last two
  // ticks; only values held for three count.
  const up = stableRun(e, 220, read, 20, 3);
  g.get(...Down).on = true;
  e.settle(0);
  const down = stableRun(e, 220, read, 6, 3);
  const hex = (s) => s.slice(0, 10).map((v) => v.toString(16).toUpperCase()).join(' ') || '(nothing)';
  return result([
    { ok: runOf(up, 1) >= 6, text: `Down off: ${hex(up)} (want counting up)` },
    { ok: runOf(down, -1) >= 6, text: `Down on: ${hex(down)} (want counting down)` },
  ]);
}

export const CHAPTER2 = [
  {
    id: 'echo',
    name: 'Echo',
    brief: 'Q copies A exactly three ticks later. No delay part, flip-flops or clocks.',
    hint: 'Every gate takes one tick. An AND (or OR) with just one wired input passes its input straight through.',
    learned: 'Gate delay adds up: a chain of N gates is a delay line of N ticks.',
    build: () => ioBoard({ A: IO2.echo.A }, { Q: IO2.echo.Q }, 'Level 16 · Q echoes A, three ticks late'),
    check: scripted({
      io: ioFrom('echo', { A: 'switch' }),
      steps: [
        { set: { A: 1 }, ticks: 2, expect: { Q: 0 }, text: 'A on, after 2 ticks' },
        { ticks: 1, expect: { Q: 1 }, text: 'A on, after 3 ticks' },
        { set: { A: 0 }, ticks: 2, expect: { Q: 1 }, text: 'A off, after 2 ticks' },
        { ticks: 1, expect: { Q: 0 }, text: 'A off, after 3 ticks' },
        { set: { A: 1 }, ticks: 3, expect: { Q: 1 }, text: 'A on again, after 3 ticks' },
      ],
      forbid: ['delay', 'dff', 'latch', 'clock'],
    }),
  },
  {
    id: 'pulse',
    name: 'Rising edge',
    brief: 'Each time A turns on, flash Q for exactly one tick. Q stays off the rest of the time.',
    hint: 'AND A with a NOT of A: the NOT answers a tick late, so for one tick both are on.',
    learned: 'Comparing a signal with a delayed copy of itself finds the moment it changes: an edge.',
    build: () => ioBoard({ A: IO2.pulse.A }, { Q: IO2.pulse.Q }, 'Level 17 · a one-tick flash when A turns on'),
    check: pulseCheck,
  },
  {
    id: 'toggle-ff',
    name: 'Flip on press',
    brief: 'Every time T turns on, Q flips: on, off, on, off…',
    hint: 'A D flip-flop with its own Q̄ fed back to D flips on every clock edge. Use T as the clock.',
    learned: 'A flip-flop fed its own inverse is a toggle: the basic cell of every counter.',
    build: () => ioBoard({ T: IO2.toggle.T }, { Q: IO2.toggle.Q }, 'Level 18 · a toggle flip-flop'),
    check: scripted({
      io: ioFrom('toggle', { T: 'switch' }),
      steps: [
        START,
        ...press('T', 'press 1', { Q: 1 }),
        ...press('T', 'press 2', { Q: 0 }),
        ...press('T', 'press 3', { Q: 1 }),
        ...press('T', 'press 4', { Q: 0 }),
      ],
    }),
  },
  {
    id: 'presses',
    name: 'Count the presses',
    brief: 'Q1 Q0 show how many times Press has turned on, in binary, wrapping after 3.',
    hint: 'Two toggle flip-flops. The second one is clocked by the first one\u2019s Q̄.',
    learned: 'Chain toggles and each one flips half as often: a ripple counter.',
    build: () => ioBoard({ Press: IO2.presses.Press }, { Q1: IO2.presses.Q1, Q0: IO2.presses.Q0 }, 'Level 19 · count presses in binary'),
    check: scripted({
      io: ioFrom('presses', { Press: 'switch' }),
      steps: [START, ...[1, 2, 3, 0, 1].flatMap((n, i) => press('Press', `press ${i + 1}`, { Q1: n >> 1, Q0: n & 1 }, 6, 6))],
    }),
  },
  {
    id: 'shift',
    name: 'Bucket brigade',
    brief: 'On each Clock press, L1 takes D and every other lamp takes the value of the lamp before it.',
    hint: 'Four D flip-flops in a row, all on the same clock line: each one\u2019s Q is the next one\u2019s D.',
    learned: 'Flip-flops on one clock all move together, so data marches along a shift register.',
    build: () => {
      const { D, Clock, ...lamps } = IO2.shift;
      return ioBoard({ D, Clock }, lamps, 'Level 20 · a 4-bit shift register');
    },
    check: scripted({
      io: ioFrom('shift', { D: 'switch', Clock: 'switch' }),
      steps: (() => {
        const bits = [1, 0, 1, 1, 0];
        const lamps = [0, 0, 0, 0];
        return bits.flatMap((d, i) => {
          lamps.unshift(d);
          lamps.pop();
          const expect = { L1: lamps[0], L2: lamps[1], L3: lamps[2], L4: lamps[3] };
          return [{ set: { D: d }, ticks: 3, text: `set D=${d}` }, ...press('Clock', `shift ${i + 1}`, expect)];
        });
      })(),
    }),
  },
  {
    id: 'slots',
    name: 'Two-slot memory',
    brief: 'When Write turns on, store D in the slot W picks: slot M0 if W is off, M1 if W is on. The other slot keeps its value.',
    hint: 'Two flip-flops sharing D. Clock M0 with Write AND NOT W, and M1 with Write AND W.',
    learned: 'Gating the clock with an address picks which register to write: a tiny register file.',
    build: () => {
      const { D, W, Write, M0, M1 } = IO2.slots;
      return ioBoard({ D, W, Write }, { M0, M1 }, 'Level 21 · write D into slot W');
    },
    check: scripted({
      io: ioFrom('slots', { D: 'switch', W: 'switch', Write: 'switch' }),
      steps: [
        { set: { D: 1, W: 0 }, ticks: 4, text: 'D=1, W=0' },
        ...press('Write', 'write slot 0', { M0: 1, M1: 0 }, 6, 6),
        { set: { D: 0, W: 1 }, ticks: 4, expect: { M0: 1, M1: 0 }, text: 'D=0, W=1, no write' },
        ...press('Write', 'write slot 1', { M0: 1, M1: 0 }, 6, 6),
        { set: { D: 1 }, ticks: 4, text: 'D=1' },
        ...press('Write', 'write slot 1 again', { M0: 1, M1: 1 }, 6, 6),
        { set: { D: 0, W: 0 }, ticks: 4, text: 'D=0, W=0' },
        ...press('Write', 'write slot 0 again', { M0: 0, M1: 1 }, 6, 6),
      ],
    }),
  },
  {
    id: 'hold',
    name: 'Hold that number',
    brief: 'When Load turns on, the display shows the number on the D toggles, and keeps it until the next Load.',
    hint: 'A 4-bit register (flip-flops on one Load line), then Joins onto a bus that reaches the display.',
    learned: 'Registers and buses together: store a number once, show it for as long as you like.',
    build: () => stripToIO(holdStarterSource(), 'Level 22 · store a number, show it on the digit'),
    check: scripted({
      io: ioFrom('hold', { Load: 'switch', D3: 'switch', D2: 'switch', D1: 'switch', D0: 'switch', Digit: 'display' }),
      steps: () => {
        const d = (n) => Object.fromEntries([3, 2, 1, 0].map((b) => [`D${b}`, (n >> b) & 1]));
        return [[9, 6], [14, 1], [5, 10]].flatMap(([n, other]) => [
          { set: d(n), ticks: 4, text: `set D=${n}` },
          ...press('Load', `load ${n}`, { Digit: n }, 6, 6),
          { set: d(other), ticks: 6, expect: { Digit: n }, text: `D changes to ${other}, no load` },
        ]);
      },
    }),
  },
  {
    id: 'reverse',
    name: 'Bit reverser',
    brief: 'Show the number on bus A on the display with its bits in reverse order (1000 shows as 0001).',
    hint: 'Split each bit off bus A and Join it onto a new bus at the mirrored bit (3 ↔ 0, 2 ↔ 1).',
    learned: 'Splits and Joins rewire buses: any bit can go anywhere.',
    build: reverseStarter,
    check: (grid) =>
      scripted({
        io: { Digit: [IO2.reverse.Digit, 'display'], ...Object.fromEntries(REVERSE_IN.map((at, i) => [`b${3 - i}`, [at, 'switch']])) },
        steps: Array.from({ length: 16 }, (_, n) => ({
          set: Object.fromEntries([3, 2, 1, 0].map((b) => [`b${b}`, (n >> b) & 1])),
          ticks: 8,
          expect: { Digit: reverse4(n) },
          text: `bus A = ${n.toString(2).padStart(4, '0')}`,
        })),
      })(grid),
  },
  {
    id: 'traffic',
    name: 'Traffic light',
    brief: 'Run the lights on your own: red, then green, then amber, then red again, with exactly one lamp on at a time.',
    hint: 'Three flip-flops in a ring on one clock. Feed the first one NOT (Q0 OR Q1) so it starts itself.',
    learned: 'A ring of flip-flops passing one "on" bit along is a sequencer: one-hot state machines.',
    build: () => {
      const { Red, Green, Amber } = IO2.traffic;
      const g = new Grid();
      for (const [name, at] of [['Red', Red], ['Green', Green], ['Amber', Amber]]) {
        g.set(...at, LAMP());
        g.set(at[0], at[1] + 2, label(name, 'center'));
      }
      g.set(0, -5, label('Level 24 · a traffic-light sequencer'));
      return g;
    },
    check: trafficCheck,
  },
  {
    id: 'updown',
    name: 'Up and down',
    brief: 'Make the display count by itself: up while Down is off, down while Down is on. Short flickers while the carry ripples are fine.',
    hint: 'A ripple counter where each next bit is clocked by Q̄ XOR Down: Q̄ counts up, Q counts down.',
    learned: 'One XOR per stage turns an up counter into an up/down counter.',
    build: () => {
      const g = new Grid();
      g.set(...IO2.updown.Down, SW());
      g.set(IO2.updown.Down[0] + 1, IO2.updown.Down[1], label('Down'));
      g.set(...IO2.updown.Digit, { type: 'display' });
      g.set(2, -4, label('Level 25 · a 4-bit up/down counter on the display'));
      return g;
    },
    check: upDownCheck,
  },
];

// The "Hold that number" starter: toggles, the Load toggle, labels and the
// display, in the same places as the reference register.
function holdStarterSource() {
  const g = new Grid();
  g.set(...IO2.hold.Load, SW());
  g.set(1, -4, label('load'));
  [3, 2, 1, 0].forEach((b, i) => {
    g.set(...IO2.hold[`D${b}`], SW());
    g.set(8, 4 * i, label(String(1 << b)));
  });
  g.set(...IO2.hold.Digit, { type: 'display' });
  return g;
}
