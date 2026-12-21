// Puzzle of the day: each local date seeds a small truth table to build.
// Everything is generated on the device: no server, nothing to fetch.
import { Grid } from './grid.js';
import { Engine } from './engine.js';
import { cloneGrid, findIO, result, watch } from './challenges.js';

const NAMES = ['A', 'B', 'C'];
const INPUT_AT = [[0, 0], [0, 4], [0, 8]];
export const DAILY_OUT = [14, 4];

// Parts that count towards the score (wiring, toggles, lamps and labels don't).
const LOGIC = new Set(['not', 'and', 'or', 'xor', 'nand', 'reg', 'ram', 'rom', 'alu', 'mux', 'nib', 'chip', 'latch', 'dff', 'delay', 'clock', 'source', 'join', 'split']);

// Small, fast, seedable PRNG (mulberry32) and a string hash to seed it.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// A truth table is an array of 0/1, one per input combination, with row r
// meaning A = bit (n-1) of r ... last input = bit 0.
function trivial(table, n) {
  const ones = table.filter(Boolean).length;
  if (ones === 0 || ones === table.length) return true; // constant
  for (let i = 0; i < n; i++) {
    const bit = (r) => (r >> (n - 1 - i)) & 1;
    if (table.every((v, r) => v === bit(r)) || table.every((v, r) => v === 1 - bit(r))) return true; // a wire or a NOT
  }
  return false;
}

export function tableFor(date) {
  const rand = mulberry32(hash(`sparkloom-daily-${date}`));
  const n = rand() < 0.3 ? 2 : 3;
  let table;
  do {
    table = Array.from({ length: 1 << n }, () => (rand() < 0.5 ? 1 : 0));
  } while (trivial(table, n));
  return { n, table };
}

const pretty = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
};

// Par: the smallest formula for the table using 2-input AND / OR / XOR and
// NOT (no wire sharing), found by relaxing costs over all 2^(2^n) functions.
// Three-input gates or shared wires can beat it, which is the fun part.
export function parFor(n, table) {
  const size = 1 << n;
  const full = (1 << size) - 1;
  const cost = new Array(1 << size).fill(Infinity);
  for (let i = 0; i < n; i++) {
    let f = 0;
    for (let r = 0; r < size; r++) if ((r >> (n - 1 - i)) & 1) f |= 1 << r;
    cost[f] = 0;
  }
  for (let changed = true; changed; ) {
    changed = false;
    const known = [];
    for (let f = 0; f <= full; f++) if (cost[f] < Infinity) known.push(f);
    const relax = (f, c) => {
      if (c < cost[f]) {
        cost[f] = c;
        changed = true;
      }
    };
    for (const a of known) {
      relax(~a & full, cost[a] + 1);
      for (const b of known) {
        const c = cost[a] + cost[b] + 1;
        relax(a & b, c);
        relax(a | b, c);
        relax(a ^ b, c);
      }
    }
  }
  let target = 0;
  table.forEach((v, r) => v && (target |= 1 << r));
  return cost[target];
}

export const logicCount = (grid) => [...grid.cells.values()].filter((c) => LOGIC.has(c.type)).length;

// A level-shaped object (same interface as campaign levels) for a date, or
// for an explicit table (used by tests).
export function dailyPuzzle(date = localDate(), override) {
  const { n, table } = override || tableFor(date);
  const par = parFor(n, table);
  const inputs = NAMES.slice(0, n);
  const io = inputs.map((name, i) => [name, INPUT_AT[i], 'switch']);
  return {
    id: `daily-${date}`,
    daily: true,
    date,
    number: null,
    name: `Puzzle of the day · ${pretty(date)}`,
    brief: `Make Q match this table for every combination of ${inputs.join(', ')}, in ${par} gate${par === 1 ? '' : 's'} or fewer.`,
    hint: 'Pick the rows where Q is on. Each is an AND of the inputs (or their NOTs); OR those together. Then look for a shortcut: XOR often hides in there.',
    inputs,
    table,
    par,
    build() {
      const g = new Grid();
      inputs.forEach((name, i) => {
        g.set(...INPUT_AT[i], { type: 'switch', on: false });
        g.set(INPUT_AT[i][0] - 2, INPUT_AT[i][1], { type: 'label', text: name });
      });
      g.set(...DAILY_OUT, { type: 'lamp' });
      g.set(DAILY_OUT[0] + 2, DAILY_OUT[1], { type: 'label', text: 'Q' });
      g.set(-2, -3, { type: 'label', text: `Puzzle of the day · ${date}` });
      return g;
    },
    check(grid) {
      const missing = findIO(grid, [...io.map(([nm, at, t]) => [`${nm} (toggle)`, at, t]), ['Q (lamp)', DAILY_OUT, 'lamp']]);
      if (missing.length) return result([], missing);
      const g = cloneGrid(grid);
      const e = new Engine(g);
      e.build(0);
      const details = table.map((want, r) => {
        const bits = inputs.map((_, i) => (r >> (n - 1 - i)) & 1);
        bits.forEach((b, i) => (g.get(...INPUT_AT[i]).on = !!b));
        e.settle(0);
        const { latency } = watch(e, 16, () => (e.isLit(...DAILY_OUT) ? 1 : 0) === want);
        const got = e.isLit(...DAILY_OUT) ? 1 : 0;
        const label = inputs.map((nm, i) => `${nm}=${bits[i]}`).join(' ');
        return { ok: got === want, latency, text: `${label}: got Q=${got}${got === want ? '' : `, want ${want}`}` };
      });
      const parts = logicCount(grid);
      details.push({
        ok: parts <= par,
        text: `${parts} gate${parts === 1 ? '' : 's'} used (par ${par})${parts <= par ? '' : ': table is right, now trim it down'}`,
      });
      const r = result(details);
      r.parts = parts;
      if (r.pass) r.summary = `Solved in ${parts} gate${parts === 1 ? '' : 's'} (par ${par})${parts < par ? '. Under par!' : '!'}`;
      return r;
    },
  };
}

// Streak: consecutive days solved, ending today (or yesterday, if today is
// still open). `solved` is { 'YYYY-MM-DD': partsUsed }.
export function streak(solved, today = localDate()) {
  const step = (date, days) => {
    const [y, m, d] = date.split('-').map(Number);
    return localDate(new Date(y, m - 1, d + days));
  };
  let day = solved[today] !== undefined ? today : step(today, -1);
  let n = 0;
  while (solved[day] !== undefined) {
    n++;
    day = step(day, -1);
  }
  return n;
}
