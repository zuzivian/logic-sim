// Wires connect only where they were drawn; boards from before that keep the
// old rule. Random boards and strokes, checked against independent models.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Grid, key, parseKey } from '../src/core/grid.js';
import { Engine, DIRS, TYPES, opp, wireKind, wireNode, roleKind } from '../src/core/engine.js';
import { WireStroke, settlePlaced, eraseCell } from '../src/core/wiring.js';
import { boardToData, dataToBoard, packBoard, unpackBoard, encodeCell, decodeCell } from '../src/core/serialize.js';
import { History } from '../src/core/history.js';
import { makeIP } from '../src/core/career.js';
import { EXAMPLES } from '../src/core/examples.js';
import { LEVELS, levelById } from '../src/core/campaign.js';
import { GPU_SOLUTION } from '../src/core/chapter6.js';
import { GUIDES, applyGuide } from '../src/core/guide.js';

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (rand, list) => list[Math.floor(rand() * list.length)];

// --- Models ------------------------------------------------------------------
class Sets {
  constructor() { this.up = new Map(); }
  add(a) { if (!this.up.has(a)) this.up.set(a, a); return a; }
  find(a) { while (this.up.get(this.add(a)) !== a) a = this.up.get(a); return a; }
  join(a, b) { this.up.set(this.find(a), this.find(b)); }
  // Every group of two or more, as sorted text.
  groups() {
    const m = new Map();
    for (const a of this.up.keys()) { const r = this.find(a); m.set(r, [...(m.get(r) || []), a]); }
    return [...m.values()].map((g) => g.sort().join(' ')).sort();
  }
}
// A cell's node on side d, and the kind of signal there; null if nothing connects.
const nodeAt = (grid, [x, y], d) => {
  const c = grid.get(x, y);
  if (!c) return null;
  if (TYPES[c.type].wire) return { id: wireNode(key(x, y), c, d), kind: wireKind(c, d) };
  const role = TYPES[c.type].ports(c)[d];
  return role === 'none' ? null : { id: `${key(x, y)}:${d}`, kind: roleKind(role) };
};
// The rule before masks: whatever touches, joins.
function touchNets(grid) {
  const s = new Sets();
  for (const k of grid.cells.keys()) {
    const p = parseKey(k);
    for (let d = 0; d < 4; d++) {
      const a = nodeAt(grid, p, d);
      if (!a) continue;
      s.add(a.id);
      const b = nodeAt(grid, [p[0] + DIRS[d][0], p[1] + DIRS[d][1]], opp(d));
      if (b && b.kind === a.kind) s.join(a.id, b.id);
    }
  }
  return s;
}
function engineNets(grid) {
  const e = new Engine(grid);
  e.build();
  const s = new Sets();
  const first = new Map();
  const put = (id, n) => { if (first.has(n)) s.join(id, first.get(n)); else first.set(n, s.add(id)); };
  for (const [id, w] of e.wires) put(id, w.net);
  for (const [id, n] of e.portNet) put(id, n);
  return s;
}
const nets = (grid) => engineNets(grid).groups();

const PARTS = [
  () => ({ type: 'switch', on: true }), () => ({ type: 'lamp' }), (d) => ({ type: 'nand', dir: d }), (d) => ({ type: 'not', dir: d }),
  (d) => ({ type: 'dff', dir: d }), (d) => ({ type: 'join', dir: d, bit: 1 }), (d) => ({ type: 'reg', dir: d }), () => ({ type: 'display' }),
];
const WIRES = [() => ({ type: 'bridge' }), () => ({ type: 'busbridge' }), (d) => ({ type: 'xover', dir: d }), () => ({ type: 'bus' })];
function randomBoard(rand, size, density) {
  const g = new Grid();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (rand() > density) continue;
    const r = rand(), d = Math.floor(rand() * 4);
    g.set(x, y, r < 0.55 ? { type: 'trace' } : pick(rand, r < 0.75 ? WIRES : PARTS)(d));
  }
  return g;
}
const walk = (rand, size) => {
  const pts = [[Math.floor(rand() * size), Math.floor(rand() * size)]];
  for (let n = 1 + Math.floor(rand() * 5); n > 0; n--) {
    const [x, y] = pts.at(-1);
    pts.push(pick(rand, [[Math.floor(rand() * size), y], [x, Math.floor(rand() * size)], [Math.floor(rand() * size), Math.floor(rand() * size)]]));
  }
  return pts;
};
function draw(grid, pts, type = 'trace') {
  const e = new Engine(grid);
  const s = new WireStroke(e, type);
  s.start(...pts[0]);
  for (const p of pts.slice(1)) s.move(...p);
  if (pts.length % 2) s.aim(); // as the app does before showing it
  const plan = { path: s.path.map((p) => [...p]), pieces: s.pieces(), links: s.links(), added: s.added(), via: [...s.via.keys()] };
  s.lay();
  return plan;
}

// --- Old boards ----------------------------------------------------------------
test('boards with no masks have exactly the nets of the old touch rule', async () => {
  const boards = [];
  for (const it of JSON.parse(readFileSync(new URL('../gallery.json', import.meta.url), 'utf8')).items) boards.push([`gallery ${it.id}`, dataToBoard(await unpackBoard(it.link.slice(3))).grid]);
  for (const ex of EXAMPLES) boards.push([ex.id, ex.build().grid]);
  for (const l of LEVELS) boards.push([`starter ${l.id}`, l.build()]);
  for (const [id, guide] of Object.entries(GUIDES)) boards.push([`guide ${id}`, applyGuide(guide, levelById(id).build())]);
  for (const [id, cells] of Object.entries(GPU_SOLUTION)) {
    const g = new Grid();
    for (const [x, y, c] of cells) g.set(x, y, typeof c === 'string' ? decodeCell(c) : c);
    boards.push([`solution ${id}`, g]);
  }
  const cpu = new Grid();
  for (const [x, y, c] of JSON.parse(readFileSync(new URL('./fixtures/lm8-cpu.json', import.meta.url), 'utf8'))) cpu.set(x, y, decodeCell(c));
  boards.push(['cpu', cpu]);
  for (let i = 0; i < 300; i++) boards.push([`random ${i}`, randomBoard(rng(i), 10, 0.3 + (i % 7) / 10)]);
  for (const [name, g] of boards) {
    for (const c of g.cells.values()) assert.equal(c.mask, undefined, name);
    assert.deepEqual(nets(g), touchNets(g).groups(), name);
  }
});

test('an old wire code still means "joins what it touches", and is written back the same', () => {
  assert.deepEqual([decodeCell('t'), decodeCell('u')], [{ type: 'trace' }, { type: 'bus' }]);
  assert.deepEqual([encodeCell({ type: 'trace' }), encodeCell({ type: 'bus' })], ['t', 'u']);
});

// --- Drawn strokes ---------------------------------------------------------------
test('a stroke joins exactly its path, its ends and what it was dragged onto', () => {
  let strokes = 0, links = 0, quiet = 0;
  for (let i = 0; i < 400; i++) {
    const rand = rng(1000 + i), size = 9;
    const g = randomBoard(rand, size, (i % 5) / 10);
    for (let n = 0; n < 6; n++) {
      const type = rand() < 0.8 ? 'trace' : 'bus';
      const pts = walk(rand, size);
      const want = engineNets(g);
      const before = new Map([...g.cells].map(([k, c]) => [k, c.mask]));
      const plan = draw(g, pts, type);
      const why = `board ${i} stroke ${n} ${type} ${JSON.stringify(pts)}`;
      // what the plan says: the pieces of the path, plus the links it shows
      const node = (p, d) => nodeAt(g, p, d).id;
      const side = (a, b) => DIRS.findIndex(([dx, dy]) => a[0] + dx === b[0] && a[1] + dy === b[1]);
      for (const p of plan.added) want.add(key(...p));
      for (const { cells } of plan.pieces) for (let j = 1; j < cells.length; j++) {
        if (!plan.links.some((l) => l.no && String(l.from) === String(cells[j - 1]) && String(l.to) === String(cells[j]))) want.join(key(...cells[j - 1]), key(...cells[j]));
      }
      const ends = new Set(plan.pieces.flatMap(({ cells }) => [key(...cells[0]), key(...cells.at(-1))]));
      for (const v of plan.via) ends.add(key(...plan.path[v]));
      for (const l of plan.links) {
        if (l.no) continue;
        links++;
        const crossing = key(...l.from) === key(...l.to);
        assert.ok(crossing ? before.has(key(...l.from)) : ends.has(key(...l.from)), `${why}: joins ${l.to} from the middle of the wire`);
        if (!crossing) want.join(key(...l.from), node(l.to, side(l.to, l.from)));
      }
      assert.deepEqual(nets(g), want.groups(), why);
      for (const [k, m] of before) if (m === undefined) assert.equal(g.cells.get(k).mask, undefined, `${why}: ${k} is an old wire and stays one`);
      strokes++;
      if (!plan.links.length) quiet++;
    }
  }
  assert.ok(strokes === 2400 && links > 2000 && quiet > 100, `${strokes} strokes, ${links} links, ${quiet} joined nothing`);
});

test('eight wires packed side by side stay eight nets, dragged or tapped', () => {
  for (const type of ['trace', 'bus']) for (const mode of ['drag', 'back', 'tap', 'open']) {
    const g = new Grid();
    const src = type === 'bus' ? { type: 'const', value: 1 } : { type: 'switch', on: true };
    for (let y = 0; y < 8; y++) { g.set(0, y, { ...src }); g.set(9, y, { type: type === 'bus' ? 'display' : 'lamp' }); }
    for (let y = 0; y < 8; y++) {
      if (mode === 'drag') draw(g, [[0, y], [9, y]], type);
      if (mode === 'back') draw(g, [[9, y], [0, y]], type);
      if (mode === 'open') draw(g, [[1, y], [8, y]], type);
      if (mode === 'tap') for (let x = 1; x < 9; x++) draw(g, [[x, y]], type);
    }
    const e = new Engine(g);
    e.build();
    assert.equal(new Set([...e.wires.values()].map((w) => w.net)).size, 8, `${type} ${mode}`);
    for (let y = 0; y < 8; y++) assert.equal(e.portNet.get(`9,${y}:2`), e.portNet.get(`0,${y}:0`), `${type} ${mode} row ${y}`);
  }
});

// --- Save, share, undo, IP ---------------------------------------------------------
test('drawn boards keep their nets through save, share, undo and an IP block', async () => {
  for (let i = 0; i < 60; i++) {
    const rand = rng(5000 + i);
    const g = randomBoard(rand, 9, 0.2);
    const h = new History();
    h.reset(boardToData(g));
    const seen = [nets(g)];
    for (let n = 0; n < 5; n++) {
      draw(g, walk(rand, 9));
      if (h.commit(boardToData(g))) seen.push(nets(g));
    }
    const shared = dataToBoard(await unpackBoard(await packBoard(boardToData(g)))).grid;
    assert.deepEqual(boardToData(shared), boardToData(g));
    assert.deepEqual(nets(shared), nets(g));
    for (let j = seen.length - 2; j >= 0; j--) assert.deepEqual(nets(dataToBoard(h.undo()).grid), seen[j], `board ${i} undo to ${j}`);
    const ip = makeIP('x', g, encodeCell);
    if (!ip) continue;
    const inner = new Grid(), stamp = new Grid();
    for (const [x, y, c] of ip.cells) { inner.set(x, y, decodeCell(c)); stamp.set(x + 20, y + 5, decodeCell(c)); }
    settlePlaced(new Engine(stamp), ip.cells.map(([x, y]) => [x + 20, y + 5]));
    const moved = nets(inner).map((s) => s.split(' ').map((id) => id.replace(/^(-?\d+),(-?\d+)/, (_, x, y) => `${+x + 20},${+y + 5}`)).sort().join(' ')).sort();
    assert.deepEqual(nets(stamp), moved);
  }
});

// --- Editing around drawn wires -------------------------------------------------------
const place = (g, x, y, c) => { g.set(x, y, c); settlePlaced(new Engine(g), [[x, y]]); };
const net = (g, id) => { const e = new Engine(g); e.build(); return e.wires.get(id)?.net ?? e.portNet.get(id); };

test('a part joins wires that end at it, not ones that pass', () => {
  const g = new Grid();
  draw(g, [[0, 0], [4, 0]]); // ends where the gate goes
  draw(g, [[0, 1], [9, 1]]); // passes under it
  place(g, 5, 0, { type: 'nand', dir: 0 });
  assert.equal(net(g, '5,0:2'), net(g, '4,0'));
  assert.notEqual(net(g, '5,0:1'), net(g, '5,1'));
});

test('turning a part right round, or swapping it, keeps its wires', () => {
  const g = new Grid();
  g.set(5, 0, { type: 'not', dir: 0 });
  draw(g, [[0, 0], [5, 0]]);
  draw(g, [[5, 0], [9, 0]]);
  draw(g, [[0, 1], [9, 1]]);
  const was = nets(g);
  for (let d = 1; d <= 4; d++) {
    place(g, 5, 0, { type: 'not', dir: d & 3 });
    if (d < 4) assert.notEqual(net(g, `5,0:${d}`), undefined);
    assert.notEqual(net(g, '4,0'), net(g, '4,1'));
  }
  assert.deepEqual(nets(g), was);
  eraseCell(g, 5, 0);
  place(g, 5, 0, { type: 'not', dir: 0 });
  assert.deepEqual(nets(g), was);
});

test('a hole rubbed in a wire is mended by a tap, and a new wire through it stays apart', () => {
  const g = new Grid();
  draw(g, [[0, 0], [8, 0]]);
  eraseCell(g, 4, 0);
  assert.notEqual(net(g, '3,0'), net(g, '5,0'));
  const h = dataToBoard(boardToData(g)).grid;
  draw(g, [[4, 0]]);
  assert.equal(net(g, '3,0'), net(g, '5,0'));
  draw(h, [[4, -3], [4, 3]]);
  assert.equal(new Set([net(h, '3,0'), net(h, '4,0'), net(h, '5,0')]).size, 3);
});

test('a branch rubbed out leaves no hidden joint behind', () => {
  const g = new Grid();
  draw(g, [[0, 0], [8, 0]]);
  draw(g, [[4, 0], [4, 3]]);
  eraseCell(g, 4, 1);
  assert.equal(g.get(4, 0).mask, 0b0101);
  place(g, 4, 1, { type: 'lamp' });
  assert.notEqual(net(g, '4,1:3'), net(g, '4,0'), 'the wire only passes the lamp now');
  assert.equal(net(g, '4,1:1'), net(g, '4,2'), 'the stub below still ends at it');
});

test('a bridge on a crossing parts the two wires and leaves neighbours alone', () => {
  for (const first of ['wires', 'bridge']) {
    const g = new Grid();
    if (first === 'bridge') place(g, 4, 0, { type: 'bridge' });
    draw(g, [[0, 0], [8, 0]]);
    draw(g, [[4, -4], [4, 4]]);
    if (first === 'wires') {
      assert.equal(net(g, '3,0'), net(g, '4,1'), 'dragged across: joined');
      place(g, 4, 0, { type: 'bridge' });
    }
    assert.equal(net(g, '3,0'), net(g, '5,0'));
    assert.equal(net(g, '4,-1'), net(g, '4,1'));
    assert.notEqual(net(g, '3,0'), net(g, '4,1'));
    draw(g, [[5, -4], [5, -1]]); // tight beside the crossing wire
    assert.notEqual(net(g, '5,-2'), net(g, '4,-2'), first);
  }
  const g = new Grid(); // a bridge put in a wire that runs beside another
  draw(g, [[0, 0], [8, 0]]);
  draw(g, [[0, 1], [8, 1]]);
  place(g, 4, 0, { type: 'bridge' });
  assert.equal(net(g, '3,0'), net(g, '5,0'));
  assert.notEqual(net(g, '4,0#v'), net(g, '4,1'));
});

test('a stamped block joins at its loose leads, not along its sides', () => {
  const src = new Grid();
  src.set(0, 0, { type: 'switch', on: false });
  src.set(4, 0, { type: 'not', dir: 0 });
  src.set(8, 0, { type: 'lamp' });
  draw(src, [[0, 0], [4, 0]]);
  draw(src, [[4, 0], [8, 0]]);
  const ip = makeIP('inv', src, encodeCell);
  const g = new Grid();
  draw(g, [[0, 0], [3, 0]]); // ends at the block's input
  draw(g, [[0, 1], [15, 1]]); // runs along its side
  for (const [x, y, c] of ip.cells) g.set(x + 4, y, decodeCell(c));
  settlePlaced(new Engine(g), ip.cells.map(([x, y]) => [x + 4, y]));
  assert.equal(net(g, '3,0'), net(g, '4,0'));
  assert.notEqual(net(g, '4,0'), net(g, '4,1'));
});
