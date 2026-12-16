// Build a grid from a little ASCII picture. Used by tests and by the
// built-in demo so layouts stay readable in source.
//
//   =  trace          S  spring (always-on source)
//   o  toggle (off)   O  toggle (on)
//   L  lamp           .  or space: empty
//   +  bridge (trace crossing)
//   N A R X  NOT / AND / OR / XOR facing east (n a r x: facing west)
//   D  delay (2 ticks) facing east       C  clock (period 8)
// Pass `legend` to add or override characters, e.g. { v: { type: 'not', dir: 1 } }.
import { Grid } from './grid.js';

const LEGEND = {
  '=': () => ({ type: 'trace' }),
  S: () => ({ type: 'source' }),
  o: () => ({ type: 'switch', on: false }),
  O: () => ({ type: 'switch', on: true }),
  L: () => ({ type: 'lamp' }),
  '+': () => ({ type: 'bridge' }),
  N: () => ({ type: 'not', dir: 0 }),
  A: () => ({ type: 'and', dir: 0 }),
  R: () => ({ type: 'or', dir: 0 }),
  X: () => ({ type: 'xor', dir: 0 }),
  n: () => ({ type: 'not', dir: 2 }),
  a: () => ({ type: 'and', dir: 2 }),
  r: () => ({ type: 'or', dir: 2 }),
  x: () => ({ type: 'xor', dir: 2 }),
  D: () => ({ type: 'delay', dir: 0, delay: 2 }),
  C: () => ({ type: 'clock', period: 8 }),
};

export function parseLayout(text, { grid = new Grid(), ox = 0, oy = 0, legend = {} } = {}) {
  const lines = text.replace(/^\n+|\s+$/g, '').split('\n');
  lines.forEach((line, y) => {
    [...line].forEach((ch, x) => {
      const make = legend[ch] ?? LEGEND[ch];
      if (make) grid.set(ox + x, oy + y, typeof make === 'function' ? make() : { ...make });
    });
  });
  return grid;
}
