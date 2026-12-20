import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { stressBoard } from '../src/core/examples.js';

// Benchmark: a 200-gate board must leave most of a 30fps frame (33ms) for drawing.
// A mid-range phone runs JS roughly 4x slower than a dev machine, so the budget
// here is a quarter of what the phone can spend: 1ms per tick, 5ms per rebuild.
test('benchmark: 200-gate board ticks and rebuilds within budget', () => {
  const { grid } = stressBoard();
  let gates = 0;
  for (const c of grid.cells.values()) if (['not', 'and', 'or', 'xor'].includes(c.type)) gates++;
  assert.equal(gates, 200);
  const e = new Engine(grid);
  e.settle(0);
  for (let i = 0; i < 200; i++) e.tick(i); // warm up the JIT

  const N = 2000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) e.tick(200 + i);
  const perTick = (performance.now() - t0) / N;

  t0 = performance.now();
  for (let i = 0; i < 20; i++) { grid.version++; e.settle(i); }
  const perBuild = (performance.now() - t0) / 20;

  console.log(`  stress board: ${perTick.toFixed(3)} ms/tick, ${perBuild.toFixed(2)} ms/rebuild`);
  assert.ok(perTick < 1, `tick took ${perTick.toFixed(3)}ms`);
  assert.ok(perBuild < 5, `rebuild took ${perBuild.toFixed(2)}ms`);
  // and the lamps actually flicker, so the benchmark isn't timing a dead board
  assert.ok([...e.comps.values()].some(st => st.out || st.on || st.value));
});
