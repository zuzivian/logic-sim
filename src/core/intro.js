// Checks for the first-run intro: is the player's board an AND gate yet?
import { Engine } from './engine.js';
import { cloneGrid } from './challenges.js';

const parse = (k) => k.split(',').map(Number);

export function countParts(grid) {
  const n = {};
  for (const c of grid.cells.values()) n[c.type] = (n[c.type] || 0) + 1;
  return n;
}

// True when some lamp shows (toggle A AND toggle B) for all four settings of
// some pair of toggles, with any other toggles held off. Runs on a copy.
export function isAndCircuit(grid, ticks = 8) {
  const switches = [];
  const lamps = [];
  for (const [k, c] of grid.cells) {
    if (c.type === 'switch') switches.push(parse(k));
    if (c.type === 'lamp') lamps.push(parse(k));
  }
  if (switches.length < 2 || !lamps.length || switches.length > 6) return false;
  const g = cloneGrid(grid);
  const e = new Engine(g);
  for (let i = 0; i < switches.length; i++) {
    for (let j = i + 1; j < switches.length; j++) {
      let ok = lamps.map(() => true);
      for (let n = 0; n < 4 && ok.some(Boolean); n++) {
        const a = n & 1, b = n >> 1;
        switches.forEach(([x, y], s) => (g.get(x, y).on = s === i ? !!a : s === j ? !!b : false));
        g.version++; // fresh state for each row, so nothing latched carries over
        e.settle(0);
        for (let t = 0; t < ticks; t++) e.tick(0);
        ok = ok.map((good, l) => good && (e.isLit(...lamps[l]) ? 1 : 0) === (a & b));
      }
      if (ok.some(Boolean)) return true;
    }
  }
  return false;
}

// True when the board's first AND-ing lamp is lit right now (both toggles on).
export function andLit(grid, engine) {
  for (const [k, c] of grid.cells) if (c.type === 'lamp' && engine.isLit(...parse(k))) return true;
  return false;
}
