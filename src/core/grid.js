// Sparse grid of cells. A cell is a plain object: { type, on? }.
// Coordinates are integers; storage is a Map keyed by "x,y".

export const key = (x, y) => `${x},${y}`;

export function parseKey(k) {
  const i = k.indexOf(',');
  return [Number(k.slice(0, i)), Number(k.slice(i + 1))];
}

export class Grid {
  constructor() {
    this.cells = new Map();
    // Bumped on every structural change so the engine knows to rebuild nets.
    this.version = 0;
  }

  get(x, y) {
    return this.cells.get(key(x, y));
  }

  set(x, y, cell) {
    this.cells.set(key(x, y), cell);
    this.version++;
  }

  remove(x, y) {
    if (this.cells.delete(key(x, y))) {
      this.version++;
      return true;
    }
    return false;
  }

  clear() {
    this.cells.clear();
    this.version++;
  }

  bounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const k of this.cells.keys()) {
      const [x, y] = parseKey(k);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return this.cells.size ? { minX, minY, maxX, maxY } : null;
  }
}
