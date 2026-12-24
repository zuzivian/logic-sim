// Built-in example boards. Each builder returns { grid, meta }, where meta
// may carry `readouts`: rows of switches or lamps to show as binary numbers.
//
// The adders share one hand-routed full-adder block. A gate takes inputs on
// its back and both sides, and nets are wired-OR, so:
//   sum   = XOR(a, b, c)                       (XOR is parity)
//   carry = AND(a,b) | AND(a,c) | AND(b,c)     (three outputs on one net)
// Both are a single gate deep, so each stage adds one tick to the ripple.
import { Grid } from './grid.js';
import { parseLayout } from './layout.js';

const T = () => ({ type: 'trace' });
const BR = () => ({ type: 'bridge' });
const SW = () => ({ type: 'switch', on: false });
const LAMP = () => ({ type: 'lamp' });
const SOUTH = 1;

function painter(grid) {
  const put = (x, y, cell) => grid.set(x, y, cell);
  const hline = (x0, x1, y, make = T) => {
    for (let x = x0; x <= x1; x++) put(x, y, make());
  };
  const vline = (x, y0, y1, make = T) => {
    for (let y = y0; y <= y1; y++) put(x, y, make());
  };
  const label = (x, y, text, align) => put(x, y, { type: 'label', text, ...(align ? { align } : {}) });
  return { put, hline, vline, label };
}

// One full-adder block with its top-left rail cell at (X, Y).
//
//   row Y-4   A switch (col 3)        row Y-2  B switch (col 5)
//   row Y     rail A    row Y+2 rail B    row Y+4 rail C (carry in)
//   rows Y+1..Y+6  taps down from the rails; bridges where taps cross rails
//   row Y+6   AND AND AND . XOR  (all facing south)
//   row Y+8   carry bus (wired-OR of the three ANDs), leaves at col 0
//   row Y+10  sum lamp (col 8)
//
// Returns the cells of interest.
function fullAdderBlock(p, X, Y) {
  const at = (dx, dy) => [X + dx, Y + dy];
  // Rails.
  p.hline(X, X + 10, Y);
  p.hline(X, X + 10, Y + 2);
  p.hline(X, X + 10, Y + 4);
  // Taps: A at cols 2, 8; B at cols 0, 6; C at cols 4, 10.
  for (const c of [2, 8]) {
    p.vline(X + c, Y + 1, Y + 5);
    p.put(X + c, Y + 2, BR());
    p.put(X + c, Y + 4, BR());
  }
  p.put(X + 2, Y + 6, T()); // col 8 ends above the XOR's back
  for (const c of [0, 6]) {
    p.vline(X + c, Y + 3, Y + 6);
    p.put(X + c, Y + 4, BR());
  }
  for (const c of [4, 10]) p.vline(X + c, Y + 5, Y + 6);
  // Gates and their side leads.
  for (const c of [1, 3, 5]) p.put(X + c, Y + 6, { type: 'and', dir: SOUTH });
  p.put(X + 8, Y + 6, { type: 'xor', dir: SOUTH });
  p.put(X + 7, Y + 6, T());
  p.put(X + 9, Y + 6, T());
  // Carry: three AND outputs joined on one net.
  for (const c of [1, 3, 5]) p.put(X + c, Y + 7, T());
  p.hline(X, X + 5, Y + 8);
  // Sum down to its lamp.
  p.vline(X + 8, Y + 7, Y + 9);
  p.put(X + 8, Y + 10, LAMP());
  // Inputs from above: A drops straight onto rail A; B crosses rail A on a bridge.
  p.put(X + 3, Y - 4, SW());
  p.vline(X + 3, Y - 3, Y - 1);
  p.put(X + 5, Y - 2, SW());
  p.put(X + 5, Y - 1, T());
  p.put(X + 5, Y, BR());
  p.put(X + 5, Y + 1, T());
  return {
    a: at(3, -4),
    b: at(5, -2),
    sum: at(8, 10),
    carryRail: at(10, 4), // where carry-in attaches (from the right)
    carryOut: at(0, 8), // left end of the carry bus
  };
}

// Route a carry bus out of a block: left two cells, then down to a lamp.
function carryToLamp(p, X, Y) {
  p.hline(X - 2, X - 1, Y + 8);
  p.put(X - 2, Y + 9, T());
  p.put(X - 2, Y + 10, LAMP());
  return [X - 2, Y + 10];
}

// An N-bit ripple-carry adder: N full-adder blocks side by side, most
// significant bit on the left, each carry running left into the next block.
export function adderN(bits, title = `${bits}-bit adder`) {
  const grid = new Grid();
  const p = painter(grid);
  const Y = 0;
  const PITCH = 13;
  const top = bits - 1;
  const blocks = [];
  for (let bit = top; bit >= 0; bit--) {
    const X = 2 + (top - bit) * PITCH;
    blocks[bit] = { X, ...fullAdderBlock(p, X, Y) };
  }
  // Ripple: each block's carry runs left and up into the next block's rail C.
  for (let bit = 0; bit < top; bit++) {
    const { X } = blocks[bit];
    p.hline(X - 2, X - 1, Y + 8);
    p.vline(X - 2, Y + 4, Y + 7);
  }
  const cOut = carryToLamp(p, blocks[top].X, Y);

  const left = blocks[top].X - 6;
  p.label(left, Y - 4, 'A');
  p.label(left, Y - 2, 'B');
  p.label(left, Y + 10, 'A+B');
  p.label(left, Y - 7, `${bits}-bit ripple-carry adder · flip A and B, watch the carry ripple left`);
  for (let bit = top; bit >= 0; bit--) {
    const { X } = blocks[bit];
    p.label(X + 3, Y - 5, String(1 << bit), 'center');
    p.label(X + 8, Y + 11, String(1 << bit), 'center');
  }
  p.label(cOut[0], cOut[1] + 1, String(1 << bits), 'center');

  const order = blocks.map((_, i) => top - i);
  const io = {
    a: order.map((b) => blocks[b].a),
    b: order.map((b) => blocks[b].b),
    out: [cOut, ...order.map((b) => blocks[b].sum)],
  };
  return {
    grid,
    meta: {
      title,
      readouts: [
        { label: 'A', cells: io.a },
        { label: 'B', cells: io.b },
        { label: 'A+B', cells: io.out, result: true },
      ],
    },
    io, // handy for tests and challenges
  };
}

export const adder4 = () => adderN(4, '4-bit adder');

export function fullAdder() {
  const grid = new Grid();
  const p = painter(grid);
  const X = 3, Y = 0;
  const blk = fullAdderBlock(p, X, Y);
  const cin = [X + 11, Y + 4];
  p.put(...cin, SW());
  const cout = carryToLamp(p, X, Y);
  p.label(X - 1, Y - 4, 'A', 'center');
  p.label(X + 7, Y - 2, 'B', 'center');
  p.label(X + 13, Y + 4, 'Cin');
  p.label(cout[0], cout[1] + 1, 'Cout', 'center');
  p.label(X + 8, Y + 11, 'Sum', 'center');
  p.label(X - 2, Y - 7, 'Full adder · sum = XOR of all three · carry = any two (three ANDs on one net)');
  return {
    grid,
    meta: {
      title: 'Full adder',
      readouts: [
        { label: 'A', cells: [blk.a] },
        { label: 'B', cells: [blk.b] },
        { label: 'Cin', cells: [cin] },
        { label: 'Cout Sum', cells: [cout, blk.sum], result: true },
      ],
    },
    io: { a: blk.a, b: blk.b, cin, sum: blk.sum, cout },
  };
}

export function halfAdder() {
  const grid = new Grid();
  const p = painter(grid);
  // Rails A (row 0) and B (row 2); taps A, B, A feed AND and XOR side inputs.
  p.hline(0, 4, 0);
  p.hline(0, 4, 2);
  for (const c of [0, 4]) {
    p.vline(c, 1, 4);
    p.put(c, 2, BR());
  }
  p.vline(2, 3, 4);
  p.put(1, 4, { type: 'and', dir: SOUTH });
  p.put(3, 4, { type: 'xor', dir: SOUTH });
  p.put(1, 5, T());
  p.put(3, 5, T());
  p.put(1, 6, LAMP());
  p.put(3, 6, LAMP());
  p.put(-1, 0, SW());
  p.put(-1, 2, SW());
  p.label(-3, 0, 'A');
  p.label(-3, 2, 'B');
  p.label(1, 7, 'Carry', 'center');
  p.label(3, 8, 'Sum', 'center');
  p.label(-3, -2, 'Half adder · XOR gives the sum bit, AND gives the carry');
  return {
    grid,
    meta: {
      title: 'Half adder',
      readouts: [
        { label: 'A', cells: [[-1, 0]] },
        { label: 'B', cells: [[-1, 2]] },
        { label: 'Carry Sum', cells: [[1, 6], [3, 6]], result: true },
      ],
    },
    io: { a: [-1, 0], b: [-1, 2], carry: [1, 6], sum: [3, 6] },
  };
}

// Memory parts: an SR latch and a D flip-flop, each with toggles and lamps.
export function memory() {
  const grid = new Grid();
  const p = painter(grid);
  const E = 0;
  // SR latch facing east at (4,1): S from the north toggle, R from the south.
  p.put(4, 1, { type: 'latch', dir: E });
  p.put(4, -1, SW()); p.put(4, 0, T());
  p.put(4, 3, SW()); p.put(4, 2, T());
  p.hline(5, 6, 1); p.put(7, 1, LAMP());
  p.hline(2, 3, 1); p.put(1, 1, LAMP());
  p.label(5, -1, 'S'); p.label(5, 3, 'R');
  p.label(7, 2, 'Q', 'center'); p.label(1, 2, 'Q̄', 'center');
  p.label(0, -4, 'SR latch · S sets, R resets, otherwise it remembers');
  // D flip-flop facing east at (15,1): D from the west, clock from the north.
  p.put(15, 1, { type: 'dff', dir: E });
  p.put(13, 1, SW()); p.put(14, 1, T());
  p.put(15, -1, SW()); p.put(15, 0, T());
  p.hline(16, 17, 1); p.put(18, 1, LAMP());
  p.put(15, 2, T()); p.put(15, 3, LAMP());
  p.label(12, 2, 'D', 'center'); p.label(16, -1, 'clock');
  p.label(18, 2, 'Q', 'center'); p.label(16, 3, 'Q̄');
  p.label(12, -4, 'D flip-flop · Q copies D when the clock goes on');
  return {
    grid,
    meta: {
      title: 'Memory parts',
      readouts: [
        { label: 'S R', cells: [[4, -1], [4, 3]] },
        { label: 'Latch Q', cells: [[7, 1]], result: true },
        { label: 'D clk', cells: [[13, 1], [15, -1]] },
        { label: 'Flip-flop Q', cells: [[18, 1]], result: true },
      ],
    },
  };
}

// 4-bit register: four D flip-flops on one clock line. Set D, then flip
// "load" on to copy all four bits at once; they hold until the next load.
export function register4() {
  const grid = new Grid();
  const p = painter(grid);
  const io = { d: [], q: [], load: [0, -4] };
  p.put(0, -4, SW());
  p.vline(0, -3, 10); // clock spine
  for (let i = 0; i < 4; i++) {
    const y = 4 * i; // most significant bit on top
    p.put(2, y, SW()); p.put(3, y, T());
    p.put(4, y, { type: 'dff', dir: 0 });
    p.put(5, y, T()); p.put(6, y, LAMP());
    p.hline(1, 4, y - 2); p.put(4, y - 1, T()); // clock into the north side
    p.label(8, y, String(8 >> i));
    io.d.push([2, y]);
    io.q.push([6, y]);
  }
  p.label(1, -4, 'load');
  p.label(2, -7, '4-bit register · set D, flip load on to store');
  return {
    grid,
    meta: {
      title: '4-bit register',
      readouts: [
        { label: 'D', cells: io.d },
        { label: 'Stored', cells: io.q, result: true },
      ],
    },
    io,
  };
}

// 4-bit ripple counter: each flip-flop feeds its not-Q back to D (so it
// flips on every clock edge) and clocks the next bit on its way down.
export function counter4(period = 8) {
  const grid = new Grid();
  const p = painter(grid);
  const x0 = 10;
  const io = { q: [], clock: [x0 + 2, 0] };
  p.put(x0 + 2, 0, { type: 'clock', period });
  p.put(x0 + 1, 0, T());
  for (let i = 0; i < 4; i++) {
    const x = x0 - 3 * i; // bit 0 on the right
    p.put(x, 0, { type: 'dff', dir: 1 }); // faces south: D north, clock east, not-Q west
    p.put(x - 1, 0, T()); p.put(x - 1, -1, T()); p.put(x, -1, T()); // not-Q back to D
    if (i < 3) p.put(x - 2, 0, T()); // ...and on to the next bit's clock
    p.put(x, 1, T()); p.put(x, 2, LAMP());
    p.label(x, 3, String(1 << i), 'center');
    io.q.unshift([x, 2]);
  }
  p.label(x0 - 10, -4, '4-bit counter · each bit flips when the one to its right turns off');
  return {
    grid,
    meta: { title: '4-bit counter', readouts: [{ label: 'Count', cells: io.q, result: true }] },
    io,
  };
}

// Bus & display: four toggles join onto a bus, a 7-segment display shows
// the number, and four splits read each bit back out to lamps.
export function busDisplay() {
  const grid = new Grid();
  const p = painter(grid);
  const io = { in: [], out: [], display: [13, 0] };
  p.hline(0, 12, 0, () => ({ type: 'bus' }));
  p.put(13, 0, { type: 'display' });
  [1, 3, 5, 7].forEach((x, i) => {
    const bit = 3 - i;
    p.put(x, 1, { type: 'join', dir: 1, bit }); // back (north) on the bus
    p.put(x, 2, T());
    p.put(x, 3, SW());
    p.put(x, -1, { type: 'split', dir: 3, bit }); // back (south) on the bus
    p.put(x, -2, T());
    p.put(x, -3, LAMP());
    p.label(x, 4, String(1 << bit), 'center');
    io.in.push([x, 3]);
    io.out.push([x, -3]);
  });
  p.label(-1, -6, 'Bus & display · joins put bits on the bus, splits take them off');
  return {
    grid,
    meta: {
      title: 'Bus & display',
      readouts: [
        { label: 'In', cells: io.in },
        { label: 'Out', cells: io.out, result: true },
      ],
    },
    io,
  };
}

// The 4-bit counter with each bit joined onto a bus that drives a display.
export function counterDisplay(period = 8) {
  const c = counter4(period);
  const p = painter(c.grid);
  c.io.q.forEach(([x], i) => {
    // Replace the lamp under each bit with a join facing north (Q above it).
    p.put(x, 2, { type: 'join', dir: 3, bit: 3 - i });
    c.grid.remove(x, 3); // weight label
  });
  p.hline(0, 12, 3, () => ({ type: 'bus' }));
  p.put(13, 3, { type: 'display' });
  // Clear the old title label and add a new one.
  for (const [k, cell] of c.grid.cells) {
    if (cell.type === 'label' && cell.text.startsWith('4-bit counter')) c.grid.cells.delete(k);
  }
  p.label(0, -4, 'Counter on a display · four flip-flops, a bus and a 7-segment digit');
  return { grid: c.grid, meta: { title: 'Counter on a display' }, io: { display: [13, 3], clock: c.io.clock } };
}

// Stress test: `rows` chains of `perRow` NOT gates, each chain driven by
// its own clock so every wave is always moving. 200 gates by default.
export function stressBoard(rows = 20, perRow = 10) {
  const grid = new Grid();
  const p = painter(grid);
  for (let r = 0; r < rows; r++) {
    const y = r * 2;
    p.put(0, y, { type: 'clock', period: 2 + (r % 6) });
    for (let i = 0; i < perRow; i++) {
      p.put(1 + i * 2, y, T());
      p.put(2 + i * 2, y, { type: 'not', dir: 0 });
    }
    p.put(1 + perRow * 2, y, T());
    p.put(2 + perRow * 2, y, LAMP());
  }
  return { grid, meta: { title: `Stress test (${rows * perRow} gates)` } };
}

const GALLERY = `
.o==.......o==.......o==................
...=.........=.........=................
...A==L......R==L......X==L....o==N==L..
...=.........=.........=................
.o==.......o==.......o==................
........................................
........................................
.C=====L......o.........................
.=............=.........................
.===D==L...o==+===L.....................
..............=.........................
..............L.........................
`;

const GALLERY_LABELS = [
  [4, 5, 'AND', 'center', 'and'], [14, 5, 'OR', 'center', 'or'], [24, 5, 'XOR', 'center', 'xor'], [34, 4, 'NOT', 'center', 'not'],
  [9, 7, 'clock', undefined, 'clock'], [4, 10, '3-tick delay', 'center', 'clock'], [20, 9, 'bridge', undefined, 'bridge'],
];

// One little demo per part. Given a list of parts, only the demos built from
// those, plus NAND (which the full board leaves out).
export function gallery(parts = null) {
  const grid = parseLayout(GALLERY, {
    legend: { D: { type: 'delay', dir: 0, delay: 3 }, C: { type: 'clock', period: 8 } },
  });
  const p = painter(grid);
  if (!parts) {
    p.label(0, -2, 'Parts gallery · tap toggles with the Hand tool');
    for (const [x, y, text, align] of GALLERY_LABELS) p.label(x, y, text, align);
    return { grid, meta: { title: 'Parts gallery' } };
  }
  const have = new Set(['switch', 'lamp', 'trace', ...parts]);
  const demos = islands(grid);
  if (have.has('nand')) {
    const and = demos.find((d) => d.some(([, , c]) => c.type === 'and'));
    for (const [x, y, c] of and) grid.set(x - 11, y, c.type === 'and' ? { type: 'nand', dir: c.dir } : { ...c });
    p.label(-7, 5, 'NAND', 'center');
  }
  for (const demo of demos) if (!demo.every(([, , c]) => have.has(c.type))) for (const [x, y] of demo) grid.remove(x, y);
  for (const [x, y, text, align, part] of GALLERY_LABELS) if (have.has(part)) p.label(x, y, text, align);
  return { grid, meta: { title: 'Parts gallery' } };
}

// Groups of cells that touch, as [x, y, cell] lists.
function islands(grid) {
  const seen = new Set(), out = [];
  for (const start of grid.cells.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const group = [], todo = [start.split(',').map(Number)];
    while (todo.length) {
      const [x, y] = todo.pop();
      group.push([x, y, grid.get(x, y)]);
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (seen.has(`${nx},${ny}`) || !grid.get(nx, ny)) continue;
        seen.add(`${nx},${ny}`);
        todo.push([nx, ny]);
      }
    }
    out.push(group);
  }
  return out;
}

// `solves`: the contract an example is the answer to. The board panel leaves it
// out until that has shipped: it looks like the order, but nothing on it is
// fixed and there is no Check.
export const EXAMPLES = [
  { id: 'gallery', name: 'Parts gallery', build: gallery },
  { id: 'half-adder', name: 'Half adder', solves: 'half-adder', build: halfAdder },
  { id: 'full-adder', name: 'Full adder', solves: 'full-adder', build: fullAdder },
  { id: 'adder4', name: '4-bit adder', build: adder4 },
  { id: 'memory', name: 'Latch & flip-flop', build: memory },
  { id: 'register', name: '4-bit register', solves: 'register', build: register4 },
  { id: 'counter', name: '4-bit counter', build: () => counter4() },
  { id: 'bus', name: 'Bus & display', build: busDisplay },
  { id: 'counter-display', name: 'Counter on a display', solves: 'counter-display', build: () => counterDisplay() },
];
