// Build a grid from a little ASCII picture. Used by tests and by the
// built-in demo so layouts stay readable in source.
//
//   =  trace          S  spring (always-on source)
//   o  toggle (off)   O  toggle (on)
//   L  lamp           .  or space: empty
import { Grid } from './grid.js';

const LEGEND = {
  '=': () => ({ type: 'trace' }),
  S: () => ({ type: 'source' }),
  o: () => ({ type: 'switch', on: false }),
  O: () => ({ type: 'switch', on: true }),
  L: () => ({ type: 'lamp' }),
};

export function parseLayout(text, grid = new Grid(), ox = 0, oy = 0) {
  const lines = text.replace(/^\n+|\s+$/g, '').split('\n');
  lines.forEach((line, y) => {
    [...line].forEach((ch, x) => {
      const make = LEGEND[ch];
      if (make) grid.set(ox + x, oy + y, make());
    });
  });
  return grid;
}
