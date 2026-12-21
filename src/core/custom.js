// Player-made levels. A level spec is plain data, so it can travel in a
// link (#l=...) and needs no server:
//
//   { v: 1, name, brief, hint,
//     inputs:  [[name, x, y], ...]      toggles on the starter board
//     outputs: [[name, x, y], ...]      lamps or displays on the starter board
//     goal: { table: [[out0, out1, ...], ...] }       one row per input combination
//        or { steps: [{ set: {A: 1}, ticks, expect: {Q: 0} }, ...] }   run in order
//     forbid: ['xor', ...],
//     starter: <board data from serialize.js> }
import { Engine, TYPES, clampInt } from './engine.js';
import { boardToData, dataToBoard } from './serialize.js';
import { cloneGrid } from './challenges.js';
import { scripted } from './campaign.js';

export const MAX_INPUTS = 6;
export const MAX_OUTPUTS = 6;
export const MAX_STEPS = 64;
const FORBIDDABLE = ['not', 'and', 'or', 'xor', 'nand', 'reg', 'ram', 'rom', 'alu', 'mux', 'const', 'nib', 'busbridge', 'xover', 'latch', 'dff', 'delay', 'clock', 'source', 'bridge', 'bus', 'join', 'split'];
export { FORBIDDABLE };

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const name = (v, i, prefix) => str(v, 8).replace(/[^\w ]/g, '').trim() || `${prefix}${i + 1}`;

// Find the board's toggles and lamps/displays, in reading order, with default
// names (A, B, C... and Q, R, S...).
export function detectIO(grid) {
  const pick = (types) =>
    [...grid.cells]
      .filter(([, c]) => types.includes(c.type))
      .map(([k]) => k.split(',').map(Number))
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const ins = pick(['switch']).slice(0, MAX_INPUTS);
  const outs = pick(['lamp', 'display']).slice(0, MAX_OUTPUTS);
  return {
    inputs: ins.map(([x, y], i) => [String.fromCharCode(65 + i), x, y]),
    outputs: outs.map(([x, y], i) => [String.fromCharCode(81 + i), x, y]),
  };
}

// The starter: either the board as is, or only its toggles, lamps, displays
// and labels (so the solver builds the logic).
export function starterFrom(grid, keepLogic = false) {
  if (keepLogic) return boardToData(grid);
  const g = cloneGrid(grid);
  for (const [k, c] of g.cells) {
    if (!['switch', 'lamp', 'display', 'label'].includes(c.type)) g.cells.delete(k);
    else if (c.type === 'switch') g.cells.set(k, { ...c, on: false });
  }
  g.version++;
  return boardToData(g);
}

// Clean up a spec from anywhere (a link may be hand-edited).
export function sanitizeSpec(raw) {
  if (!raw || raw.v !== 1) throw new Error('not a Sparkloom level');
  const coord = (e) => Array.isArray(e) && Number.isInteger(e[1]) && Number.isInteger(e[2]);
  const inputs = (Array.isArray(raw.inputs) ? raw.inputs : []).filter(coord).slice(0, MAX_INPUTS).map((e, i) => [name(e[0], i, 'In'), e[1], e[2]]);
  const outputs = (Array.isArray(raw.outputs) ? raw.outputs : []).filter(coord).slice(0, MAX_OUTPUTS).map((e, i) => [name(e[0], i, 'Out'), e[1], e[2]]);
  const val = (v) => clampInt(v, 0, 15);
  let goal;
  if (raw.goal && Array.isArray(raw.goal.table)) {
    const rows = 1 << inputs.length;
    goal = { table: Array.from({ length: rows }, (_, r) => outputs.map((_, o) => val(raw.goal.table[r]?.[o] ?? 0))) };
  } else if (raw.goal && Array.isArray(raw.goal.steps)) {
    const ins = new Set(inputs.map((e) => e[0]));
    const outs = new Set(outputs.map((e) => e[0]));
    const keep = (obj, names) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => names.has(k)).map(([k, v]) => [k, val(v)]));
    goal = {
      steps: raw.goal.steps.slice(0, MAX_STEPS).map((s) => ({
        set: keep(s && s.set, ins),
        ticks: clampInt(s && s.ticks, 1, 64),
        expect: keep(s && s.expect, outs),
      })),
    };
  } else {
    throw new Error('level has no goal');
  }
  return {
    v: 1,
    name: str(raw.name, 60) || 'Custom level',
    brief: str(raw.brief, 300),
    hint: str(raw.hint, 300),
    inputs,
    outputs,
    goal,
    forbid: (Array.isArray(raw.forbid) ? raw.forbid : []).filter((t) => FORBIDDABLE.includes(t)),
    starter: dataToBoard(raw.starter).grid && raw.starter, // throws if the starter is not a board
  };
}

const outType = (grid, x, y) => (grid.get(x, y)?.type === 'display' ? 'display' : 'lamp');

// Steps a grader runs for a spec, against the starter's output types.
function stepsFor(spec, grid) {
  if (spec.goal.table) {
    const n = spec.inputs.length;
    return spec.goal.table.map((row, r) => {
      const set = Object.fromEntries(spec.inputs.map(([nm], i) => [nm, (r >> (n - 1 - i)) & 1]));
      const expect = Object.fromEntries(spec.outputs.map(([nm], o) => [nm, row[o]]));
      return { set, ticks: 16, expect, text: spec.inputs.map(([nm], i) => `${nm}=${set[nm]}`).join(' ') || 'start' };
    });
  }
  return spec.goal.steps.map((s, i) => ({
    ...s,
    text: `step ${i + 1}${Object.keys(s.set).length ? ` (${Object.entries(s.set).map(([k, v]) => `${k}=${v}`).join(' ')})` : ''}`,
  }));
}

// A level object with the same interface as campaign levels.
export function customLevel(rawSpec) {
  const spec = sanitizeSpec(rawSpec);
  const starter = () => dataToBoard(spec.starter).grid;
  const typeGrid = starter();
  const io = {};
  for (const [nm, x, y] of spec.inputs) io[nm] = [[x, y], 'switch'];
  for (const [nm, x, y] of spec.outputs) io[nm] = [[x, y], outType(typeGrid, x, y)];
  const check = scripted({ io, steps: () => stepsFor(spec, typeGrid), forbid: spec.forbid });
  return {
    id: 'custom',
    custom: true,
    spec,
    name: spec.name,
    brief: spec.brief || 'Make the outputs match the goal.',
    hint: spec.hint || 'No hint for this one. Good luck!',
    build: starter,
    check,
    // For the card: show a table goal to the player.
    ...(spec.goal.table
      ? { inputs: spec.inputs.map((i) => i[0]), outputNames: spec.outputs.map((o) => o[0]), table: spec.goal.table }
      : {}),
  };
}

// Fill a spec's expected outputs by running the author's own board.
export function recordFrom(grid, spec) {
  const g = cloneGrid(grid);
  const e = new Engine(g);
  e.build(0);
  const read = ([, x, y]) => {
    const c = g.get(x, y);
    if (!c) return 0;
    return c.type === 'display' ? (e.compAt(x, y).value | 0) & 15 : e.isLit(x, y) ? 1 : 0;
  };
  const setIn = (nm, v) => {
    const inp = spec.inputs.find((i) => i[0] === nm);
    const c = inp && g.get(inp[1], inp[2]);
    if (c && c.type === 'switch') c.on = !!v;
  };
  const run = (ticks) => {
    e.settle(0);
    for (let t = 0; t < ticks; t++) e.tick(0);
  };
  if (spec.goal.table) {
    const n = spec.inputs.length;
    const table = Array.from({ length: 1 << n }, (_, r) => {
      spec.inputs.forEach(([nm], i) => setIn(nm, (r >> (n - 1 - i)) & 1));
      run(16);
      return spec.outputs.map(read);
    });
    return { ...spec, goal: { table } };
  }
  const steps = spec.goal.steps.map((s) => {
    for (const [nm, v] of Object.entries(s.set)) setIn(nm, v);
    run(s.ticks);
    return { ...s, expect: Object.fromEntries(spec.outputs.map((o) => [o[0], read(o)])) };
  });
  return { ...spec, goal: { steps } };
}

export { TYPES };
