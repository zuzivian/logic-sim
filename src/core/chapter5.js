// Campaign chapter 5: the whole LM-8 CPU. The customer ships a program
// cartridge (a ROM) and a clock; you build a single-cycle processor that
// runs it. The check also runs two hidden test programs on your design.
import { Grid } from './grid.js';
import { SW, label, scripted } from './grading.js';
import { cloneGrid, result } from './challenges.js';
import { assemble, outputTrace } from './isa.js';

export const CPU_IO = { clock: [0, 10], prog: [12, 4], out: [27, 20] };

export const CUSTOMER_PROGRAM = `; Orbit Arcade boot test: count down from 3
      LDI 3
loop: OUT
      JZ done
      ADDI 15     ; adding 15 is subtracting 1, in 4 bits
      JMP loop
done: HALT`;

export const HIDDEN_PROGRAMS = [
  `; Fibonacci in RAM
      LDI 1
      STA 0
      STA 1
loop: LDA 0
      ADD 1
      STA 2
      LDA 1
      STA 0
      LDA 2
      STA 1
      OUT
      JMP loop`,
  `; memory and ALU
      LDI 7
      STA 4
      LDI 2
      ADD 4
      OUT
      AND 4
      OUT
      STA 9
      LDI 0
      LDA 9
      ADDI 5
      OUT
      SUB 4
      OUT
      HALT`,
];

function cpuStarter() {
  const g = new Grid();
  g.set(...CPU_IO.clock, SW());
  g.set(CPU_IO.clock[0], CPU_IO.clock[1] + 1, label('Clock'));
  g.set(...CPU_IO.prog, { type: 'rom', dir: 0, data: assemble(CUSTOMER_PROGRAM) });
  g.set(CPU_IO.prog[0] - 1, CPU_IO.prog[1] - 2, label('Program cartridge'));
  g.set(...CPU_IO.out, { type: 'display' });
  g.set(CPU_IO.out[0] + 1, CPU_IO.out[1], label('OUT'));
  g.set(0, 0, label('Level 33 · a whole LM-8 CPU'));
  return g;
}

const CYCLES = 40;
const HALF = 10; // ticks per clock half: room for the longest path to settle
const io = { Clock: [CPU_IO.clock, 'switch'], Out: [CPU_IO.out, 'display'] };
const stepsFor = (program, name) => {
  const trace = outputTrace(program, CYCLES);
  const steps = [{ ticks: 12, text: `${name}: power on`, expect: { Out: 0 } }];
  trace.forEach((v, k) => {
    steps.push({ set: { Clock: 1 }, ticks: HALF, expect: { Out: v }, text: `${name}: clock ${k + 1}` });
    steps.push({ set: { Clock: 0 }, ticks: HALF, expect: { Out: v }, text: `${name}: clock ${k + 1} low` });
  });
  return steps;
};

// Run every program on a copy of the design with that program in the cartridge.
function checkCPU(grid) {
  const programs = [['boot test', assemble(CUSTOMER_PROGRAM)], ...HIDDEN_PROGRAMS.map((p, i) => [`hidden test ${i + 1}`, assemble(p)])];
  const details = [];
  let ticks, power = 0;
  for (const [name, program] of programs) {
    const g = cloneGrid(grid);
    const rom = g.get(...CPU_IO.prog);
    if (!rom || rom.type !== 'rom') return result([], ['The program cartridge ROM is missing.']);
    g.set(...CPU_IO.prog, { ...rom, data: program });
    const r = scripted({ io, steps: stepsFor(program, name) })(g);
    // one line per program unless something failed
    const bad = r.details.filter((d) => !d.ok);
    details.push(...(bad.length ? bad.slice(0, 3) : [{ ok: true, text: `${name}: all ${r.details.length} clock checks pass`, latency: r.ticks }]));
    ticks = Math.max(ticks ?? 0, r.ticks ?? 0);
    power += r.power ?? 0;
  }
  const r = result(details);
  r.power = power;
  return r;
}

export const CHAPTER5 = [
  {
    id: 'cpu8',
    name: 'A whole CPU',
    learned: 'A CPU is the parts you have built, wired into a loop: fetch the instruction at PC, decode it, do it, step PC. Every clock.',
    brief: 'Orbit Arcade sends a program cartridge. Build a single-cycle LM-8 that runs it: one instruction per Clock pulse, OUT shown on the display. Two hidden test programs will be run on your design too.',
    hint: 'PC register → program ROM → nibble splitter (opcode, argument). Opcode → a control ROM (split into LOAD_A, STORE, MEM, JUMP, JZ, OUT) and an ALU-op ROM. ARG or RAM[ARG] (a mux on MEM) into the ALU with A. A register loads on Clock when LOAD_A; the OUT register when OUT. Next PC: PC+1, or ARG on JUMP, or on JZ when A is 0 (a ROM on A makes the zero flag). Write RAM only while Clock is low.',
    build: cpuStarter,
    check: checkCPU,
  },
];
