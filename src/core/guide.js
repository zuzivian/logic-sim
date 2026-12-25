// Guided first contracts: step-by-step "place these cells" walkthroughs.
// Each step names a tool and the cells to put it on. The UI outlines the
// cells still to do, points a hand at the next one and pulses the tool.
// Every guide is checked against its level in test/guide.test.js.

const T = 'trace';
const row = (x0, x1, y) => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y]);
const col = (x, y0, y1) => Array.from({ length: y1 - y0 + 1 }, (_, i) => [x, y0 + i]);

// Each step: { tool, dir?, cells }. A part put on one of its cells lands facing `dir`.
export const GUIDES = {
  // Drag one wire from A to Q.
  wire: [{ tool: T, cells: row(1, 11, 0) }],
  // NAND with both inputs tied together is NOT.
  not: [
    { tool: 'nand', dir: 0, cells: [[6, 0]] },
    { tool: T, cells: row(1, 5, 0) },
    { tool: T, cells: [[5, 1], [6, 1]] },
    { tool: T, cells: row(7, 11, 0) },
  ],
  // AND = NAND, then NOT (a second NAND with its inputs tied).
  and: [
    { tool: 'nand', dir: 0, cells: [[5, 0], [7, 0]] },
    { tool: T, cells: row(1, 4, 0) },
    { tool: T, cells: [...row(1, 5, 4), ...col(5, 1, 3)] },
    { tool: T, cells: [[6, 0], [6, -1], [7, -1]] },
    { tool: T, cells: row(8, 11, 0) },
  ],
  // OR = NAND of NOT A and NOT B.
  or: [
    { tool: 'nand', dir: 0, cells: [[3, 0], [3, 4], [7, 0]] },
    { tool: T, cells: [...row(1, 2, 0), [2, 1], [3, 1]] },
    { tool: T, cells: [...row(1, 2, 4), [2, 3], [3, 3]] },
    { tool: T, cells: [...row(4, 6, 0), ...row(4, 7, 4), ...col(7, 1, 3)] },
    { tool: T, cells: row(8, 11, 0) },
  ],
  // Two NORs (OR then NOT) feeding each other. Needs the gate library.
  'latch-build': [
    { tool: 'or', dir: 0, cells: [[3, 0], [3, 4]] },
    { tool: 'not', dir: 0, cells: [[5, 0], [5, 4]] },
    { tool: T, cells: [...row(1, 2, 0), [4, 0], ...row(1, 2, 4), [4, 4]] },
    { tool: T, cells: row(6, 10, 0) },
    { tool: T, cells: [[6, 4], [6, 3], ...row(3, 6, 2), [3, 1]] },
    { tool: T, cells: [...col(8, 1, 6), ...row(3, 7, 6), [3, 5]] },
  ],
  // XOR from three gates: NAND (not both) and OR (either) meet in an AND. The
  // one crossing gets its bridge before any wire is drawn.
  'xor-build': [
    { tool: 'nand', dir: 0, cells: [[6, 2]] },
    { tool: 'or', dir: 0, cells: [[6, 6]] },
    { tool: 'and', dir: 1, cells: [[9, 4]] },
    { tool: 'bridge', cells: [[4, 2]] },
    { tool: T, cells: [...row(1, 6, 0), [6, 1]] },
    { tool: T, cells: [[4, 1]] },
    { tool: T, cells: [...col(4, 3, 6), [5, 6]] },
    { tool: T, cells: [...row(1, 6, 8), [6, 7]] },
    { tool: T, cells: [...col(2, 2, 7).reverse(), [3, 2]] },
    { tool: T, cells: [[5, 2]] },
    { tool: T, cells: [[7, 2], [8, 2], [9, 2], [9, 3]] },
    { tool: T, cells: [[7, 6], [7, 5], [7, 4], [8, 4]] },
    { tool: T, cells: [...col(9, 5, 9), [8, 9], [7, 9]] },
  ],
};

export const guideTools = (guide) => [...new Set(guide.map((s) => s.tool))];

const placed = (grid, step, [x, y]) => {
  const c = grid.get(x, y);
  return !!c && c.type === step.tool && (step.dir === undefined || (c.dir ?? 0) === step.dir);
};

// The first unfinished step and its cells still to place, or null when done.
export function guideStep(guide, grid) {
  for (let i = 0; i < guide.length; i++) {
    const todo = guide[i].cells.filter((p) => !placed(grid, guide[i], p));
    if (todo.length) return { index: i, of: guide.length, tool: guide[i].tool, dir: guide[i].dir, todo };
  }
  return null;
}

// Put every cell of a guide on a grid (for tests and the "show me" path).
export function applyGuide(guide, grid) {
  for (const s of guide) for (const [x, y] of s.cells) grid.set(x, y, s.dir === undefined ? { type: s.tool } : { type: s.tool, dir: s.dir });
  return grid;
}
