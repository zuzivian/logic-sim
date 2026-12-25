// Drawing a wire (trace or bus) with a drag. The stroke is only a plan until
// it is dropped: the board doesn't change while you drag, so it can be
// previewed, taken back by dragging backwards, or thrown away.
//
// Rules:
// - A wire connects along its path and to what is at its two ends. Passing
//   beside another wire or a part connects nothing. Dragging onto or across a
//   wire or part does.
// - A wire never replaces anything. On a part it stops; if the drag goes on
//   straight from one of the part's inputs to its output (or back) a new
//   piece starts on the far side; otherwise it goes round.
// - Every cell on the way is filled, however fast the pointer moved.
//
// Connections live in each wire cell's `mask` (see engine.js). Wires from
// before masks have none and are never given one: a new wire beside them
// keeps its own side shut, and one drawn onto them opens it.
import { DIRS, TYPES, opp, opens, wireNode, wireKind, roleKind, isInput, isOutput } from './engine.js';
import { key, parseKey } from './grid.js';

export const WIRE_TOOLS = new Set(['trace', 'bus']);

const STEP = 10, TURN = 4; // route costs
const CROSS = 60; // running over an existing wire
const MARGIN = 6; // how far a detour may stray
const TAKEN = 50; // an input that already has a wire
const WRONG = 1000; // a pin that doesn't fit
const GATES = new Set(['not', 'and', 'or', 'xor', 'nand']); // answers at once: output to own input is a mistake

const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const step = ([x, y], d) => [x + DIRS[d][0], y + DIRS[d][1]];
const isWire = (c) => !!TYPES[c.type].wire;
const masked = (c) => !!c && c.mask !== undefined;
const ones = (m) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
const dirOf = (a, b) => DIRS.findIndex(([dx, dy]) => a[0] + dx === b[0] && a[1] + dy === b[1]);

export class WireStroke {
  constructor(engine, type, inside = () => true) {
    engine.ensureBuilt();
    this.engine = engine;
    this.grid = engine.grid;
    this.type = type;
    this.kind = TYPES[type].bus ? 'bus' : 'bit';
    this.inside = inside;
    this.path = []; // [x, y] cells in order
    this.breaks = new Map(); // path index -> the part that piece starts from
    this.via = new Map(); // path index -> a part the drag ran onto from there
    this.at = null; // the pointer's last cell
    this.on = null; // the part under the pointer
    this.blocked = null; // where the wire can't follow
  }

  // A copy to try an ending on, without losing the stroke so far.
  clone() {
    const c = Object.assign(Object.create(WireStroke.prototype), this);
    for (const k of Object.keys(c)) if (c[k] instanceof Map && k !== 'grid') c[k] = new Map(c[k]);
    c.path = [...this.path];
    return c;
  }

  start(x, y) {
    this.at = [x, y];
    this.step([x, y]);
  }

  move(x, y) {
    if (!this.at) return this.start(x, y);
    const [ax, ay] = this.at;
    if (ax === x && ay === y) return;
    if (ax === x || ay === y) {
      const dx = Math.sign(x - ax), dy = Math.sign(y - ay);
      for (let cx = ax, cy = ay; cx !== x || cy !== y;) this.step([(cx += dx), (cy += dy)]);
    } else this.step([x, y]); // a diagonal jump: route() fills it in
    this.at = [x, y];
  }

  // Cells a wire can lie on: empty ones, and wires it would merge into.
  open([x, y]) {
    if (!this.inside(x, y)) return false;
    const c = this.grid.get(x, y);
    return !c || (!!TYPES[c.type].wire && !TYPES[c.type].crossing && wireKind(c) === this.kind);
  }

  step(p) {
    const last = this.path.at(-1);
    if (!this.open(p)) {
      this.blocked = p;
      if (!this.inside(...p)) return;
      if (last && !near(last, p) && !this.on) this.push(this.route(last, p));
      if (!last && this.on && !near(this.on, p)) {
        this.breaks.set(0, this.on);
        this.push(this.route(this.on, p));
      }
      this.on = p;
      const end = this.path.at(-1);
      if (end && near(end, p) && this.port(p, dirOf(p, end))) this.via.set(this.path.length - 1, p);
      return;
    }
    this.blocked = null;
    const from = this.on;
    this.on = null;
    const i = this.path.findIndex((c) => c[0] === p[0] && c[1] === p[1]);
    if (i >= 0) return this.cut(i + 1); // dragged back: take the end off
    if (!last) {
      if (from) this.breaks.set(0, from);
      if (from && !near(from, p)) this.push(this.route(from, p));
      else this.path.push(p);
    } else if (near(last, p)) {
      // A one-cell wobble off a straight run and back onto it: iron it out.
      const n = this.path.length;
      const back = this.path[n - 3], into = this.path[n - 4];
      if (back && into && near(back, p) && dirOf(into, back) === dirOf(back, p) && !this.breaks.has(n - 3) && !this.breaks.has(n - 1) && !this.breaks.has(n - 2) && !this.grid.get(...last) && !this.grid.get(...this.path[n - 2])) this.cut(n - 2);
      this.path.push(p);
    } else if (from && this.through(from, last, p)) {
      this.via.delete(this.path.length - 1); // that piece simply ends there
      this.breaks.set(this.path.length, from);
      this.path.push(p);
    } else {
      const r = this.route(last, p);
      if (r.length) this.push(r);
      else this.blocked = p;
    }
  }

  push(cells) {
    for (const p of cells) {
      const i = this.path.findIndex((c) => c[0] === p[0] && c[1] === p[1]);
      if (i >= 0) this.cut(i + 1);
      else this.path.push(p);
    }
  }

  cut(n) {
    this.path.length = n;
    for (const i of [...this.breaks.keys()]) if (i > 0 && i >= n) this.breaks.delete(i);
    for (const i of [...this.via.keys()]) if (i >= n - 1) this.via.delete(i); // backed off it
  }

  // The kind-matching connection a cell offers toward direction d, if any.
  port([x, y], d) {
    const c = this.grid.get(x, y);
    if (!c) return null;
    const k = key(x, y);
    if (TYPES[c.type].wire) return wireKind(c, d) === this.kind ? { net: this.engine.wires.get(wireNode(k, c, d)).net } : null;
    const role = TYPES[c.type].ports(c)[d];
    return role !== 'none' && roleKind(role) === this.kind ? { net: this.engine.portNet.get(`${k}:${d}`), role } : null;
  }

  // Straight through a part from input to output, or over a crossing.
  through(part, a, b) {
    if (!near(part, a) || !near(part, b)) return false;
    const da = dirOf(part, a), db = dirOf(part, b);
    const p = this.port(part, da), q = this.port(part, db);
    if (!p || !q) return false;
    if (!p.role) return db === opp(da);
    return (isInput(p.role) && isOutput(q.role)) || (isOutput(p.role) && isInput(q.role));
  }

  // Everything next to a cell that a wire there could join.
  touches(p) {
    const out = [];
    for (let d = 0; d < 4; d++) {
      const n = [p[0] + DIRS[d][0], p[1] + DIRS[d][1]];
      const port = this.port(n, opp(d));
      if (port) out.push({ from: p, to: n, ...port });
    }
    return out;
  }

  // Cheapest way from a to b (cells after a; without b if b is a part).
  // Prefers straight runs and keeps off other wires. `pin` prices the side of
  // the part to arrive at, and `avoid` lists cells to stay off; with either,
  // no way at all gives null.
  route(a, b, pin = null, avoid = null) {
    const goalOpen = this.open(b);
    const x0 = Math.min(a[0], b[0]) - MARGIN, x1 = Math.max(a[0], b[0]) + MARGIN;
    const y0 = Math.min(a[1], b[1]) - MARGIN, y1 = Math.max(a[1], b[1]) + MARGIN;
    const n = this.path.length;
    const heading = n > 1 && !this.breaks.has(n - 1) ? dirOf(this.path[n - 2], this.path[n - 1]) : -1;
    const wide = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    const order = wide ? [0, 2, 1, 3] : [1, 3, 0, 2]; // ties: the long side first
    const off = new Set((avoid || []).map((p) => key(...p)));
    const goals = new Set(pin ? [0, 1, 2, 3].filter((d) => this.port(b, d)).map((d) => this.port(b, d).net) : []);
    const costAt = (p) => (this.grid.get(...p) && !goals.has(this.netsAt(p)[0]) ? CROSS : 0);
    const best = new Map();
    const buckets = [[{ p: a, d: heading, prev: null }]]; // by cost (small integers)
    for (let cost = 0; cost < buckets.length; cost++) {
      for (const s of buckets[cost] || []) {
        if (s.p[0] === b[0] && s.p[1] === b[1]) {
          const cells = [];
          for (let q = goalOpen ? s : s.prev; q.prev; q = q.prev) cells.unshift(q.p);
          return cells;
        }
        const id = `${key(...s.p)}:${s.d}`;
        if (best.has(id)) continue;
        best.set(id, cost);
        for (const d of order) {
          const p = [s.p[0] + DIRS[d][0], s.p[1] + DIRS[d][1]];
          if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) continue;
          const isGoal = p[0] === b[0] && p[1] === b[1];
          if (isGoal ? !goalOpen && !this.port(b, opp(d)) : !this.open(p) || off.has(key(...p))) continue;
          const c = cost + STEP + (s.d >= 0 && s.d !== d ? TURN : 0) + (isGoal ? (pin && !goalOpen ? pin(opp(d)) : 0) : costAt(p));
          (buckets[c] ||= []).push({ p, d, prev: s });
        }
      }
    }
    return pin ? null : [];
  }

  // The new cells this stroke would lay.
  added() {
    return this.path.filter((p) => !this.grid.get(...p));
  }

  // The path in unbroken pieces: { cells, from, to } where from/to are the
  // parts at its ends (or null).
  pieces() {
    const starts = [...new Set([0, ...this.breaks.keys()])].sort((i, j) => i - j);
    if (!this.path.length) return [];
    return starts.map((s, i) => ({
      cells: this.path.slice(s, starts[i + 1]),
      from: this.breaks.get(s) || null,
      to: i + 1 < starts.length ? this.breaks.get(starts[i + 1]) : this.on,
    }));
  }

  // The nets a cell of the board belongs to.
  netsAt(p) {
    const c = this.grid.get(...p), k = key(...p);
    if (!c) return [];
    if (isWire(c)) return [...new Set([0, 1].map((d) => this.engine.wires.get(wireNode(k, c, d)).net))];
    return [0, 1, 2, 3].map((d) => this.engine.portNet.get(`${k}:${d}`)).filter((n) => n !== undefined);
  }

  // Is the wire on side d of cell p just running alongside, one lane over from
  // the wire (or part) `prev` that leads to p?
  alongside(p, prev, d, net) {
    const q = step(prev, d);
    const lane = this.grid.get(...q), mine = this.grid.get(...prev);
    return !!lane && isWire(lane) === (!mine || isWire(mine)) && this.netsAt(q).includes(net) && !this.netsAt(prev).includes(net);
  }

  // What a new cell at a loose end joins (the pointer stopped on the cell, not
  // on a part or wire). `prev` is the cell it was reached from, null for a tap.
  // It joins what it points at, or else whatever it touches; never a wire that
  // only runs alongside.
  loose(p, prev) {
    const all = this.touches(p).map((t) => ({ ...t, d: dirOf(p, t.to) }))
      .filter((t) => !(prev && same(t.to, prev)) && !this.path.some((q) => same(q, t.to)));
    const beside = [...(prev ? [{ to: prev, d: dirOf(p, prev) }] : []), ...all];
    const out = all.filter((t) => t.role || !beside.some((o) => (o.d - t.d) & 1 && this.alongside(p, o.to, t.d, t.net)));
    const ahead = prev ? out.filter((t) => t.d === dirOf(prev, p)) : [];
    return ahead.length ? ahead : out;
  }

  // The pins still free on the part at the pointer, as [part, neighbour cell].
  pins() {
    const part = this.on;
    if (!this.twoWay(part)) return [];
    return DIRS.map((_, d) => d).filter((d) => {
      const port = this.port(part, d);
      return port && isInput(port.role) && !this.engine.nets[port.net].wires.length;
    }).map((d) => [part, step(part, d)]);
  }

  // --- Which pin ---------------------------------------------------------------

  // Does a net feed (out) or only listen (in)? Null if there's nothing on it.
  sense(net) {
    const n = this.engine.nets[net];
    return !n ? null : n.drivers.length ? 'out' : n.readers.length ? 'in' : null;
  }

  // The same for one end of the stroke, as drawn.
  endSense(end) {
    const cell = end === 'start' ? this.path[0] : this.path.at(-1);
    const part = end === 'start' ? this.breaks.get(0) : this.on;
    const role = (port) => (isOutput(port.role) ? 'out' : 'in');
    if (part) {
      const port = near(part, cell) && this.port(part, dirOf(part, cell));
      return port ? role(port) : null;
    }
    if (this.grid.get(...cell)) return this.sense(this.netsAt(cell)[0]);
    const all = this.loose(cell, end === 'start' ? this.path[1] || this.on : this.path.at(-2) || this.breaks.get(0) || null);
    return all.some((t) => this.sense(t.net) === 'out') ? 'out' : all.length ? 'in' : null;
  }

  // Can this part be joined both ways, so that the side matters?
  twoWay(part) {
    const c = part && this.grid.get(...part);
    if (!c || isWire(c)) return false;
    const ports = TYPES[c.type].ports(c).filter((r) => r !== 'none' && roleKind(r) === this.kind);
    return ports.some(isInput) && (c.type === 'not' || ports.some(isOutput));
  }

  // The price of ending on one side of a part: a pin of the wrong sort is out
  // of the question while the right sort can be reached, and a free input is
  // better than one that already has a wire.
  pinCost(part, want) {
    return (d) => {
      const port = this.port(part, d);
      if (want && isOutput(port.role) !== (want === 'out')) return WRONG;
      return isInput(port.role) && this.engine.nets[port.net].wires.length ? TAKEN : 0;
    };
  }

  // Finish a stroke for showing and laying: go to the pin the player means.
  // - Ending on a part, it goes to a free pin that fits what it carries, and
  //   doesn't run over a wire that's already on another pin to get there.
  // - Starting on a gate, it leaves from the output if it goes to a listener,
  //   and from an input if it goes to something that drives.
  aim() {
    if (!this.path.length) return this;
    const from = this.breaks.get(0), whole = this.breaks.size === (from ? 1 : 0);
    if (this.on && this.twoWay(this.on) && whole && !(from && same(from, this.on))) {
      const start = this.endSense('start');
      const want = start === 'out' ? 'in' : start === 'in' && !this.twoWay(from) ? 'out' : null;
      let n = this.path.length;
      while (n > 1 && this.grid.get(...this.path[n - 1])) n--;
      const head = this.path.slice(0, n);
      const tail = this.route(head.at(-1), this.on, this.pinCost(this.on, want), head);
      if (tail) {
        this.cut(n);
        this.path.push(...tail);
      }
    }
    if (whole && this.twoWay(from) && !(this.on && same(from, this.on))) {
      const end = this.endSense('end'), start = this.endSense('start');
      const want = end === 'in' ? 'out' : end === 'out' ? 'in' : null;
      if (want && start !== want) this.leaveFrom(from, want);
    }
    return this;
  }

  // Redraw the start of the stroke so it leaves `part` by a pin of the wanted
  // sort, keeping as much of the drawn shape as it can.
  leaveFrom(part, want) {
    let best = null;
    for (let k = 0; k < Math.min(this.path.length, 16); k++) {
      const rest = this.path.slice(k);
      const lead = this.route(rest[0], part, this.pinCost(part, want), rest);
      if (!lead) continue;
      const last = lead.at(-1) || rest[0];
      if (!near(last, part) || (isOutput(this.port(part, dirOf(part, last)).role) ? 'out' : 'in') !== want) continue;
      if (!best || lead.length + rest.length < best.length) best = [...lead.reverse(), ...rest];
    }
    if (!best) return;
    this.path = best;
    this.via.clear();
  }

  // The pointer left a part it was held over. Coming in at one side and out at
  // the other goes through it, even if one of the two is a cell off the line.
  // Returns whether it did.
  leave(part, q) {
    const last = this.path.at(-1);
    if (!last || !this.open(q)) return false;
    const off = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    for (let d = 0; d < 4; d++) {
      const a = step(part, d), b = step(part, opp(d));
      if (!(same(last, a) || same(q, b)) || off(last, a) > 1 || off(q, b) > 1) continue;
      if (!this.open(a) || !this.open(b) || !this.through(part, a, b)) continue;
      if (!same(last, a)) this.move(...a);
      if (!same(this.path.at(-1), a)) return false;
      this.move(...part);
      this.move(...b);
      return true;
    }
    return false;
  }

  // What dropping the wire does: `cells` maps each cell to the sides it opens,
  // `links` lists every net it joins as { from, to, net }; `no` marks a joint
  // it won't make, because it would tie a gate's output to its own input. (Do
  // that on purpose by starting and ending on the gate itself.)
  plan() {
    const cells = new Map(this.path.map((p) => [key(...p), 0]));
    const links = [];
    const ties = this.ties();
    const open = (p, d) => {
      const c = this.grid.get(...p), k = key(...p);
      if (!c || (masked(c) && isWire(c))) cells.set(k, (cells.get(k) || 0) | (1 << d));
    };
    const link = (a, b) => {
      const d = dirOf(a, b);
      open(a, d);
      open(b, opp(d));
    };
    const isPart = (p) => !!this.grid.get(...p) && !isWire(this.grid.get(...p));
    const say = (from, to, net, no = false) => {
      if (!links.some((l) => same(l.from, from) && same(l.to, to))) links.push({ from, to, net, ...(no ? { no } : {}), ...(isPart(to) ? { pin: true } : {}) });
    };
    const id = (p) => (this.grid.get(...p) ? this.netsAt(p)[0] : key(...p));
    const joinTo = (p, t) => {
      const { net } = this.port(t, dirOf(t, p));
      const ok = ties.join(id(p), net);
      if (ok) link(p, t);
      say(p, t, net, !ok);
    };
    // The part at one end, if it connects there.
    const joinPart = (p, part) => {
      if (near(p, part) && this.port(part, dirOf(part, p))) joinTo(p, part);
    };
    const pieces = this.pieces();
    for (const { cells: run } of pieces) {
      for (let i = 1; i < run.length; i++) {
        const [a, b] = [run[i - 1], run[i]];
        const already = this.grid.get(...a) && this.grid.get(...b) && this.engine.wires.get(key(...a)).conn & (1 << dirOf(a, b));
        const ok = ties.join(id(a), id(b));
        if (ok) link(a, b);
        if (!ok) say(a, b, id(b), true);
        else if (!already) for (const p of [a, b]) if (this.grid.get(...p)) say(p, p, this.netsAt(p)[0]);
      }
    }
    // The end you aimed at first, then where you began, then the rest.
    for (const { cells: run, to } of pieces) if (to) joinPart(run.at(-1), to);
    for (const { cells: run, from } of pieces) if (from) joinPart(run[0], from);
    for (const [i, part] of this.via) joinPart(this.path[i], part);
    for (const { cells: run, from, to } of pieces) {
      const first = run[0], last = run.at(-1);
      const free = (p, prev) => {
        if (!this.grid.get(...p)) for (const t of this.loose(p, prev)) joinTo(p, t.to);
      };
      if (run.length === 1 && !from && !to) free(first, null);
      else {
        if (!from) free(first, run[1] || to);
        if (!to) free(last, run.at(-2) || from);
      }
    }
    return { cells, links };
  }

  // Keeps track of which gates' inputs and outputs a stroke brings together.
  // join(a, b) merges two nets (or new cells) unless that would tie a gate's
  // output to its own input.
  ties() {
    const loop = this.on && this.breaks.get(0) && same(this.on, this.breaks.get(0));
    const up = new Map(), pins = new Map();
    const find = (a) => {
      while (up.has(a)) a = up.get(a);
      return a;
    };
    const of = (a) => {
      if (!pins.has(a)) {
        const n = typeof a === 'number' ? this.engine.nets[a] : null;
        const gates = (list) => new Set((n ? list : []).map(([k]) => k).filter((k) => GATES.has(this.grid.cells.get(k).type)));
        pins.set(a, { ins: gates(n?.readers), outs: gates(n?.drivers) });
      }
      return pins.get(a);
    };
    return {
      join: (a, b) => {
        a = find(a);
        b = find(b);
        if (a === b) return true;
        const A = of(a), B = of(b);
        if (!loop && ([...A.ins].some((g) => B.outs.has(g)) || [...A.outs].some((g) => B.ins.has(g)))) return false;
        up.set(b, a);
        for (const g of B.ins) A.ins.add(g);
        for (const g of B.outs) A.outs.add(g);
        return true;
      },
    };
  }

  links() {
    return this.plan().links;
  }

  // Lay it. Returns true if the board changed.
  lay() {
    const { cells } = this.plan();
    let changed = false;
    for (const [k, bits] of cells) {
      const [x, y] = parseKey(k);
      const c = this.grid.get(x, y);
      if (!c) this.grid.set(x, y, { type: this.type, mask: bits });
      else if (masked(c) && (c.mask | bits) !== c.mask) this.grid.set(x, y, { ...c, mask: c.mask | bits });
      else continue;
      changed = true;
    }
    return changed;
  }
}

// --- Edits to the board around wires -----------------------------------------

// A wire with nothing on it yet, or joined on one side only.
function looseEnd(engine, [x, y], d) {
  const w = engine.wires.get(wireNode(key(x, y), engine.grid.get(x, y), d));
  return !!w && ones(w.conn) <= 1;
}

// After parts, bridges or a stamp land on `placed` ([x, y] cells), or a part
// turns: join them to wires that end there or were already pointing there.
// A wire that only passes by stays apart.
export function settlePlaced(engine, placed) {
  const { grid } = engine;
  engine.ensureBuilt();
  const mine = new Set(placed.map((p) => key(...p)));
  const add = new Map();
  for (const p of placed) {
    const c = grid.get(...p);
    if (!c) continue;
    for (let d = 0; d < 4; d++) {
      const q = step(p, d), n = grid.get(...q);
      if (!n || mine.has(key(...q)) || (!isWire(c) && !isWire(n))) continue;
      const kind = (cell, s) => {
        if (isWire(cell)) return wireKind(cell, s);
        const role = TYPES[cell.type].ports(cell)[s];
        return role === 'none' ? null : roleKind(role);
      };
      if (!kind(c, d) || kind(c, d) !== kind(n, opp(d))) continue;
      const willing = (cell, pos, s) => !isWire(cell) || opens(cell, s) || looseEnd(engine, pos, s);
      // a stamped lead that points straight at a wire joins it anywhere
      const lead = masked(c) && opens(c, d);
      if (!willing(c, p, d) || !(lead || willing(n, q, opp(d)))) continue;
      for (const [cell, pos, s] of [[c, p, d], [n, q, opp(d)]]) {
        if (masked(cell) && !opens(cell, s)) add.set(key(...pos), (add.get(key(...pos)) || 0) | (1 << s));
      }
    }
  }
  for (const [k, bits] of add) {
    const c = grid.cells.get(k);
    grid.set(...parseKey(k), { ...c, mask: c.mask | bits });
  }
}

// Take a cell away. Wires that joined a wire here close that side, so
// whatever goes in its place starts clean. They keep pointing at a removed
// part, so swapping a gate for another needs no rewiring.
export function eraseCell(grid, x, y) {
  const c = grid.get(x, y);
  if (!grid.remove(x, y)) return false;
  if (!isWire(c)) return true;
  for (let d = 0; d < 4; d++) {
    const q = step([x, y], d), n = grid.get(...q);
    if (masked(n) && opens(n, opp(d))) grid.set(...q, { ...n, mask: n.mask & ~(1 << opp(d)) });
  }
  return true;
}

// An erase drag. Like a wire, it's a plan until you let go: `cells` is what
// would go. One that starts on a wire takes only wires, so rubbing out a wire
// can't take the parts it runs between. `keep` says what may never go.
export class EraseStroke {
  constructor(grid, keep = () => false) {
    this.grid = grid;
    this.keep = keep;
    this.cells = new Map(); // "x,y" -> [x, y]
    this.at = null;
    this.wiresOnly = false;
  }

  start(x, y) {
    const c = this.grid.get(x, y);
    this.wiresOnly = !!c && isWire(c);
    this.at = [x, y];
    this.take(x, y);
  }

  take(x, y) {
    const c = this.grid.get(x, y);
    if (c && !this.keep(x, y) && !(this.wiresOnly && !isWire(c))) this.cells.set(key(x, y), [x, y]);
  }

  move(x, y) {
    let [cx, cy] = this.at;
    while (cx !== x || cy !== y) {
      if (Math.abs(x - cx) >= Math.abs(y - cy)) cx += Math.sign(x - cx);
      else cy += Math.sign(y - cy);
      this.take(cx, cy);
    }
    this.at = [x, y];
  }

  // Do it. Returns true if anything went.
  apply() {
    for (const [x, y] of this.cells.values()) eraseCell(this.grid, x, y);
    return this.cells.size > 0;
  }
}
