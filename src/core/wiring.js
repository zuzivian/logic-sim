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
  // Prefers straight runs and keeps off other wires.
  route(a, b) {
    const goalOpen = this.open(b);
    const x0 = Math.min(a[0], b[0]) - MARGIN, x1 = Math.max(a[0], b[0]) + MARGIN;
    const y0 = Math.min(a[1], b[1]) - MARGIN, y1 = Math.max(a[1], b[1]) + MARGIN;
    const n = this.path.length;
    const heading = n > 1 && !this.breaks.has(n - 1) ? dirOf(this.path[n - 2], this.path[n - 1]) : -1;
    const wide = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    const order = wide ? [0, 2, 1, 3] : [1, 3, 0, 2]; // ties: the long side first
    const costAt = (p) => (this.grid.get(...p) ? CROSS : 0);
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
          if (isGoal ? !goalOpen && !this.port(b, opp(d)) : !this.open(p)) continue;
          const c = cost + STEP + (s.d >= 0 && s.d !== d ? TURN : 0) + (isGoal ? 0 : costAt(p));
          (buckets[c] ||= []).push({ p, d, prev: s });
        }
      }
    }
    return [];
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

  // What dropping the wire does: `cells` maps each cell to the sides it opens,
  // `links` lists every net it joins as { from, to, net }.
  plan() {
    const cells = new Map(this.path.map((p) => [key(...p), 0]));
    const links = [];
    const open = (p, d) => {
      const c = this.grid.get(...p), k = key(...p);
      if (!c || (masked(c) && isWire(c))) cells.set(k, (cells.get(k) || 0) | (1 << d));
    };
    const link = (a, b) => {
      const d = dirOf(a, b);
      open(a, d);
      open(b, opp(d));
    };
    const say = (from, to, net) => {
      if (!links.some((l) => same(l.from, from) && same(l.to, to))) links.push({ from, to, net });
    };
    const joinTo = (p, t) => {
      link(p, t);
      say(p, t, this.port(t, dirOf(t, p)).net);
    };
    // The part at one end, if it connects there.
    const joinPart = (p, part) => {
      if (near(p, part) && this.port(part, dirOf(part, p))) joinTo(p, part);
    };
    for (const { cells: run, from, to } of this.pieces()) {
      for (let i = 1; i < run.length; i++) {
        const [a, b] = [run[i - 1], run[i]];
        const already = this.grid.get(...a) && this.grid.get(...b) && this.engine.wires.get(key(...a)).conn & (1 << dirOf(a, b));
        link(a, b);
        if (!already) for (const p of [a, b]) if (this.grid.get(...p)) say(p, p, this.netsAt(p)[0]);
      }
      const first = run[0], last = run.at(-1);
      const tap = run.length === 1 && !from && !to;
      if (from) joinPart(first, from);
      if (to) joinPart(last, to);
      const free = (p, prev) => {
        if (!this.grid.get(...p)) for (const t of this.loose(p, prev)) joinTo(p, t.to);
      };
      if (tap) free(first, null);
      else {
        if (!from) free(first, run[1] || to);
        if (!to) free(last, run.at(-2) || from);
      }
    }
    for (const [i, part] of this.via) joinPart(this.path[i], part);
    return { cells, links };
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
