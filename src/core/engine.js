// Deterministic tick-based propagation engine.
//
// Model
// -----
// * Every component cell exposes up to four *ports* (E, S, W, N). A port is
//   'out' (drives a signal), 'in' (reads a signal) or 'none'.
// * Trace cells join with orthogonal trace neighbours and with any port that
//   faces them. Ports that face each other directly also join.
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

import { key, parseKey } from './grid.js';

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E S W N
export const opp = (d) => (d + 2) & 3;

const ALL_OUT = Object.freeze(['out', 'out', 'out', 'out']);
const ALL_IN = Object.freeze(['in', 'in', 'in', 'in']);

// Component catalogue. `output(cell, state)` = stateless driver,
// `step(cell, inputs, state)` = clocked component (returns next output).
export const TYPES = {
  trace: { wire: true },
  source: { ports: () => ALL_OUT, output: () => 1 },
  switch: { ports: () => ALL_OUT, output: (c) => (c.on ? 1 : 0) },
  lamp: { ports: () => ALL_IN, reader: true },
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
        const a = node(k);
        let conn = 0;
        for (let d = 0; d < 4; d++) {
          const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
          const n = cells.get(nk);
          if (!n) continue;
          if (TYPES[n.type].wire) {
            union(a, node(nk));
            conn |= 1 << d;
          } else if (portAt(n, opp(d)) !== 'none') {
            union(a, node(`${nk}:${opp(d)}`));
            conn |= 1 << d;
          }
        }
        conns.set(k, conn);
      } else {
        const ports = T.ports(c);
        for (let d = 0; d < 4; d++) {
          if (ports[d] === 'none') continue;
          const pa = node(`${k}:${d}`);
          const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
          const n = cells.get(nk);
          if (n && !TYPES[n.type].wire && portAt(n, opp(d)) !== 'none') {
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
        if (role === 'out') nets[n].drivers.push([k, d]);
        else if (role === 'in') nets[n].readers.push([k, d]);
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
        const w = wires.get(nk);
        if (w && !seen.has(nk)) {
          seen.add(nk);
          w.dist = 0;
          w.enter = opp(d);
          queue.push(nk);
        }
      }
      for (let qi = 0; qi < queue.length; qi++) {
        const k = queue[qi];
        const w = wires.get(k);
        const [x, y] = parseKey(k);
        for (let d = 0; d < 4; d++) {
          if (!(w.conn & (1 << d))) continue;
          const nk = key(x + DIRS[d][0], y + DIRS[d][1]);
          const nw = wires.get(nk);
          if (!nw || seen.has(nk)) continue;
          seen.add(nk);
          nw.dist = w.dist + 1;
          nw.enter = opp(d);
          if (nw.dist > net.maxDist) net.maxDist = nw.dist;
          queue.push(nk);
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
        const w = wires.get(key(x + DIRS[d][0], y + DIRS[d][1]));
        if (w) st.arrive[d] = w.dist + 1;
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
    const cells = this.grid.cells;
    for (const [k, st] of this.comps) {
      const c = cells.get(k);
      const T = TYPES[c.type];
      if (T.output) st.out = T.output(c, st);
    }
    for (const net of this.nets) {
      let v = 0;
      for (const [k] of net.drivers) {
        if (this.comps.get(k).out) {
          v = 1;
          break;
        }
      }
      net.value = v;
    }
    for (const w of this.wires.values()) {
      const v = this.nets[w.net].value;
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
      if (!TYPES[c.type].reader) continue;
      let v = 0;
      let via = -1;
      for (let d = 0; d < 4; d++) {
        const n = this.portNet.get(`${k}:${d}`);
        if (n === undefined) continue;
        if (via < 0 && this.nets[n].wires.length) via = d;
        if (this.nets[n].value) {
          v = 1;
          via = d;
          break;
        }
      }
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

  inputsOf(k, cell) {
    const ports = TYPES[cell.type].ports(cell);
    const ins = [0, 0, 0, 0];
    for (let d = 0; d < 4; d++) {
      if (ports[d] !== 'in') continue;
      const n = this.portNet.get(`${k}:${d}`);
      ins[d] = n === undefined ? 0 : this.nets[n].value;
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

  // Convenience for tests and UI.
  wireAt(x, y) {
    return this.wires.get(key(x, y));
  }
  compAt(x, y) {
    return this.comps.get(key(x, y));
  }
  isLit(x, y) {
    const w = this.wireAt(x, y);
    if (w) return !!w.lit;
    const c = this.compAt(x, y);
    return !!(c && (c.lit ?? c.out));
  }
}
