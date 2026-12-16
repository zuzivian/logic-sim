// Undo/redo over board snapshots (the plain data from serialize.js).
//
// Flipping a toggle is play, not editing, so snapshots that differ only in
// toggle states count as the same step. The UI keeps live toggle states
// when it restores a snapshot.
const sig = (data) =>
  data
    ? JSON.stringify(data.cells.map((c) => (c[2][0] === 'g' ? [c[0], c[1], 'g'] : c))) + JSON.stringify(data.meta || {})
    : '';

export class History {
  constructor(limit = 200) {
    this.limit = limit;
    this.reset(null);
  }

  reset(data) {
    this.past = [];
    this.future = [];
    this.current = data;
  }

  // Record the board after a change. Returns true if it made a new step.
  commit(data) {
    if (sig(data) === sig(this.current)) {
      this.current = data;
      return false;
    }
    if (this.current) this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.current = data;
    this.future = [];
    return true;
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  undo() {
    if (!this.canUndo) return null;
    this.future.push(this.current);
    this.current = this.past.pop();
    return this.current;
  }

  redo() {
    if (!this.canRedo) return null;
    this.past.push(this.current);
    this.current = this.future.pop();
    return this.current;
  }
}
