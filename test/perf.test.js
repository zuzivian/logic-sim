import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { stressBoard } from '../src/core/examples.js';

// A fixed piece of similar work (string-keyed maps and neighbour lookups) that
// doesn't touch the engine: how fast this machine is right now.
function yardstick() {
  const m = new Map();
  for (let i = 0; i < 1500; i++) m.set(`${i % 40},${(i / 40) | 0}`, { net: i, seen: false });
  let n = 0;
  for (const [k, v] of m) {
    const j = k.indexOf(',');
    const x = Number(k.slice(0, j)), y = Number(k.slice(j + 1));
    for (const d of [1, -1]) {
      const o = m.get(`${x + d},${y}`);
      if (o && !o.seen) n += o.net;
    }
    v.seen = true;
  }
  return n;
}

// Benchmark: a 200-gate board must leave most of a 30fps frame (33ms) for drawing.
// A mid-range phone runs JS roughly 4x slower than a dev machine, so the budget
// here is a quarter of what the phone can spend: 1ms per tick, 5ms per rebuild.
test('benchmark: 200-gate board ticks and rebuilds within budget', () => {
  const { grid } = stressBoard();
  let gates = 0;
  for (const c of grid.cells.values()) if (['not', 'and', 'or', 'xor'].includes(c.type)) gates++;
  assert.equal(gates, 200);
  const e = new Engine(grid);
  const rebuild = () => { grid.version++; e.settle(0); };
  let sink = 0, now = 0;
  for (let i = 0; i < 60; i++) { // warm up the JIT for everything timed below
    rebuild();
    sink += yardstick();
    for (let t = 0; t < 5; t++) e.tick(now++);
  }

  // Take the fastest of many short batches. Other test files share the CPU, and
  // a pause in the middle of a batch only ever makes it slower; it says nothing
  // about the engine.
  const best = { tick: Infinity, build: Infinity, yard: Infinity };
  const time = (what, n, run) => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) run();
    best[what] = Math.min(best[what], (performance.now() - t0) / n);
  };
  for (let batch = 0; batch < 60; batch++) {
    time('tick', 20, () => e.tick(now++));
    time('build', 2, rebuild);
    time('yard', 2, () => (sink += yardstick()));
  }

  const ratio = best.build / best.yard;
  console.log(`  stress board: ${best.tick.toFixed(3)} ms/tick, ${best.build.toFixed(2)} ms/rebuild (${ratio.toFixed(2)} yardsticks)`);
  assert.ok(best.tick < 1, `tick took ${best.tick.toFixed(3)}ms`);
  assert.ok(best.build < 5, `rebuild took ${best.build.toFixed(2)}ms`);
  // A fast machine rebuilds in under 1ms, so the 5ms budget alone would miss a
  // rebuild that got twice as slow. It normally costs about 2.5 yardsticks.
  assert.ok(ratio < 3.8, `rebuild took ${ratio.toFixed(2)} yardsticks, normally about 2.5`);
  assert.ok(sink > 0);
  // and the lamps actually flicker, so the benchmark isn't timing a dead board
  assert.ok([...e.comps.values()].some(st => st.out || st.on || st.value));
});
