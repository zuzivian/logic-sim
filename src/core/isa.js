// LM-8: Sparkloom's own tiny teaching instruction set (a made-up design).
//
// One byte per instruction: the high nibble is the opcode, the low nibble
// its argument (an address 0-15 or a 4-bit number). One 8-bit accumulator A,
// a 4-bit program counter, 16 words of program ROM and 16 words of data RAM.
//
//   0 NOP          do nothing
//   1 LDI n        A = n
//   2 LDA a        A = RAM[a]
//   3 STA a        RAM[a] = A
//   4 ADD a        A = A + RAM[a]
//   5 SUB a        A = A - RAM[a]
//   6 AND a        A = A & RAM[a]
//   7 ADDI n       A = A + n
//   8 JMP a        PC = a
//   9 JZ a         if A == 0, PC = a
//   A OUT          show A on the output
// There's no halt: a program stops with `JMP` to itself (`HALT` assembles to that).
//
// Each opcode maps to a control word (what the decoder ROM holds):
//   bit 0 LOAD_A  bit 1 STORE  bit 2 MEM (operand comes from RAM)
//   bit 3 JUMP    bit 4 JUMP_IF_ZERO  bit 5 OUT
//   bits 6-7 ALU op: 0 pass B, 1 add, 2 subtract, 3 and

export const OPS = ['NOP', 'LDI', 'LDA', 'STA', 'ADD', 'SUB', 'AND', 'ADDI', 'JMP', 'JZ', 'OUT'];
const TAKES_ARG = new Set(['LDI', 'LDA', 'STA', 'ADD', 'SUB', 'AND', 'ADDI', 'JMP', 'JZ']);

export const CTRL = { LOAD_A: 1, STORE: 2, MEM: 4, JUMP: 8, JZ: 16, OUT: 32 };
export const ALU = { PASS: 0, ADD: 1, SUB: 2, AND: 3 };
const alu = (op) => op << 6;
export const CONTROL = [
  0, // NOP
  CTRL.LOAD_A | alu(ALU.PASS), // LDI
  CTRL.LOAD_A | CTRL.MEM | alu(ALU.PASS), // LDA
  CTRL.STORE | CTRL.MEM, // STA
  CTRL.LOAD_A | CTRL.MEM | alu(ALU.ADD), // ADD
  CTRL.LOAD_A | CTRL.MEM | alu(ALU.SUB), // SUB
  CTRL.LOAD_A | CTRL.MEM | alu(ALU.AND), // AND
  CTRL.LOAD_A | alu(ALU.ADD), // ADDI
  CTRL.JUMP, // JMP
  CTRL.JZ, // JZ
  CTRL.OUT, // OUT
  0, 0, 0, 0, 0,
];

export const aluOp = (op, a, b) => [b, a + b, a - b, a & b][op & 3] & 255;

// Assemble source text into 16 bytes. Supports labels ("loop:"), comments
// (";" or "#"), decimal or 0x hex numbers, and "DB n" for a raw byte.
export function assemble(src) {
  const lines = String(src).split('\n').map((l) => l.replace(/[;#].*$/, '').trim());
  const labels = {};
  let pc = 0;
  const items = [];
  lines.forEach((line, i) => {
    let rest = line;
    const m = /^([A-Za-z_]\w*):\s*(.*)$/.exec(rest);
    if (m) {
      labels[m[1].toLowerCase()] = pc;
      rest = m[2];
    }
    if (!rest) return;
    items.push({ text: rest, line: i + 1, at: pc });
    pc++;
  });
  if (pc > 16) throw new Error(`program is ${pc} words; the ROM holds 16`);
  const num = (s, line) => {
    const k = s.toLowerCase();
    if (k in labels) return labels[k];
    const v = /^0x[0-9a-f]+$/i.test(s) ? parseInt(s, 16) : /^-?\d+$/.test(s) ? parseInt(s, 10) : NaN;
    if (Number.isNaN(v)) throw new Error(`line ${line}: "${s}" is not a number or label`);
    return v;
  };
  const out = new Array(16).fill(0);
  for (const { text, line, at } of items) {
    const [mn, arg, extra] = text.split(/[\s,]+/);
    const op = mn.toUpperCase();
    if (extra !== undefined) throw new Error(`line ${line}: too many operands`);
    if (op === 'DB') {
      out[at] = num(arg ?? '', line) & 255;
      continue;
    }
    if (op === 'HALT') {
      out[at] = (8 << 4) | at;
      continue;
    }
    const code = OPS.indexOf(op);
    if (code < 0) throw new Error(`line ${line}: unknown instruction ${mn}`);
    if (TAKES_ARG.has(op)) {
      if (arg === undefined) throw new Error(`line ${line}: ${op} needs an operand`);
      const v = num(arg, line);
      if (v < 0 || v > 15) throw new Error(`line ${line}: ${op} operand must be 0-15`);
      out[at] = (code << 4) | v;
    } else {
      if (arg !== undefined) throw new Error(`line ${line}: ${op} takes no operand`);
      out[at] = code << 4;
    }
  }
  return out;
}

export function disassemble(bytes) {
  return Array.from({ length: 16 }, (_, i) => {
    const b = (bytes[i] | 0) & 255, op = b >> 4, arg = b & 15;
    if (op === 8 && arg === i) return 'HALT';
    const name = OPS[op];
    if (!name) return `DB 0x${b.toString(16).padStart(2, '0')}`;
    return TAKES_ARG.has(name) ? `${name} ${arg}` : b & 15 ? `DB 0x${b.toString(16).padStart(2, '0')}` : name;
  });
}

// Reference interpreter: runs `steps` instructions and returns what OUT showed.
export function run(program, { ram = [], steps = 64 } = {}) {
  const mem = Array.from({ length: 16 }, (_, i) => ram[i] | 0);
  let a = 0, pc = 0;
  const outs = [];
  for (let s = 0; s < steps; s++) {
    const b = program[pc] | 0, op = b >> 4, arg = b & 15;
    const c = CONTROL[op] | 0;
    const operand = c & CTRL.MEM ? mem[arg] : arg;
    let next = (pc + 1) & 15;
    if (c & CTRL.STORE) mem[arg] = a;
    if (c & CTRL.JUMP || (c & CTRL.JZ && a === 0)) next = arg;
    if (c & CTRL.OUT) outs.push(a);
    if (c & CTRL.LOAD_A) a = aluOp(c >> 6, a, operand);
    pc = next;
  }
  return { a, pc, ram: mem, outs };
}

// What a single-cycle LM-8 shows on its output register after each clock:
// the last value OUT showed (low 4 bits), starting from 0.
export function outputTrace(program, cycles) {
  const mem = new Array(16).fill(0);
  let a = 0, pc = 0, last = 0;
  const trace = [];
  for (let s = 0; s < cycles; s++) {
    const b = program[pc] | 0, op = b >> 4, arg = b & 15;
    const c = CONTROL[op] | 0;
    const operand = c & CTRL.MEM ? mem[arg] : arg;
    let next = (pc + 1) & 15;
    if (c & CTRL.STORE) mem[arg] = a;
    if (c & CTRL.JUMP || (c & CTRL.JZ && (a & 15) === 0)) next = arg;
    if (c & CTRL.OUT) last = a & 15;
    if (c & CTRL.LOAD_A) a = aluOp(c >> 6, a, operand);
    pc = next;
    trace.push(last);
  }
  return trace;
}
