// Deterministic tick-based propagation engine.
//
// Model
// -----
// * Every component cell exposes up to four *ports* (E, S, W, N). A port is
//   'out' (drives a signal), 'in' (reads a signal) or 'none'.
// * Trace cells join with orthogonal trace neighbours and with any port that
//   faces them. Ports that face each other directly also join.
// * A drawn trace or bus carries `mask`, the sides it connects on (bit d for
//   DIRS[d]). Both cells of a pair must agree, so a masked wire joins only
//   what it was drawn to. A cell with no mask (every board made before masks)
//   agrees on all sides: the touch rule above.
// * Each connected group is a *net*. A net is high when any 'out' port in it
//   is high (wired-OR). Nets settle instantly: a trace has no delay.
// * Components that hold state (gates, delays, clocks; slice 2) compute their
//   next output from the current net values during tick(), all at once, and
//   then commit together. Order of iteration therefore never matters.
// * Stateless drivers (springs, toggles) and readers (lamps) are refreshed by
//   settle(), which runs after every tick and after every edit.
//
// The engine also records, per trace cell, the BFS distance from the net's
// drivers and the time the cell last changed. The renderer uses that to draw
// a change as a wave that travels from the driver outwards. This is visual
// only: logically the whole net changes in the same tick.

import { Grid, key, parseKey } from './grid.js';

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E S W N
export const opp = (d) => (d + 2) & 3;

const ALL_OUT = Object.freeze(['out', 'out', 'out', 'out']);
const ALL_IN = Object.freeze(['in', 'in', 'in', 'in']);
const NO_PORTS = Object.freeze(['none', 'none', 'none', 'none']);
const ALL_BUS_IN = Object.freeze(['bin', 'bin', 'bin', 'bin']);
const ALL_BUS_OUT = Object.freeze(['bout', 'bout', 'bout', 'bout']);

// Ports for a part facing `dir`: output at the front, inputs on the listed
// sides (relative: 'back', 'left', 'right'), nothing elsewhere.
const portCache = new Map();
function facing(dir = 0, inputs = ['back', 'left', 'right']) {
  const id = `${dir}:${inputs.join()}`;
  let p = portCache.get(id);
  if (!p) {
    const arr = ['none', 'none', 'none', 'none'];
    arr[dir & 3] = 'out';
    const rel = { back: 2, left: 3, right: 1 };
    for (const side of inputs) arr[(dir + rel[side]) & 3] = 'in';
    p = Object.freeze(arr);
    portCache.set(id, p);
  }
  return p;
}

// Ports by relative side: rel(dir, { front: 'out', back: 'in', ... }).
function rel(dir = 0, roles) {
  const id = `${dir}:${JSON.stringify(roles)}`;
  let p = portCache.get(id);
  if (!p) {
    const arr = ['none', 'none', 'none', 'none'];
    const off = { front: 0, right: 1, back: 2, left: 3 };
    for (const [side, role] of Object.entries(roles)) arr[(dir + off[side]) & 3] = role;
    p = Object.freeze(arr);
    portCache.set(id, p);
  }
  return p;
}
// Does this cell let a wire connect on side d?
export const opens = (c, d) => c.mask === undefined || ((c.mask >> d) & 1) === 1;
const side = (c, s) => ((c.dir || 0) + { front: 0, right: 1, back: 2, left: 3 }[s]) & 3;

// A gate combines only the inputs that are actually wired to something, so
// a two-input gate can take its inputs from any two of its three input sides.
const gate = (combine) => ({
  ports: (c) => facing(c.dir),
  directional: true,
  step: (c, ins) => combine(ins.filter((v) => v !== null)),
});

export const DELAY_MAX = 16;
export const PERIOD_MIN = 2;
export const PERIOD_MAX = 64;

// Component catalogue. `output(cell, state)` = stateless driver,
// `step(cell, inputs, state)` = clocked component (returns next output).
// Inputs passed to step are 0/1 per side, or null for an unwired port.
export const TYPES = {
  trace: { wire: true },
  bridge: { wire: true, crossing: true, kinds: () => ['bit', 'bit'] },
  // Bus bridge: two buses cross without joining.
  busbridge: { wire: true, crossing: true, bus: true, kinds: () => ['bus', 'bus'] },
  // Crossover: a trace and a bus cross. Facing east/west (dir 0/2) the trace
  // runs east-west and the bus north-south; turned (dir 1/3), the other way.
  xover: { wire: true, crossing: true, directional: true, kinds: (c) => (c.dir & 1 ? ['bus', 'bit'] : ['bit', 'bus']) },
  source: { ports: () => ALL_OUT, output: () => 1 },
  switch: { ports: () => ALL_OUT, output: (c) => (c.on ? 1 : 0) },
  lamp: { ports: () => ALL_IN, reader: true },
  // Text on the board. Not electrical: it connects to nothing.
  label: { ports: () => NO_PORTS, inert: true },
  not: {
    ports: (c) => facing(c.dir, ['back']),
    directional: true,
    step: (c, ins) => (ins[(c.dir + 2) & 3] ? 0 : 1),
  },
  and: gate((v) => (v.length > 0 && v.every(Boolean) ? 1 : 0)),
  or: gate((v) => (v.some(Boolean) ? 1 : 0)),
  xor: gate((v) => v.reduce((a, b) => a ^ b, 0)),
  // NAND: the one gate you can build everything else from. One wired input = NOT.
  nand: gate((v) => (v.length > 0 && v.every(Boolean) ? 0 : 1)),
  // Delay: a shift register. Its output follows the back input after
  // `delay` ticks (1 tick = the same as any gate).
  delay: {
    ports: (c) => facing(c.dir, ['back']),
    directional: true,
    step: (c, ins, st) => {
      const n = clampInt(c.delay ?? 2, 1, DELAY_MAX);
      const buf = (st.buf ||= []);
      buf.unshift(ins[(c.dir + 2) & 3] ? 1 : 0);
      while (buf.length > n) buf.pop();
      while (buf.length < n) buf.push(0);
      return buf[n - 1];
    },
  },
  // SR latch: S on the left, R on the right; Q out the front, not-Q out the
  // back. R wins if both are on. Like a gate, it answers one tick later.
  latch: {
    ports: (c) => rel(c.dir, { front: 'out', back: 'out', left: 'in', right: 'in' }),
    directional: true,
    step: (c, ins, st) => {
      if (ins[side(c, 'right')]) st.q = 0;
      else if (ins[side(c, 'left')]) st.q = 1;
      return (st.q ||= 0);
    },
    drive: (c, st, d) => (d === side(c, 'front') ? st.q | 0 : st.q ? 0 : 1),
  },
  // D flip-flop: D at the back, clock on the left; Q out the front, not-Q out
  // the right. On a rising clock edge (low on the previous tick's inputs,
  // high on this one) Q takes D. D and the clock are sampled together, so a D
  // that changes in the same tick as the edge is captured. Powers up at 0,
  // and its first sample only sets the baseline: a clock already high when
  // the part appears is not an edge.
  dff: {
    ports: (c) => rel(c.dir, { front: 'out', right: 'out', back: 'in', left: 'in' }),
    directional: true,
    step: (c, ins, st) => {
      const clk = ins[side(c, 'left')] ? 1 : 0;
      if (st.prevClk === undefined) st.prevClk = clk;
      if (clk && !st.prevClk) st.q = ins[side(c, 'back')] ? 1 : 0;
      st.prevClk = clk;
      return (st.q ||= 0);
    },
    drive: (c, st, d) => (d === side(c, 'front') ? st.q | 0 : st.q ? 0 : 1),
  },
  // Bus: a wire that carries a number (up to 8 bits). Only joins other bus
  // cells and bus ports.
  bus: { wire: true, bus: true },
  // Join: puts its bit input (front) onto bit `bit` of the bus at its back.
  join: {
    ports: (c) => rel(c.dir, { front: 'in', back: 'bout' }),
    directional: true,
    step: (c, ins) => (ins[side(c, 'front')] ? 1 << clampInt(c.bit ?? 0, 0, BUS_BITS - 1) : 0),
  },
  // Split: reads bit `bit` of the bus at its back and drives it out the front.
  split: {
    ports: (c) => rel(c.dir, { front: 'out', back: 'bin' }),
    directional: true,
    step: (c, ins) => ((ins[side(c, 'back')] | 0) >> clampInt(c.bit ?? 0, 0, BUS_BITS - 1)) & 1,
  },
  // Bus register: on a rising edge of the clock (left), the bus at its back
  // is copied to the bus at its front. An enable on the right, if wired,
  // must be on for the edge to load. Powers up at 0.
  reg: {
    ports: (c) => rel(c.dir, { front: 'bout', back: 'bin', left: 'in', right: 'in' }),
    directional: true,
    step: (c, ins, st) => {
      const clk = ins[side(c, 'left')] ? 1 : 0;
      const en = ins[side(c, 'right')];
      if (st.prevClk === undefined) st.prevClk = clk;
      if (clk && !st.prevClk && en !== 0) st.q = (ins[side(c, 'back')] | 0) & BUS_MASK;
      st.prevClk = clk;
      return (st.q ||= 0);
    },
  },
  // RAM, 16 words of 8 bits: address bus at the back, data bus on the left,
  // write enable on the right, the addressed word out the front. While write
  // is on, the data is stored at the address. Reads, like every part, show
  // up one tick later.
  ram: {
    ports: (c) => rel(c.dir, { front: 'bout', back: 'bin', left: 'bin', right: 'in' }),
    directional: true,
    step: (c, ins, st) => {
      const mem = (st.mem ||= new Array(RAM_WORDS).fill(0));
      const addr = (ins[side(c, 'back')] | 0) % RAM_WORDS;
      if (ins[side(c, 'right')]) mem[addr] = (ins[side(c, 'left')] | 0) & BUS_MASK;
      return mem[addr];
    },
  },
  // ROM, 16 words of 8 bits, programmed by the player: address bus at the
  // back, the word out the front.
  rom: {
    ports: (c) => rel(c.dir, { front: 'bout', back: 'bin' }),
    directional: true,
    step: (c, ins) => romWord(c, (ins[side(c, 'back')] | 0) % RAM_WORDS),
  },
  // ALU: A bus at the back, B bus on the left, operation bus on the right
  // (0 pass B, 1 add, 2 subtract, 3 and), the 8-bit result out the front.
  alu: {
    ports: (c) => rel(c.dir, { front: 'bout', back: 'bin', left: 'bin', right: 'bin' }),
    directional: true,
    step: (c, ins) => {
      const a = ins[side(c, 'back')] | 0, b = ins[side(c, 'left')] | 0;
      return [b, a + b, a - b, a & b][(ins[side(c, 'right')] | 0) & 3] & BUS_MASK;
    },
  },
  // Nibble splitter: a byte on the back bus comes out as its low four bits
  // at the front and its high four bits on the left.
  nib: {
    ports: (c) => rel(c.dir, { front: 'bout', back: 'bin', left: 'bout' }),
    directional: true,
    step: (c, ins, st) => {
      const v = ins[side(c, 'back')] | 0;
      st.q = v & BUS_MASK;
      return v & 15;
    },
    drive: (c, st, d) => (d === side(c, 'front') ? (st.q | 0) & 15 : ((st.q | 0) >> 4) & 15),
  },
  // Pin: a chip's connection to the outside, used inside a design you package
  // as a chip. An input pin (back, left or right) drives what arrives on that
  // side of the chip; the output pin (front) reads what the chip sends out.
  pin: {
    ports: (c) => (c.side === 'front' ? (c.bus ? ALL_BUS_IN : ALL_IN) : c.bus ? ALL_BUS_OUT : ALL_OUT),
    output: (c) => (c.v | 0) & (c.bus ? BUS_MASK : 1),
    reader: (c) => c.side === 'front',
  },
  // Chip: a packaged IP block in one cell. Its ports come from the pins in its
  // design. Each tick it runs its design for `depth` inner ticks and shows the
  // result one tick later, like any part. A chip with no memory inside is
  // compiled: each input combination is worked out once and remembered.
  chip: {
    ports: (c) => rel(c.dir, chipRoles(c)),
    directional: true,
    step: (c, ins, st) => chipStep(c, ins, st),
  },
  // Screen: a 16 x 16 framebuffer. Address bus at the back (x low nibble,
  // y high nibble), pixel value (0-15) on the left bus, write enable on the
  // right. While write is on, the pixel at the address takes the value.
  screen: {
    ports: (c) => rel(c.dir, { back: 'bin', left: 'bin', right: 'in' }),
    directional: true,
    step: (c, ins, st) => {
      const fb = (st.fb ||= new Array(256).fill(0));
      if (ins[side(c, 'right')]) fb[(ins[side(c, 'back')] | 0) & 255] = (ins[side(c, 'left')] | 0) & 15;
      return 0;
    },
  },
  // Constant: drives its value onto buses on every side.
  const: { ports: () => ALL_BUS_OUT, output: (c) => clampInt(c.value ?? 0, 0, BUS_MASK) },
  // Bus multiplexer: the front shows the back bus while the select bit on the
  // right is off, and the left bus while it is on.
  mux: {
    ports: (c) => rel(c.dir, { front: 'bout', back: 'bin', left: 'bin', right: 'in' }),
    directional: true,
    step: (c, ins) => (ins[side(c, 'right')] ? ins[side(c, 'left')] | 0 : ins[side(c, 'back')] | 0) & BUS_MASK,
  },
  // 7-segment display: reads a bus on any side and shows the low 4 bits as
  // a hex digit. Like a lamp, it shows its input straight away.
  display: { ports: () => ALL_BUS_IN, reader: true },
  // Clock: drives all four sides. High for the first ceil(period/2) ticks of
  // each period, low for the rest.
  clock: {
    ports: () => ALL_OUT,
    step: (c, ins, st) => {
      const period = clampInt(c.period ?? 8, PERIOD_MIN, PERIOD_MAX);
      st.phase = ((st.phase ?? -1) + 1) % period;
      return st.phase < Math.ceil(period / 2) ? 1 : 0;
    },
  },
};

// --- Chips (packaged IP blocks) -------------------------------------------
// c.ip = { id, cells: [[x, y, cell]], depth, stateful } with cells already
// decoded (serialize.js does that). Ports: one per side that has a pin.
const CHIP_SIDES = ['front', 'right', 'back', 'left'];
function chipRoles(c) {
  const roles = {};
  for (const [, , cell] of (c.ip && c.ip.cells) || []) {
    if (cell.type !== 'pin' || !CHIP_SIDES.includes(cell.side)) continue;
    roles[cell.side] = cell.side === 'front' ? (cell.bus ? 'bout' : 'out') : cell.bus ? 'bin' : 'in';
  }
  return roles;
}
const chipCache = new Map(); // ip id -> Map(inputs key -> output), for compiled chips
export const chipStats = { compiled: 0, simulated: 0 };
function chipStep(c, ins, st) {
  const ip = c.ip;
  if (!ip || !ip.cells) return 0;
  const vals = ['back', 'left', 'right'].map((s) => ins[side(c, s)] | 0);
  const key = vals.join(',');
  if (!ip.stateful) {
    let memo = chipCache.get(ip.id);
    if (!memo) chipCache.set(ip.id, (memo = new Map()));
    const hit = memo.get(key);
    if (hit !== undefined) {
      chipStats.compiled++;
      return hit;
    }
  }
  chipStats.simulated++;
  if (!st.inner) {
    const g = new Grid();
    for (const [x, y, cell] of ip.cells) g.set(x, y, { ...cell });
    st.inner = new Engine(g);
    st.inner.build(0);
    st.pins = {};
    for (const [k, cell] of g.cells) if (cell.type === 'pin') st.pins[cell.side] = [k, cell];
  }
  const e = st.inner;
  ['back', 'left', 'right'].forEach((s, i) => {
    const p = st.pins[s];
    if (p) p[1].v = vals[i];
  });
  e.settle(0);
  for (let t = 0; t < (ip.depth | 0 || 8); t++) e.tick(0);
  const outPin = st.pins.front;
  const out = outPin ? e.comps.get(outPin[0]).value | 0 : 0;
  if (!ip.stateful) chipCache.get(ip.id).set(key, out);
  return out;
}

export function clampInt(v, lo, hi) {
  v = Math.round(Number(v));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

// Signal kinds. Plain traces carry one bit; buses carry up to 8 bits as a
// number. A port or wire only ever joins others of its own kind.
const BUS_ROLES = new Set(['bin', 'bout']);
export const roleKind = (role) => (BUS_ROLES.has(role) ? 'bus' : 'bit');
// The kind of signal a wire cell carries on side d (crossings can differ by axis).
export const wireKind = (cell, d = 0) => {
  const T = TYPES[cell.type];
  return T.kinds ? T.kinds(cell)[d & 1] : T.bus ? 'bus' : 'bit';
};
export const isInput = (role) => role === 'in' || role === 'bin';
export const isOutput = (role) => role === 'out' || role === 'bout';
export const BUS_BITS = 8;
export const BUS_MASK = (1 << BUS_BITS) - 1;
export const RAM_WORDS = 16;
// A ROM's contents: `data` is an array of 16 bytes.
export const romWord = (c, a) => (Array.isArray(c.data) ? (c.data[a] | 0) & BUS_MASK : 0);
// Per-part memory that snapshotState() carries.
const STATE_FIELDS = ['out', 'q', 'prevClk', 'phase', 'buf', 'mem', 'fb'];

// Node id for the side `d` of a wire cell. A bridge carries two independent
// nets: east-west and north-south.
export function wireNode(k, cell, d) {
  return TYPES[cell.type].crossing ? `${k}#${d & 1 ? 'v' : 'h'}` : k;
}
export const nodeCell = (id) => {
  const i = id.indexOf('#');
  return i < 0 ? id : id.slice(0, i);
};

export class Engine {
  constructor(grid) {
    this.grid = grid;
    this.tickCount = 0;
    this.builtVersion = -1;
    this.nets = [];
    this.wires = new Map(); // key -> { net, conn, dist, enter, lit, changeAt }
    this.comps = new Map(); // key -> { out, lit, changeAt, ... }
    this.portNet = new Map(); // "x,y:d" -> net index
  }

  ensureBuilt(now = 0) {
    if (this.grid.version !== this.builtVersion) this.build(now);
  }

  build(now = 0) {
    const cells = this.grid.cells;
    const parent = [];
    const ids = new Map();
    const node = (id) => {
      let i = ids.get(id);
      if (i === undefined) {
        i = parent.length;
        parent.push(i);
        ids.set(id, i);
      }
      return i;
    };
    const find = (i) => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    const union = (a, b) => {
      a = find(a);
      b = find(b);
      if (a !== b) parent[b] = a;
    };
    const portAt = (cell, d) => TYPES[cell.type].ports(cell)[d];

    const conns = new Map();
    for (const [k, c] of cells) {
      const [x, y] = parseKey(k);
      const T = TYPES[c.type];
      if (T.wire) {
        const ids = T.crossing ? [`${k}#h`, `${k}#v`] : [k];
        for (const id of ids) {
          node(id);
          conns.set(id, 0);
        }
        for (let d = 0; d < 4; d++) {
          const id = wireNode(k, c, d);
          const a = node(id);
          const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
          const n = cells.get(nk);
          if (!n || !opens(c, d) || !opens(n, opp(d))) continue;
          const role = TYPES[n.type].wire ? null : portAt(n, opp(d));
          if (TYPES[n.type].wire) {
            if (wireKind(n, opp(d)) !== wireKind(c, d)) continue;
            union(a, node(wireNode(nk, n, opp(d))));
          } else if (role !== 'none' && roleKind(role) === wireKind(c, d)) {
            union(a, node(`${nk}:${opp(d)}`));
          } else continue;
          conns.set(id, conns.get(id) | (1 << d));
        }
      } else {
        const ports = T.ports(c);
        for (let d = 0; d < 4; d++) {
          if (ports[d] === 'none') continue;
          const pa = node(`${k}:${d}`);
          const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
          const n = cells.get(nk);
          const theirs = n && !TYPES[n.type].wire ? portAt(n, opp(d)) : 'none';
          if (theirs !== 'none' && roleKind(theirs) === roleKind(ports[d])) {
            union(pa, node(`${nk}:${opp(d)}`));
          }
        }
      }
    }

    // Group nodes into nets.
    const netOf = new Map();
    const nets = [];
    const portNet = new Map();
    const wireNet = new Map();
    for (const [id, i] of ids) {
      const r = find(i);
      let n = netOf.get(r);
      if (n === undefined) {
        n = nets.length;
        netOf.set(r, n);
        nets.push({ value: 0, drivers: [], readers: [], wires: [], maxDist: 0 });
      }
      const colon = id.indexOf(':');
      if (colon < 0) {
        nets[n].wires.push(id);
        wireNet.set(id, n);
      } else {
        const k = id.slice(0, colon);
        const d = Number(id.slice(colon + 1));
        const role = portAt(cells.get(k), d);
        if (isOutput(role)) nets[n].drivers.push([k, d]);
        else if (isInput(role)) nets[n].readers.push([k, d]);
        portNet.set(id, n);
      }
    }

    // Trace state, carried over from the previous build where possible so an
    // edit elsewhere doesn't replay every wave.
    const oldWires = this.wires;
    const wires = new Map();
    for (const [k, n] of wireNet) {
      const prev = oldWires.get(k);
      wires.set(k, {
        net: n,
        conn: conns.get(k),
        dist: 0,
        enter: -1,
        lit: prev ? prev.lit : null,
        changeAt: prev ? prev.changeAt : -Infinity,
      });
    }

    // BFS outwards from each net's drivers for the visual wave.
    for (let n = 0; n < nets.length; n++) {
      const net = nets[n];
      const queue = [];
      const seen = new Set();
      for (const [k, d] of net.drivers) {
        const [x, y] = parseKey(k);
        const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
        const n = cells.get(nk);
        if (!n || !TYPES[n.type].wire) continue;
        const id = wireNode(nk, n, opp(d));
        const w = wires.get(id);
        if (w && w.conn & (1 << opp(d)) && !seen.has(id)) {
          seen.add(id);
          w.dist = 0;
          w.enter = opp(d);
          queue.push(id);
        }
      }
      for (let qi = 0; qi < queue.length; qi++) {
        const id = queue[qi];
        const w = wires.get(id);
        const [x, y] = parseKey(nodeCell(id));
        for (let d = 0; d < 4; d++) {
          if (!(w.conn & (1 << d))) continue;
          const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
          const n = cells.get(nk);
          if (!TYPES[n.type].wire) continue;
          const nid = wireNode(nk, n, opp(d));
          const nw = wires.get(nid);
          if (!nw || seen.has(nid)) continue;
          seen.add(nid);
          nw.dist = w.dist + 1;
          nw.enter = opp(d);
          if (nw.dist > net.maxDist) net.maxDist = nw.dist;
          queue.push(nid);
        }
      }
    }

    // Component state: keep what survives, create fresh for new cells.
    const oldComps = this.comps;
    const comps = new Map();
    for (const [k, c] of cells) {
      if (TYPES[c.type].wire) continue;
      const prev = oldComps.get(k);
      const st =
        prev && prev.type === c.type
          ? prev
          : { type: c.type, out: 0, lit: null, changeAt: -Infinity, toggledAt: -Infinity };
      // How many cells the wave travels before reaching each input port.
      st.arrive = [0, 0, 0, 0];
      const [x, y] = parseKey(k);
      for (let d = 0; d < 4; d++) {
        const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
        const n = cells.get(nk);
        const w = n && TYPES[n.type].wire && wires.get(wireNode(nk, n, opp(d)));
        if (w && w.conn & (1 << opp(d))) st.arrive[d] = w.dist + 1;
      }
      comps.set(k, st);
    }

    this.nets = nets;
    this.wires = wires;
    this.comps = comps;
    this.portNet = portNet;
    this.builtVersion = this.grid.version;
    this.settle(now);
  }

  // Recompute stateless drivers, net values and readers. No time passes.
  settle(now = 0) {
    if (this.grid.version !== this.builtVersion) return this.build(now);
    this.revision = (this.revision | 0) + 1; // lets the renderer cache what hasn't changed
    const cells = this.grid.cells;
    for (const [k, st] of this.comps) {
      const c = cells.get(k);
      const T = TYPES[c.type];
      if (T.output) st.out = T.output(c, st);
    }
    for (const net of this.nets) {
      // Wired-OR of every driver. Parts with more than one output say per
      // side what they drive; the rest drive their single `out`.
      let v = 0;
      for (const [k, d] of net.drivers) {
        const st = this.comps.get(k);
        const T = TYPES[cells.get(k).type];
        v |= (T.drive ? T.drive(cells.get(k), st, d) : st.out) | 0;
      }
      net.value = v;
    }
    for (const w of this.wires.values()) {
      w.value = this.nets[w.net].value;
      const v = w.value ? 1 : 0; // waves show on/off; buses keep their number in value
      if (w.lit === null) {
        // Newly placed: show its state immediately, no wave.
        w.lit = v;
      } else if (w.lit !== v) {
        w.lit = v;
        w.changeAt = now;
      }
    }
    for (const [k, st] of this.comps) {
      const c = cells.get(k);
      const R = TYPES[c.type].reader;
      if (!R || (typeof R === 'function' && !R(c))) continue;
      let v = 0;
      let via = -1;
      let value = 0;
      for (let d = 0; d < 4; d++) {
        const n = this.portNet.get(`${k}:${d}`);
        if (n === undefined) continue;
        if (via < 0 && this.nets[n].wires.length) via = d;
        if (this.nets[n].value) {
          if (!v) via = d;
          v = 1;
          value |= this.nets[n].value;
        }
      }
      st.value = value; // lamps: 0/1; displays: the bus number
      if (st.lit === null) {
        st.lit = v;
      } else if (st.lit !== v) {
        st.lit = v;
        st.changeAt = now;
        st.via = via;
        st.viaNet = via >= 0 ? this.portNet.get(`${k}:${via}`) : -1;
      }
    }
  }

  // Per side: the net value for a wired input port, or null if the port is
  // not an input or touches nothing.
  inputsOf(k, cell) {
    const ports = TYPES[cell.type].ports(cell);
    const ins = [null, null, null, null];
    for (let d = 0; d < 4; d++) {
      if (!isInput(ports[d])) continue;
      const net = this.nets[this.portNet.get(`${k}:${d}`)];
      if (net.wires.length + net.drivers.length + net.readers.length > 1) ins[d] = net.value;
    }
    return ins;
  }

  // Advance one tick: clocked components sample their inputs together, then
  // commit together, then the nets settle.
  tick(now = 0) {
    this.ensureBuilt(now);
    const cells = this.grid.cells;
    const next = [];
    for (const [k, st] of this.comps) {
      const c = cells.get(k);
      const T = TYPES[c.type];
      if (T.step) next.push([st, T.step(c, this.inputsOf(k, c), st)]);
    }
    for (const [st, out] of next) st.out = out;
    this.tickCount++;
    this.settle(now);
  }

  // Live state of parts that remember things (flip-flops, latches, clocks,
  // delays, gate outputs), so a shared or saved board resumes exactly.
  snapshotState() {
    const out = [];
    for (const [k, st] of this.comps) {
      const s = {};
      for (const f of STATE_FIELDS) if (st[f] !== undefined && st[f] !== 0) s[f] = Array.isArray(st[f]) ? [...st[f]] : st[f];
      if (Object.keys(s).length) out.push([...parseKey(k), s]);
    }
    return out;
  }

  restoreState(entries, now = 0) {
    this.ensureBuilt(now);
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!Array.isArray(entry)) continue;
      const [x, y, s] = entry;
      const st = this.comps.get(key(x, y));
      if (!st || !s || typeof s !== 'object') continue;
      for (const f of STATE_FIELDS) {
        const v = s[f];
        if (f === 'buf') {
          if (Array.isArray(v)) st.buf = v.slice(0, DELAY_MAX).map((b) => (b ? 1 : 0));
        } else if (f === 'fb') {
          if (Array.isArray(v)) st.fb = Array.from({ length: 256 }, (_, i) => (Number.isInteger(v[i]) ? v[i] & 15 : 0));
        } else if (f === 'mem') {
          if (Array.isArray(v)) st.mem = Array.from({ length: RAM_WORDS }, (_, i) => (Number.isInteger(v[i]) ? v[i] & BUS_MASK : 0));
        } else if (Number.isInteger(v) && v >= 0 && v < 1 << BUS_BITS) {
          st[f] = v;
        }
      }
    }
    this.settle(now);
  }

  toggle(x, y, now = 0) {
    const c = this.grid.get(x, y);
    if (!c || c.type !== 'switch') return false;
    c.on = !c.on;
    this.ensureBuilt(now);
    const st = this.comps.get(key(x, y));
    if (st) st.toggledAt = now;
    this.settle(now);
    return true;
  }

  // 'bus' or 'bit' for a wire node id ("x,y", or "x,y#h" / "x,y#v" on a crossing).
  nodeKind(id) {
    const k = nodeCell(id);
    const c = this.grid.cells.get(k);
    if (!c) return 'bit';
    return wireKind(c, id.endsWith('#v') ? 1 : 0);
  }

  // Convenience for tests and UI.
  wireAt(x, y, axis) {
    return this.wires.get(axis ? `${key(x, y)}#${axis}` : key(x, y));
  }
  compAt(x, y) {
    return this.comps.get(key(x, y));
  }
  isLit(x, y) {
    const w = this.wireAt(x, y);
    if (w) return !!w.lit;
    const h = this.wireAt(x, y, 'h'), v = this.wireAt(x, y, 'v');
    if (h || v) return !!((h && h.lit) || (v && v.lit));
    const c = this.compAt(x, y);
    return !!(c && (c.lit ?? c.out));
  }
}
