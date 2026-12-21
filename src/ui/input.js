// Pointer, wheel and keyboard handling for the board.
//
// Mouse: left = current tool, right/middle drag = pan, wheel = zoom.
// Touch: one finger = current tool, two fingers = pan + pinch zoom. A touch
// waits a moment (or a small drag) before it paints, so the first finger of
// a pinch doesn't drop a part; a stroke begun just before a second finger
// lands is rolled back.
// The Hand tool pans on drag and flips toggles on tap.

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
    this.pending = null; // touch paint waiting to start
    this.strokeAt = 0;

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('pointerleave', () => {
      if (!this.mode) this.view.hover = null;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  down(e) {
    this.view.skipFly?.(); // touching the board ends a level-intro flyover
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.pos(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      this.clearPending();
      if (this.mode === 'paint') {
        // A second finger soon after the first: it was a pinch, not a stroke.
        if (performance.now() - this.strokeAt < 350) this.app.cancelStroke();
        else this.app.endStroke();
      }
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
    // 3D view: middle-drag or Alt+drag orbits the camera.
    if (this.view.orbit && (e.button === 1 || (e.altKey && e.button === 0))) {
      this.mode = 'orbit';
      this.free = e.shiftKey;
      return;
    }
    if (e.button === 1 || e.button === 2 || tool === 'hand') {
      this.mode = 'pan';
      return;
    }
    const cell = this.view.cellAt(...p);
    if (e.pointerType === 'touch') {
      this.mode = 'pending';
      this.pending = { cell, timer: setTimeout(() => this.startPaint(), 120) };
      return;
    }
    this.lastCell = cell;
    this.startPaint(cell);
  }

  startPaint(cell = this.pending && this.pending.cell) {
    this.clearPending();
    if (!cell) return;
    this.mode = 'paint';
    this.lastCell = cell;
    this.strokeAt = performance.now();
    this.app.beginStroke();
    this.app.applyTool(this.app.tool, cell[0], cell[1], true);
  }

  clearPending() {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = null;
  }

  gestureState() {
    const [a, b] = [...this.pointers.values()];
    return {
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1,
      angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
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
      if (this.view.orbit) {
        // two-finger twist turns the 3D camera
        let da = g.angle - this.gesture.angle;
        if (da > Math.PI) da -= 2 * Math.PI;
        if (da < -Math.PI) da += 2 * Math.PI;
        this.view.orbit(-da, 0);
        this.twisted = true;
      }
      this.gesture = g;
      return;
    }
    if (!this.mode || e.pointerId !== [...this.pointers.keys()][0]) return;
    if (Math.hypot(p[0] - this.start[0], p[1] - this.start[1]) > 4) this.moved = true;
    if (this.mode === 'pending') {
      if (!this.moved) return;
      this.startPaint();
    }

    if (this.mode === 'orbit') {
      this.view.orbit(-(p[0] - this.last[0]) * 0.01, (p[1] - this.last[1]) * 0.006);
      this.last = p;
      return;
    }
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
    if (this.mode === 'pending') {
      // A quick tap: place it now (unless the touch was cancelled).
      if (cancelled) this.clearPending();
      else this.startPaint();
    }
    if (this.mode === 'gesture') {
      if (this.pointers.size === 0) {
        this.mode = null;
        if (this.twisted && this.view.snapIso) this.view.snapIso(0, false);
        this.twisted = false;
      }
      return;
    }
    if (this.mode === 'orbit') {
      this.mode = null;
      if (!this.free) this.view.snapIso(); // snap to the nearest isometric angle (then contain)
      else this.view.contain?.();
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
    this.view.skipFly?.();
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

