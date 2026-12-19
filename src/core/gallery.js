// The share gallery: a handful of curated circuits, each as a share link.
// gallery.json is generated from this list (npm run gallery) and checked by
// test/gallery.test.js, so it can never drift from the code.
import { Grid } from './grid.js';
import { boardToData, packBoard } from './serialize.js';
import { adder4, memory, register4, busDisplay, counterDisplay, gallery as partsGallery } from './examples.js';

// Three clocks at different speeds: a little light show.
function blinkers() {
  const g = new Grid();
  [2, 4, 8, 16].forEach((period, i) => {
    const y = i * 2;
    g.set(0, y, { type: 'clock', period });
    for (let x = 1; x <= 5; x++) g.set(x, y, { type: 'trace' });
    g.set(6, y, { type: 'lamp' });
    g.set(8, y, { type: 'label', text: `period ${period}` });
  });
  g.set(0, -3, { type: 'label', text: 'Blinkers · four clocks, each twice as slow as the last' });
  return { grid: g, meta: { title: 'Blinkers' } };
}

export const GALLERY_ITEMS = [
  { id: 'adder4', title: '4-bit adder', blurb: 'Flip A and B and watch the carry ripple left until the sum settles.', tags: ['logic', 'arithmetic'], build: adder4 },
  { id: 'counter-display', title: 'Counter on a display', blurb: 'Four flip-flops count in binary; a bus carries the count to a 7-segment digit.', tags: ['memory', 'bus'], build: () => counterDisplay() },
  { id: 'register', title: '4-bit register', blurb: 'Set four bits, flip Load, and the register holds them until the next load.', tags: ['memory'], build: register4 },
  { id: 'bus', title: 'Bus & display', blurb: 'Joins put bits on a bus, splits take them off, and a digit shows the number.', tags: ['bus'], build: busDisplay },
  { id: 'memory', title: 'Latch & flip-flop', blurb: 'The two basic memory cells side by side: one level-triggered, one edge-triggered.', tags: ['memory'], build: memory },
  { id: 'blinkers', title: 'Blinkers', blurb: 'Four clocks, each twice as slow as the last: a binary light show with no logic at all.', tags: ['clock'], build: blinkers },
  { id: 'parts', title: 'Parts gallery', blurb: 'Every gate with toggles to try, a clock, a delay and a bridge crossing.', tags: ['logic'], build: partsGallery },
];

export async function buildGallery() {
  const items = [];
  for (const it of GALLERY_ITEMS) {
    const { grid, meta } = it.build();
    items.push({
      id: it.id,
      title: it.title,
      blurb: it.blurb,
      tags: it.tags,
      cells: grid.cells.size,
      link: `#b=${await packBoard(boardToData(grid, { ...(meta || {}), title: it.title }))}`,
    });
  }
  return { v: 1, items };
}
