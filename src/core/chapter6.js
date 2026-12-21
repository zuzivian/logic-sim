// Campaign chapter 6: the GPU tier. Parallelism by stamping one design many
// times: package a SIMD lane as a chip and drop it into every socket, then
// write shaders that colour a 16 x 16 framebuffer, one pixel per clock.
import { Grid } from './grid.js';
import { Engine } from './engine.js';
import { decodeCell } from './serialize.js';
import { scripted } from './grading.js';
import { cloneGrid, result } from './challenges.js';
import { LANES4, SHADE_AND, SHADE_SIER } from './gpuboards.js';

const load = (cells) => cells.map(([x, y, code]) => [x, y, decodeCell(code)]);
const REF = { lanes4: load(LANES4), and: load(SHADE_AND), sier: load(SHADE_SIER) };

// Starters: the reference boards with the player's parts taken out.
const SOCKETS = {
  lanes4: (x, y, c) => c.type === 'chip',
  and: (x, y) => (x === 15 && (y === 2 || y === 3)),
  sier: (x, y) => (x === 15 && (y === 2 || y === 3)) || (x === 17 && y === 2),
};
function starter(id, title) {
  const g = new Grid();
  for (const [x, y, c] of REF[id]) if (!SOCKETS[id](x, y, c)) g.set(x, y, { ...c });
  g.set(0, -7, { type: 'label', text: title });
  return g;
}
// The player's parts in the reference solution (used by the tests).
export const GPU_SOLUTION = Object.fromEntries(Object.entries(REF).map(([id, cells]) => [id, cells.filter(([x, y, c]) => SOCKETS[id](x, y, c))]));

// --- four lanes, one instruction ---------------------------------------------
const LANE = (i) => ({ b1: [3, 4 * i], b0: [3, 4 * i + 2], out: [13, 4 * i] });
const io4 = {
  op1: [[8, -5], 'switch'], op0: [[10, -5], 'switch'], Load: [[16, -5], 'switch'],
  ...Object.fromEntries([0, 1, 2, 3].flatMap((i) => [[`b${i}1`, [LANE(i).b1, 'switch']], [`b${i}0`, [LANE(i).b0, 'switch']], [`out${i}`, [LANE(i).out, 'display']]])),
};
function lanesSteps() {
  const steps = [{ ticks: 6, text: 'power on' }];
  const acc = [0, 0, 0, 0];
  const program = [[0, [1, 2, 3, 0]], [1, [3, 1, 2, 2]], [2, [1, 1, 3, 0]], [3, [2, 3, 1, 3]], [1, [3, 3, 3, 3]], [0, [2, 0, 1, 3]]];
  for (const [op, bs] of program) {
    const set = { op1: op >> 1, op0: op & 1 };
    bs.forEach((b, i) => Object.assign(set, { [`b${i}1`]: b >> 1, [`b${i}0`]: b & 1 }));
    steps.push({ set, ticks: 6, text: `op ${op}, B = ${bs.join(' ')}` });
    bs.forEach((b, i) => (acc[i] = [b, acc[i] + b, acc[i] - b, acc[i] & b][op] & 255));
    const expect = Object.fromEntries(acc.map((a, i) => [`out${i}`, a & 15]));
    steps.push({ set: { Load: 1 }, ticks: 8, expect, text: `load: lanes show ${acc.map((a) => a & 15).join(' ')}` });
    steps.push({ set: { Load: 0 }, ticks: 6, expect, text: 'load off' });
  }
  return steps;
}

// --- shaders -------------------------------------------------------------------
const SHADERS = {
  and: (x, y) => x & y,
  sier: (x, y) => ((x & y) === 0 ? 15 : 0),
};
const SCREEN = [20, 4], CLOCK = [0, 0];
function checkShader(kind) {
  const want = SHADERS[kind];
  return (grid) => {
    const g = cloneGrid(grid);
    const clk = g.get(...CLOCK), scr = g.get(...SCREEN);
    if (!clk || clk.type !== 'switch' || !scr || scr.type !== 'screen') return result([], ['The clock or the screen is missing.']);
    const e = new Engine(g);
    e.build(0);
    // count output flips, the same as the scripted levels do
    let flips = 0;
    const outs = () => [...e.comps.values()].map((st) => st.out ?? st.q ?? st.value ?? 0);
    const tick = () => {
      const before = outs();
      e.tick(0);
      const after = outs();
      for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) flips++;
    };
    clk.on = false;
    e.settle(0);
    for (let t = 0; t < 8; t++) tick();
    for (let k = 0; k < 256; k++) {
      clk.on = true; e.settle(0);
      for (let t = 0; t < 4; t++) tick();
      clk.on = false; e.settle(0);
      for (let t = 0; t < 4; t++) tick();
    }
    const fb = e.comps.get(`${SCREEN[0]},${SCREEN[1]}`).fb || [];
    const details = [];
    let wrong = 0;
    for (let a = 0; a < 256; a++) {
      const x = a & 15, y = a >> 4;
      if ((fb[a] | 0) !== want(x, y)) {
        if (wrong < 3) details.push({ ok: false, text: `pixel (${x}, ${y}): got ${fb[a] | 0}, want ${want(x, y)}` });
        wrong++;
      }
    }
    if (!wrong) details.push({ ok: true, text: 'all 256 pixels right' });
    else details.push({ ok: false, text: `${wrong} of 256 pixels wrong` });
    const r = result(details);
    r.power = flips;
    r.framebuffer = fb;
    return r;
  };
}

export const CHAPTER6 = [
  {
    id: 'lanes4',
    name: 'Four lanes, one instruction',
    learned: 'SIMD: one instruction, many data. Design a lane once, package it, and stamp it out as often as you have room.',
    brief: 'The board has four lane sockets sharing one operation and one Load line. Each Load, every lane updates its own accumulator with its own B: A = A op B. Each lane shows its A.',
    hint: 'Build one lane (an ALU and a Register in a loop) with Pins: B on the back pin, op on the left, Load on the right, A out the front. Save it as an IP block, then pick Chip in the IP library and drop one into each socket.',
    build: () => starter('lanes4', 'Level 34 · four SIMD lanes'),
    check: scripted({ io: io4, steps: lanesSteps }),
  },
  {
    id: 'shade-and',
    name: 'Bit-pattern shader',
    learned: 'A shader is a function from pixel position to colour. The scan counter visits every pixel; your logic decides what it looks like.',
    brief: 'The scan counter walks the screen one pixel per Clock, with x and y on the two buses. Colour each pixel x AND y.',
    hint: 'One ALU in the socket: x on its back, y on its left, a Constant 3 (and) on its right. Its result goes to the screen.',
    build: () => starter('and', 'Level 35 · shade the screen: x AND y'),
    check: checkShader('and'),
  },
  {
    id: 'shade-sier',
    name: 'Fractal shader',
    learned: 'Combine blocks into a pipeline: one stage computes, the next decides. That is how real shaders are built.',
    brief: 'Light each pixel (colour 15) where x AND y is zero, and leave the rest dark. A famous triangle fractal appears.',
    hint: 'The x AND y ALU, then a ROM that turns 0 into 15 and anything else into 0.',
    build: () => starter('sier', 'Level 36 · a fractal shader'),
    check: checkShader('sier'),
  },
];
