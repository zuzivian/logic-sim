// Drawing a wire (trace or bus) with a drag. The stroke is only a plan until
// it is dropped: the board doesn't change while you drag, so it can be
// previewed, taken back by dragging backwards, or thrown away.
//
// Rules:
// - A wire never replaces anything. On a part it stops; if the drag goes on
//   straight from one of the part's inputs to its output (or back) a new
//   piece starts on the far side; otherwise it goes round.
// - Every cell on the way is filled, however fast the pointer moved.
// - links() lists each net the wire would touch: `ok` where it starts and
//   ends (and for spare gate inputs), not ok where it brushes or crosses a
//   live net in between.
import { DIRS, TYPES, opp, wireNode, wireKind, roleKind, isInput, isOutput } from './engine.js';
import { key } from './grid.js';

export const WIRE_TOOLS = new Set(['trace', 'bus']);

const STEP = 10, TURN = 4; // route costs
const TOUCH = 30; // passing beside someone else's net
const CROSS = 60; // running over an existing wire
const MARGIN = 6; // how far a detour may stray

const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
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
    this.at = null; // the pointer's last cell
    this.on = null; // the part under the pointer
    this.blocked = null; // where the wire can't follow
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
      // A wobble that comes back beside the wire: its cells would touch anyway.
      const n = this.path.length;
      const back = this.path[n - 3];
      if (back && near(back, p) && !this.breaks.has(n - 1) && !this.breaks.has(n - 2) && !this.grid.get(...last) && !this.grid.get(...this.path[n - 2])) this.cut(n - 2);
      this.path.push(p);
    } else if (from && this.through(from, last, p)) {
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

  // Everything next to a cell that a wire there would join.
  touches(p) {
    const out = [];
    for (let d = 0; d < 4; d++) {
      const n = [p[0] + DIRS[d][0], p[1] + DIRS[d][1]];
      const port = this.port(n, opp(d));
      if (port) out.push({ from: p, to: n, net: port.net });
    }
    return out;
  }

  // Cheapest way from a to b (cells after a; without b if b is a part).
  // Prefers straight runs and keeps clear of other nets.
  route(a, b) {
    const goalOpen = this.open(b);
    const own = new Set();
    for (const p of [a, b]) {
      for (const t of this.touches(p)) own.add(t.net);
      for (let d = 0; d < 4; d++) if (this.port(p, d)) own.add(this.port(p, d).net);
    }
    const x0 = Math.min(a[0], b[0]) - MARGIN, x1 = Math.max(a[0], b[0]) + MARGIN;
    const y0 = Math.min(a[1], b[1]) - MARGIN, y1 = Math.max(a[1], b[1]) + MARGIN;
    const n = this.path.length;
    const heading = n > 1 && !this.breaks.has(n - 1) ? dirOf(this.path[n - 2], this.path[n - 1]) : -1;
    const wide = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    const order = wide ? [0, 2, 1, 3] : [1, 3, 0, 2]; // ties: the long side first
    const extra = new Map(); // cell -> cost of being there
    const costAt = (p) => {
      const k = key(...p);
      if (!extra.has(k)) {
        let c = this.grid.get(...p) ? CROSS : 0;
        if (!c) for (const t of this.touches(p)) if (!own.has(t.net)) c += TOUCH;
        extra.set(k, c);
      }
      return extra.get(k);
    };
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

  // Every net the wire would join: { from, to, net, ok }.
  links() {
    const out = [];
    for (const { cells, from, to } of this.pieces()) {
      const all = cells.flatMap((p) => {
        const c = this.grid.get(...p);
        return c ? [{ from: p, to: p, net: this.engine.wires.get(wireNode(key(...p), c, 0)).net }] : this.touches(p);
      });
      const at = (p, part) => {
        const here = all.filter((l) => l.from === p);
        if (this.grid.get(...p)) return here; // already on a wire
        const its = part ? here.filter((l) => l.to[0] === part[0] && l.to[1] === part[1]) : here;
        return its.length ? its : part ? [] : here;
      };
      const ends = [...at(cells[0], from), ...at(cells.at(-1), to)];
      const meant = new Set(ends.map((l) => l.net));
      for (const l of ends) if (!out.some((o) => o.ok && o.from === l.from && o.to[0] === l.to[0] && o.to[1] === l.to[1])) out.push({ ...l, ok: true });
      // An unwired gate input isn't a clash: the wire simply feeds it too.
      const idle = (n) => !this.engine.nets[n].wires.length && !this.engine.nets[n].drivers.length;
      for (const l of all) if (!meant.has(l.net)) out.push({ ...l, ok: idle(l.net) });
    }
    return out;
  }
}
