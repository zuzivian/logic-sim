// Grading helpers shared by the campaign chapters, challenges and
// player-made levels: starter boards, step-script grading, part rules.
import { Grid } from './grid.js';
import { Engine } from './engine.js';
import { cloneGrid, findIO, result, watch } from './challenges.js';

export const SW = () => ({ type: 'switch', on: false });
export const LAMP = () => ({ type: 'lamp' });
export const label = (text, align) => ({ type: 'label', text, ...(align ? { align } : {}) });
export const TYPE_NAME = { switch: 'toggle', lamp: 'lamp', display: 'display' };

// --- Generic pieces ----------------------------------------------------

// A starter board from named inputs and outputs: { name: [x, y] }.
export function ioBoard(inputs, outputs, title, extra = {}) {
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
  not: 'a NOT gate', and: 'an AND gate', or: 'an OR gate', xor: 'an XOR gate', nand: 'a NAND gate', reg: 'a register block', ram: 'a RAM block', rom: 'a ROM block', alu: 'an ALU block', mux: 'a mux block', const: 'a constant', nib: 'a nibble splitter', chip: 'a chip', pin: 'a pin', screen: 'a screen',
  latch: 'the SR latch part', dff: 'the flip-flop part', delay: 'a delay', clock: 'a clock',
  source: 'a spring', bridge: 'a bridge', bus: 'a bus', join: 'a join', split: 'a split',
};

export function forbidden(grid, types) {
  const found = new Set();
  for (const c of grid.cells.values()) if (types.includes(c.type)) found.add(c.type);
  return [...found].map((t) => `This level doesn't allow ${PART_NAME[t] || t}. Build it from other parts.`);
}

// Run a script of steps on one engine, in order (state carries over, so
// this grades memory as well as logic). io: { name: { at: [x, y], type } }.
// steps: [{ set: { name: 0|1 }, ticks, expect: { name: value }, text }].
export function runScript(grid, io, steps) {
  const g = cloneGrid(grid);
  const e = new Engine(g);
  e.build(0);
  // Power: how many times a part's output flips during the test run.
  let flips = 0;
  const outs = () => [...e.comps.values()].map((st) => st.out ?? st.q ?? st.value ?? 0);
  const tick = e.tick.bind(e);
  e.tick = (now) => {
    const before = outs();
    tick(now);
    const after = outs();
    for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) flips++;
  };
  const read = ({ at: [x, y], type }) => (type === 'display' ? e.compAt(x, y).value & 15 : e.isLit(x, y) ? 1 : 0);
  return steps.map(({ set = {}, ticks = 12, expect = {}, text }) => {
    for (const [name, v] of Object.entries(set)) g.get(...io[name].at).on = !!v;
    e.settle(0);
    const names = Object.keys(expect);
    const want = names.map((n) => expect[n]);
    const { ok, latency } = watch(e, ticks, () => names.every((n, i) => read(io[n]) === want[i]));
    const got = names.map((n) => read(io[n]));
    const show = (vals) => names.map((n, i) => `${n}=${vals[i]}`).join(' ');
    const d = { ok, text: `${text}: got ${show(got)}${ok ? '' : `, want ${show(want)}`}`, power: flips };
    flips = 0;
    if (names.length) d.latency = latency;
    return d;
  });
}

// A level graded by a script. ioSpec: { name: [[x, y], type] }.
// check.forbid lists the parts it bans, so the toolbar can leave them out.
export function scripted({ io: ioSpec, steps, forbid = [] }) {
  return Object.assign((grid) => {
    const io = Object.fromEntries(Object.entries(ioSpec).map(([n, [at, type]]) => [n, { at, type }]));
    const missing = findIO(grid, Object.entries(ioSpec).map(([n, [at, type]]) => [`${n} (${TYPE_NAME[type]})`, at, type]));
    if (missing.length) return result([], missing);
    return result(runScript(grid, io, typeof steps === 'function' ? steps() : steps), forbidden(grid, forbid));
  }, { forbid });
}

// Every combination of the named inputs, expecting fn(inputs) -> outputs.
export function truthTable(names, fn, ticks = 12) {
  const steps = [];
  for (let n = 0; n < 1 << names.length; n++) {
    const set = Object.fromEntries(names.map((name, i) => [name, (n >> (names.length - 1 - i)) & 1]));
    steps.push({ set, ticks, expect: fn(set), text: names.map((k) => `${k}=${set[k]}`).join(' ') });
  }
  return steps;
}

