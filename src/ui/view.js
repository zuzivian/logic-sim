// Canvas renderer. Draws the board every animation frame; signal changes
// are drawn as waves that travel from each net's drivers, plus little
// sparks that drift along live traces so current visibly "flows".
import { DIRS, TYPES } from '../core/engine.js';
import { parseKey } from '../core/grid.js';

export const CELL = 32; // world units per cell at zoom 1

export const PALETTE = {
  bg: '#12141c',
  dot: '#2a2f42',
  traceOff: '#353c52',
  traceOn: '#ffb547',
  traceGlow: 'rgba(255, 181, 71, 0.18)',
  traceCore: '#fff0cc',
  spark: '#fff7e0',
  body: '#232838',
  bodyEdge: '#3d4560',
  spring: '#6ff0c0',
  springGlow: 'rgba(111, 240, 192, 0.22)',
  knobOff: '#58607a',
  lampOff: '#2b3044',
  lampOn: '#ffd56b',
  erase: '#ff6b7a',
  hover: 'rgba(255, 255, 255, 0.35)',
};

const MAX_STEP_MS = 45; // fastest a wave may crawl per cell
const SPARK_SPEED = 2.2; // cells per second
const SPARK_GAP = 0.9; // cells between sparks

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t) => 1 - (1 - t) * (1 - t);

export class View {
  constructor(canvas, engine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.engine = engine;
    this.zoom = 1;
    this.ox = 0;
    this.oy = 0;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.hover = null; // [x, y]
    this.tool = 'hand';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
  }

  get cs() {
    return CELL * this.zoom;
  }

  cellAt(sx, sy) {
    return [Math.floor((sx - this.ox) / this.cs), Math.floor((sy - this.oy) / this.cs)];
  }

  zoomAt(sx, sy, factor) {
    const z = Math.min(4, Math.max(0.3, this.zoom * factor));
    const k = z / this.zoom;
    this.ox = sx - (sx - this.ox) * k;
    this.oy = sy - (sy - this.oy) * k;
    this.zoom = z;
  }

  fit(bounds, pad = 2) {
    if (!bounds) {
      this.zoom = 1;
      this.ox = this.w / 2;
      this.oy = this.h / 2;
      return;
    }
    const cols = bounds.maxX - bounds.minX + 1 + pad * 2;
    const rows = bounds.maxY - bounds.minY + 1 + pad * 2;
    this.zoom = Math.min(2.2, Math.max(0.4, Math.min(this.w / (cols * CELL), this.h / (rows * CELL))));
    const cs = this.cs;
    this.ox = this.w / 2 - ((bounds.minX + bounds.maxX + 1) / 2) * cs;
    this.oy = this.h / 2 - ((bounds.minY + bounds.maxY + 1) / 2) * cs;
  }

  // Progress of a wave through a cell, in cell units: <0 not yet, 0..1 inside, >1 past.
  waveT(changeAt, dist, netIdx, now, windowMs) {
    if (changeAt === -Infinity) return Infinity;
    const net = this.engine.nets[netIdx];
    const step = Math.min(MAX_STEP_MS, windowMs / ((net ? net.maxDist : 0) + 1));
    return (now - changeAt) / step - dist;
  }

  render(now, windowMs) {
    const { ctx, engine } = this;
    const P = PALETTE;
    const cs = this.cs;
    const half = cs / 2;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, this.w, this.h);

    const x0 = Math.floor(-this.ox / cs) - 1;
    const y0 = Math.floor(-this.oy / cs) - 1;
    const x1 = Math.ceil((this.w - this.ox) / cs) + 1;
    const y1 = Math.ceil((this.h - this.oy) / cs) + 1;

    // Dot grid at cell corners.
    if (cs >= 12) {
      ctx.fillStyle = P.dot;
      const r = Math.max(1, cs * 0.045);
      for (let gx = x0; gx <= x1; gx++) {
        const sx = gx * cs + this.ox;
        for (let gy = y0; gy <= y1; gy++) {
          ctx.fillRect(sx - r / 2, gy * cs + this.oy - r / 2, r, r);
        }
      }
    }

    const visible = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const dim = new Path2D();
    const lit = new Path2D();
    const sparks = new Path2D();
    const sparkR = Math.max(1.2, cs * 0.06);
    const gap = SPARK_GAP * cs;
    const drift = this.reducedMotion ? 0 : (now / 1000) * SPARK_SPEED * cs;

    // Adds the lit part of an arm [from -> to] at fraction f to `lit`, and
    // sparks along it. `L` is the path length from the driver to `from`.
    const armLit = (fx, fy, tx, ty, f, on, L) => {
      let a = on ? 0 : f;
      let b = on ? f : 1;
      if (b <= a) return;
      const ax = fx + (tx - fx) * a, ay = fy + (ty - fy) * a;
      const bx = fx + (tx - fx) * b, by = fy + (ty - fy) * b;
      lit.moveTo(ax, ay);
      lit.lineTo(bx, by);
      if (!gap) return;
      // Spark positions s along the arm satisfy (L + s - drift) mod gap == 0.
      const len = half;
      let s = (((drift - L) % gap) + gap) % gap;
      for (; s <= len; s += gap) {
        const u = s / len;
        if (u < a || u > b) continue;
        const px = fx + (tx - fx) * u, py = fy + (ty - fy) * u;
        sparks.moveTo(px + sparkR, py);
        sparks.arc(px, py, sparkR, 0, Math.PI * 2);
      }
    };

    for (const [k, w] of engine.wires) {
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      const cx = x * cs + this.ox + half;
      const cy = y * cs + this.oy + half;
      if (!w.conn) {
        dim.moveTo(cx + cs * 0.13, cy);
        dim.arc(cx, cy, cs * 0.13, 0, Math.PI * 2);
      }
      for (let d = 0; d < 4; d++) {
        if (w.conn & (1 << d)) {
          dim.moveTo(cx, cy);
          dim.lineTo(cx + DIRS[d][0] * half, cy + DIRS[d][1] * half);
        }
      }
      const t = this.waveT(w.changeAt, w.dist, w.net, now, windowMs);
      if (!w.lit && t >= 1) continue; // dark and settled
      const base = w.dist * cs;
      if (w.enter >= 0) {
        const ex = cx + DIRS[w.enter][0] * half, ey = cy + DIRS[w.enter][1] * half;
        armLit(ex, ey, cx, cy, clamp01(t * 2), w.lit, base);
      }
      const fOut = clamp01(t * 2 - 1);
      let any = false;
      for (let d = 0; d < 4; d++) {
        if (d === w.enter || !(w.conn & (1 << d))) continue;
        any = true;
        armLit(cx, cy, cx + DIRS[d][0] * half, cy + DIRS[d][1] * half, fOut, w.lit, base + half);
      }
      if (!any && w.enter < 0 && w.lit) {
        lit.moveTo(cx + cs * 0.11, cy);
        lit.arc(cx, cy, cs * 0.11, 0, Math.PI * 2);
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = P.traceOff;
    ctx.lineWidth = cs * 0.26;
    ctx.stroke(dim);
    ctx.strokeStyle = P.traceGlow;
    ctx.lineWidth = cs * 0.62;
    ctx.stroke(lit);
    ctx.strokeStyle = P.traceOn;
    ctx.lineWidth = cs * 0.22;
    ctx.stroke(lit);
    ctx.strokeStyle = P.traceCore;
    ctx.lineWidth = cs * 0.07;
    ctx.stroke(lit);
    ctx.fillStyle = P.spark;
    ctx.fill(sparks);

    // Components.
    for (const [k, c] of engine.grid.cells) {
      if (TYPES[c.type].wire) continue;
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      this.drawComponent(c, engine.comps.get(k), x, y, x * cs + this.ox, y * cs + this.oy, cs, now, windowMs, 1);
    }

    this.drawHover(now, windowMs);
  }

  drawStubs(x, y, sx, sy, cs, on) {
    // Short leads from a component body out to any trace it touches.
    const { ctx } = this;
    const cells = this.engine.grid.cells;
    const half = cs / 2;
    ctx.lineCap = 'butt';
    for (let d = 0; d < 4; d++) {
      const n = cells.get(`${x + DIRS[d][0]},${y + DIRS[d][1]}`);
      if (!n || !TYPES[n.type].wire) continue;
      const cx = sx + half, cy = sy + half;
      ctx.strokeStyle = on[d] ? PALETTE.traceOn : PALETTE.traceOff;
      ctx.lineWidth = cs * (on[d] ? 0.22 : 0.26);
      ctx.beginPath();
      ctx.moveTo(cx + DIRS[d][0] * cs * 0.3, cy + DIRS[d][1] * cs * 0.3);
      ctx.lineTo(cx + DIRS[d][0] * half, cy + DIRS[d][1] * half);
      ctx.stroke();
    }
  }

  drawComponent(c, st, x, y, sx, sy, cs, now, windowMs, alpha) {
    const { ctx } = this;
    const P = PALETTE;
    const cx = sx + cs / 2, cy = sy + cs / 2;
    ctx.save();
    ctx.globalAlpha = alpha;
    const rr = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
    };
    if (st) {
      const ports = [0, 1, 2, 3].map((d) => {
        const n = this.engine.portNet.get(`${x},${y}:${d}`);
        return n !== undefined && this.engine.nets[n].value && this.engine.nets[n].wires.length ? 1 : 0;
      });
      this.drawStubs(x, y, sx, sy, cs, ports);
    }

    if (c.type === 'source') {
      // "Spring": a hexagonal cell that is always live.
      const pulse = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 420);
      ctx.fillStyle = P.springGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * (0.44 + 0.04 * pulse), 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + (i * Math.PI) / 3;
        const px = cx + Math.cos(a) * cs * 0.36, py = cy + Math.sin(a) * cs * 0.36;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = P.body;
      ctx.fill();
      ctx.lineWidth = Math.max(1, cs * 0.06);
      ctx.strokeStyle = P.spring;
      ctx.stroke();
      ctx.fillStyle = P.spring;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.11, 0, Math.PI * 2);
      ctx.fill();
    } else if (c.type === 'switch') {
      // "Toggle": a pill with a sliding knob.
      const t = st ? clamp01((now - st.toggledAt) / 140) : 1;
      const k = easeOut(t);
      const onPos = c.on ? k : 1 - k;
      rr(sx + cs * 0.12, sy + cs * 0.24, cs * 0.76, cs * 0.52, cs * 0.26);
      ctx.fillStyle = P.body;
      ctx.fill();
      ctx.lineWidth = Math.max(1, cs * 0.05);
      ctx.strokeStyle = c.on ? P.spring : P.bodyEdge;
      ctx.stroke();
      const kx = sx + cs * (0.38 + 0.24 * onPos);
      ctx.fillStyle = c.on ? P.spring : P.knobOff;
      ctx.beginPath();
      ctx.arc(kx, cy, cs * 0.17, 0, Math.PI * 2);
      ctx.fill();
    } else if (c.type === 'lamp') {
      let glow = st && st.lit ? 1 : 0;
      if (st && st.changeAt !== -Infinity) {
        const arrive = st.via >= 0 ? st.arrive[st.via] : 0;
        const tt = this.waveT(st.changeAt, arrive, st.viaNet, now, windowMs);
        const f = clamp01(tt);
        glow = st.lit ? f : 1 - f;
      }
      if (glow > 0) {
        const g = ctx.createRadialGradient(cx, cy, cs * 0.1, cx, cy, cs * 0.75);
        g.addColorStop(0, `rgba(255, 213, 107, ${0.55 * glow})`);
        g.addColorStop(1, 'rgba(255, 213, 107, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - cs, cy - cs, cs * 2, cs * 2);
      }
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = P.body;
      ctx.fill();
      ctx.lineWidth = Math.max(1, cs * 0.05);
      ctx.strokeStyle = glow > 0.5 ? P.lampOn : P.bodyEdge;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = mix(P.lampOff, P.lampOn, glow);
      ctx.fill();
    }
    ctx.restore();
  }

  drawHover(now, windowMs) {
    if (!this.hover) return;
    const { ctx } = this;
    const cs = this.cs;
    const [x, y] = this.hover;
    const sx = x * cs + this.ox, sy = y * cs + this.oy;
    const cell = this.engine.grid.get(x, y);
    const tool = this.tool;
    ctx.save();
    if (tool === 'erase') {
      ctx.strokeStyle = PALETTE.erase;
      ctx.setLineDash([cs * 0.12, cs * 0.08]);
    } else {
      ctx.strokeStyle = PALETTE.hover;
    }
    if (tool !== 'hand' || (cell && cell.type === 'switch')) {
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(sx + 1.5, sy + 1.5, cs - 3, cs - 3, cs * 0.18);
      ctx.stroke();
    }
    ctx.restore();
    if (!cell && tool !== 'hand' && tool !== 'erase') {
      if (tool === 'trace') {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = PALETTE.traceOff;
        ctx.beginPath();
        ctx.arc(sx + cs / 2, sy + cs / 2, cs * 0.13, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        this.drawComponent({ type: tool, on: false }, null, x, y, sx, sy, cs, now, windowMs, 0.45);
      }
    }
  }
}

function mix(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s) => {
    const va = (pa >> s) & 255, vb = (pb >> s) & 255;
    return Math.round(va + (vb - va) * t);
  };
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}
