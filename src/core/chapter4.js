// Campaign chapter 4: the CPU tier, part 1. The pieces of an LM-8 processor
// (see isa.js): a program counter, the instruction decoder, and the
// accumulator datapath. The next chapter puts them together.
import { Grid } from './grid.js';
import { SW, LAMP, label, scripted } from './grading.js';
import { CONTROL, CTRL, aluOp } from './isa.js';

const BUS = () => ({ type: 'bus' });
const T = () => ({ type: 'trace' });

export const IO4 = {};

function pcStarter() {
  const g = new Grid();
  g.set(4, -3, SW());
  g.set(5, -3, label('Clock'));
  g.set(7, 0, BUS());
  g.set(8, 0, { type: 'display' });
  g.set(0, -5, label('Level 30 · a program counter'));
  IO4.pc = { clock: [4, -3], digit: [8, 0] };
  return g;
}

const SIGNALS = [['LOAD_A', CTRL.LOAD_A], ['STORE', CTRL.STORE], ['MEM', CTRL.MEM], ['JUMP', CTRL.JUMP], ['JZ', CTRL.JZ], ['OUT', CTRL.OUT]];

function decoderStarter() {
  const g = new Grid();
  for (let x = 0; x <= 6; x++) g.set(x, 0, BUS());
  const ops = [];
  [0, 2, 4, 6].forEach((x, i) => {
    const bit = 3 - i;
    g.set(x, 1, { type: 'join', dir: 1, bit });
    g.set(x, 2, T());
    g.set(x, 3, SW());
    g.set(x, 4, label(`op${1 << bit}`, 'center'));
    ops.push([x, 3]);
  });
  const lamps = {};
  for (let x = 8; x <= 19; x++) g.set(x, 0, BUS());
  SIGNALS.forEach(([name, mask], i) => {
    const x = 9 + i * 2;
    g.set(x, 1, { type: 'split', dir: 1, bit: Math.log2(mask) });
    g.set(x, 2, T());
    g.set(x, 3, LAMP());
    g.set(x, 4 + (i % 2), label(name, 'center'));
    lamps[name] = [x, 3];
  });
  g.set(0, -3, label('Level 31 · decode an opcode into control lines'));
  IO4.decoder = { ops, lamps };
  return g;
}

function datapathStarter() {
  const g = new Grid();
  // B: four toggles on a bus coming down into (7, -1)
  for (let y = -9; y <= -1; y++) g.set(7, y, BUS());
  const b = [];
  [-8, -6, -4, -2].forEach((y, i) => {
    const bit = 3 - i;
    g.set(8, y, { type: 'join', dir: 0, bit });
    g.set(9, y, T());
    g.set(10, y, SW());
    g.set(11, y, label(`B${1 << bit}`));
    b.push([10, y]);
  });
  // ALU operation: two toggles on a short bus going up into (7, 1)
  for (let y = 1; y <= 3; y++) g.set(7, y, BUS());
  const op = [];
  [[1, 1], [3, 0]].forEach(([y, bit]) => {
    g.set(6, y, { type: 'join', dir: 2, bit });
    g.set(5, y, T());
    g.set(4, y, SW());
    g.set(3, y, label(`op${1 << bit}`));
    op.push([4, y]);
  });
  g.set(12, -4, SW());
  g.set(13, -4, label('Load'));
  g.set(13, 0, BUS());
  g.set(14, 0, { type: 'display' });
  g.set(0, -11, label('Level 32 · the accumulator datapath'));
  IO4.datapath = { b, op, load: [12, -4], digit: [14, 0] };
  return g;
}

const STARTERS = { pc: pcStarter, decoder: decoderStarter, datapath: datapathStarter };
for (const make of Object.values(STARTERS)) make();
const fresh = (id) => () => STARTERS[id]();
const word = (names, n) => Object.fromEntries(names.map((name, i) => [name, (n >> (names.length - 1 - i)) & 1]));

export const CHAPTER4 = [
  {
    id: 'pc4',
    name: 'Program counter',
    learned: 'A program counter is a register that feeds itself plus one: every clock, the next address.',
    brief: 'Each time Clock goes on, the display counts up by one: 1, 2, 3 … wrapping past 15 back to 0.',
    hint: 'A Register, an ALU set to add (a Constant 1 on its operation side) and a Constant 1 as its B input. Feed the register back into the ALU.',
    build: fresh('pc'),
    check: scripted({
      io: { Clock: [IO4.pc.clock, 'switch'], Digit: [IO4.pc.digit, 'display'] },
      steps: () => {
        const steps = [{ ticks: 6, text: 'start', expect: { Digit: 0 } }];
        for (let k = 1; k <= 18; k++) {
          steps.push({ set: { Clock: 1 }, ticks: 6, expect: { Digit: k & 15 }, text: `clock ${k}` });
          steps.push({ set: { Clock: 0 }, ticks: 4, expect: { Digit: k & 15 }, text: `clock ${k} off` });
        }
        return steps;
      },
    }),
  },
  {
    id: 'decoder',
    name: 'Instruction decoder',
    learned: 'A decoder ROM turns each opcode into the control lines that steer the rest of the CPU: microcode in miniature.',
    brief: 'For each LM-8 opcode on the toggles, light the control lines it needs (see the LM-8 sheet in the hint). Unused opcodes light nothing.',
    hint: 'One ROM does it. Its words, for opcodes 0 to A: 00 01 05 06 45 85 C5 41 08 10 20, then zeros. Bits: LOAD_A 1, STORE 2, MEM 4, JUMP 8, JZ 16, OUT 32.',
    build: fresh('decoder'),
    check: scripted({
      io: {
        ...Object.fromEntries(IO4.decoder.ops.map((c, i) => [`o${3 - i}`, [c, 'switch']])),
        ...Object.fromEntries(Object.entries(IO4.decoder.lamps).map(([n, c]) => [n, [c, 'lamp']])),
      },
      steps: () =>
        Array.from({ length: 16 }, (_, op) => ({
          set: word(['o3', 'o2', 'o1', 'o0'], op),
          ticks: 6,
          expect: Object.fromEntries(SIGNALS.map(([n, m]) => [n, CONTROL[op] & m ? 1 : 0])),
          text: `opcode ${op.toString(16).toUpperCase()}`,
        })),
    }),
  },
  {
    id: 'datapath',
    name: 'Accumulator datapath',
    learned: 'The datapath is where numbers flow: the accumulator feeds the ALU, the ALU feeds the accumulator, one load at a time.',
    brief: 'Each time Load goes on, A becomes (A op B), where op is 0 pass B, 1 add, 2 subtract, 3 and. The display shows A.',
    hint: 'ALU: A bus at the back, B on the left, op on the right. Its result into a Register clocked by Load, whose output feeds the display and loops round to the ALU back.',
    build: fresh('datapath'),
    check: scripted({
      io: {
        ...Object.fromEntries(IO4.datapath.b.map((c, i) => [`b${3 - i}`, [c, 'switch']])),
        op1: [IO4.datapath.op[0], 'switch'],
        op0: [IO4.datapath.op[1], 'switch'],
        Load: [IO4.datapath.load, 'switch'],
        Digit: [IO4.datapath.digit, 'display'],
      },
      steps: () => {
        const steps = [{ ticks: 8, text: 'start', expect: { Digit: 0 } }];
        let a = 0;
        for (const [op, b] of [[0, 5], [1, 3], [2, 2], [3, 3], [1, 15], [2, 9], [0, 12], [3, 10]]) {
          a = aluOp(op, a, b);
          steps.push({ set: { ...word(['op1', 'op0'], op), ...word(['b3', 'b2', 'b1', 'b0'], b) }, ticks: 6, text: `op ${op}, B ${b}` });
          steps.push({ set: { Load: 1 }, ticks: 8, expect: { Digit: a & 15 }, text: `load: A = ${a & 15}` });
          steps.push({ set: { Load: 0 }, ticks: 4, expect: { Digit: a & 15 }, text: 'load off' });
        }
        return steps;
      },
    }),
  },
];
