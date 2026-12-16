// Pointer, wheel and keyboard handling for the board.
//
// Mouse: left = current tool, right/middle drag = pan, wheel = zoom.
// Touch: one finger = current tool, two fingers = pan + pinch zoom.
// The Hand tool pans on drag and flips toggles on tap.

const PLACEABLE = new Set(['trace', 'source', 'switch', 'lamp']);

export class Input {
  constructor(canvas, view, app) {
    this.canvas = canvas;
    this.view = view;
    this.app = app;
    this.pointers = new Map();
    this.mode = null; // 'pan' | 'paint' | 'gesture'
    this.start = null;
    this.moved = false;
    this.last = null;
    this.lastCell = null;
    this.gesture = null;

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('pointerleave', () => {
      if (!this.mode) view.hover = null;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.pos(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      this.mode = 'gesture';
      this.gesture = this.gestureState();
      this.view.hover = null;
      return;
    }
    if (this.pointers.size > 2) return;
    this.start = p;
    this.last = p;
    this.moved = false;
    const tool = this.app.tool;
    if (e.button === 1 || e.button === 2 || tool === 'hand') {
      this.mode = 'pan';
      return;
    }
    this.mode = 'paint';
    const cell = this.view.cellAt(...p);
    this.lastCell = cell;
    this.app.applyTool(tool, cell[0], cell[1], true);
  }

  gestureState() {
    const [a, b] = [...this.pointers.values()];
    return {
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1,
    };
  }

  move(e) {
    const p = this.pos(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
    if (e.pointerType === 'mouse' || this.mode === 'paint') this.view.hover = this.view.cellAt(...p);

    if (this.mode === 'gesture' && this.pointers.size >= 2) {
      const g = this.gestureState();
      this.view.ox += g.mid[0] - this.gesture.mid[0];
      this.view.oy += g.mid[1] - this.gesture.mid[1];
      this.view.zoomAt(g.mid[0], g.mid[1], g.dist / this.gesture.dist);
      this.gesture = g;
      return;
    }
    if (!this.mode || e.pointerId !== [...this.pointers.keys()][0]) return;
    if (Math.hypot(p[0] - this.start[0], p[1] - this.start[1]) > 4) this.moved = true;

    if (this.mode === 'pan') {
      this.view.ox += p[0] - this.last[0];
      this.view.oy += p[1] - this.last[1];
      this.canvas.style.cursor = 'grabbing';
    } else if (this.mode === 'paint') {
      const [tx, ty] = this.view.cellAt(...p);
      let [cx, cy] = this.lastCell;
      // Walk in orthogonal steps so a fast diagonal drag still leaves a
      // connected trace.
      while (cx !== tx || cy !== ty) {
        if (Math.abs(tx - cx) >= Math.abs(ty - cy)) cx += Math.sign(tx - cx);
        else cy += Math.sign(ty - cy);
        this.app.applyTool(this.app.tool, cx, cy, false);
      }
      this.lastCell = [tx, ty];
    }
    this.last = p;
  }

  up(e, cancelled = false) {
    const wasPan = this.mode === 'pan' && this.pointers.size === 1;
    this.pointers.delete(e.pointerId);
    if (this.mode === 'gesture') {
      if (this.pointers.size === 0) this.mode = null;
      return;
    }
    if (wasPan && !this.moved && !cancelled && e.button === 0) {
      const [x, y] = this.view.cellAt(...this.pos(e));
      this.app.interact(x, y);
    }
    if (this.mode === 'paint') this.app.endStroke();
    this.mode = null;
    this.canvas.style.cursor = '';
    if (e.pointerType !== 'mouse') this.view.hover = null;
  }

  wheel(e) {
    e.preventDefault();
    const [sx, sy] = this.pos(e);
    // Trackpad pinch arrives as ctrl+wheel; a mouse wheel as big integer
    // steps. Anything else (two-finger trackpad scroll) pans.
    const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
    if (e.ctrlKey || mouseWheel) {
      const scale = e.deltaMode === 1 ? 0.05 : e.ctrlKey ? 0.01 : 0.0015;
      this.view.zoomAt(sx, sy, Math.exp(-e.deltaY * scale));
    } else {
      this.view.ox -= e.deltaX;
      this.view.oy -= e.deltaY;
    }
  }
}

export { PLACEABLE };
