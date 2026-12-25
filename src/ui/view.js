// Canvas renderer. Draws the board every animation frame; signal changes
// are drawn as waves that travel from each net's drivers, plus little
// sparks that drift along live traces so current visibly "flows".
import { DIRS, TYPES, isInput, nodeCell, opp, wireNode } from '../core/engine.js';
import { parseKey } from '../core/grid.js';
import { MOTES, drawGoalTag, drawGuide, drawStroke } from './fx.js';

export const CELL = 32; // world units per cell at zoom 1

export const PALETTE = {
  doomed: 'rgba(255, 107, 122, 0.35)', // about to be erased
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
  lampHot: '#fffbe6',
  erase: '#ff6b7a',
  hover: 'rgba(255, 255, 255, 0.35)',
  select: '#9db4ff',
  labelText: '#9aa1bb',
  busOff: '#2f4a52',
  busOn: '#5fe0cf',
  busGlow: 'rgba(95, 224, 207, 0.16)',
  segOn: '#ff9d5c',
  segOff: '#2a2f42',
  text: '#e6e8f0',
};

// Hex digits on a 7-segment display: bit i lights segment "abcdefg"[i].
const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

// Accent colours for parts; labels are plain logic names.
export const GATE_STYLE = {
  not: { label: 'NOT', accent: '#ff8fa3' },
  and: { label: 'AND', accent: '#8fb8ff' },
  or: { label: 'OR', accent: '#c49bff' },
  xor: { label: 'XOR', accent: '#7fe0ff' },
  nand: { label: 'NAND', accent: '#f2c46d' },
  reg: { label: 'REG', accent: '#5fe0cf' },
  ram: { label: 'RAM', accent: '#ff9d5c' },
  rom: { label: 'ROM', accent: '#e0a0ff' },
  alu: { label: 'ALU', accent: '#ffd36b' },
  mux: { label: 'MUX', accent: '#9db4ff' },
  nib: { label: 'NIB', accent: '#9db4ff' },
  chip: { label: 'IC', accent: '#6ff0c0' },
  pin: { label: 'PIN', accent: '#c9cfdf' },
  screen: { label: 'SCR', accent: '#ff9d5c' },
  delay: { label: 'DLY', accent: '#c9cfdf' },
  latch: { label: 'SR', accent: '#ffc46b' },
  join: { label: 'J', accent: '#5fe0cf' },
  split: { label: 'S', accent: '#5fe0cf' },
  dff: { label: 'DFF', accent: '#f0a6ff' },
  clock: { label: 'CLK', accent: '#9be37a', dim: '#4c6a40' },
};

const QUALITY_LEVELS = [1, 0.75, 0.5, 0.375];
const BUSY_WIRES = 250; // above this many visible wires, draw simpler
const MAX_STEP_MS = 45; // fastest a wave may crawl per cell
const SPARK_SPEED = 2.2; // cells per second
const SPARK_GAP = 0.9; // cells between sparks

export const BRANCHES = new Set([7, 11, 13, 14, 15]); // connection masks with three or more sides
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t) => 1 - (1 - t) * (1 - t);

// Is the pointer somewhere the die doesn't reach, with a part to put down?
export const offDie = ({ die: d, hover: h, tool }) => !!d && !!h && tool !== 'hand' && tool !== 'erase' && (h[0] < d.x0 || h[0] > d.x1 || h[1] < d.y0 || h[1] > d.y1);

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
    this.ghost = {}; // placement settings for the ghost preview (dir, period, delay)
    this.selected = null;
    this.sprites = new Map(); // look key -> offscreen canvas, for the current zoom
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    // Beyond 2x costs fill rate for no visible gain; `quality` drops further when frames run slow.
    this.dpr = Math.min(window.devicePixelRatio || 1, 2) * (this.quality ?? 1);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
  }

  get cs() {
    return CELL * this.zoom;
  }

  // Screen position of a cell's centre.
  cellCenter(x, y) {
    return [(x + 0.5) * this.cs + this.ox, (y + 0.5) * this.cs + this.oy];
  }

  cellAt(sx, sy) {
    return [Math.floor((sx - this.ox) / this.cs), Math.floor((sy - this.oy) / this.cs)];
  }

  zoomAt(sx, sy, factor) {
    const z = Math.min(4, Math.max(0.15, this.zoom * factor));
    const k = z / this.zoom;
    this.ox = sx - (sx - this.ox) * k;
    this.oy = sy - (sy - this.oy) * k;
    this.zoom = z;
  }

  // Fit the board on screen, leaving `top` pixels free for overlay cards.
  fit(bounds, pad = 2, top = 0, bottom = 0, left = 0) {
    const h = Math.max(120, this.h - top - bottom);
    const w = Math.max(120, this.w - left);
    if (!bounds) {
      this.zoom = 1;
      this.ox = left + w / 2;
      this.oy = top + h / 2;
      return;
    }
    const cols = bounds.maxX - bounds.minX + 1 + pad * 2;
    const rows = bounds.maxY - bounds.minY + 1 + pad * 2;
    this.zoom = Math.min(2.2, Math.max(0.15, Math.min(w / (cols * CELL), h / (rows * CELL))));
    const cs = this.cs;
    this.ox = left + w / 2 - ((bounds.minX + bounds.maxX + 1) / 2) * cs;
    this.oy = top + h / 2 - ((bounds.minY + bounds.maxY + 1) / 2) * cs;
  }

  // Progress of a wave through a cell, in cell units: <0 not yet, 0..1 inside, >1 past.
  waveT(changeAt, dist, netIdx, now, windowMs) {
    if (changeAt === -Infinity) return Infinity;
    const net = this.engine.nets[netIdx];
    const step = Math.min(MAX_STEP_MS, windowMs / ((net ? net.maxDist : 0) + 1));
    return (now - changeAt) / step - dist;
  }

  // Adaptive resolution: if frames keep missing ~30fps, render fewer pixels; win them back when there's headroom.
  pace(now) {
    const dt = this.lastFrame ? Math.min(200, now - this.lastFrame) : 16;
    this.lastFrame = now;
    this.frameEma = (this.frameEma ?? 16) * 0.9 + dt * 0.1;
    if (++this.paceFrames < 20) return;
    const q = this.quality ?? 1;
    const levels = QUALITY_LEVELS;
    let i = levels.indexOf(q);
    if (this.frameEma > 30 && i < levels.length - 1) i++;
    else if (this.frameEma < 18 && i > 0 && now - (this.qualityAt || 0) > 4000) i--;
    else return;
    this.quality = levels[i];
    this.qualityAt = now;
    this.paceFrames = 0;
    this.resize();
  }

  render(now, windowMs) {
    this.paceFrames = this.paceFrames || 0;
    this.pace(now);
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
    if (this.die) {
      // the die you may build on, for a contract
      const d = this.die;
      ctx.save();
      ctx.setLineDash([cs * 0.3, cs * 0.2]);
      ctx.strokeStyle = 'rgba(111, 240, 192, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x0 * cs + this.ox, d.y0 * cs + this.oy, (d.x1 - d.x0 + 1) * cs, (d.y1 - d.y0 + 1) * cs);
      ctx.restore();
    }
    // Two layers so the north-south half of a bridge draws over the
    // east-west half.
    const layer = () => ({ dim: new Path2D(), lit: new Path2D(), sparks: new Path2D(), dots: new Path2D(), dotsLit: new Path2D() });
    const base = layer();
    const over = layer();
    const busL = layer(); // buses draw as wider teal ribbons
    const sparkR = Math.max(1.2, cs * 0.06);
    // Busy boards skip the sparks and glow so big circuits stay smooth.
    let busy = 0;
    for (const id of engine.wires.keys()) {
      const [x, y] = parseKey(nodeCell(id));
      if (visible(x, y) && ++busy > BUSY_WIRES) break;
    }
    this.busy = busy > BUSY_WIRES;
    const gap = this.busy || this.reducedMotion ? 0 : SPARK_GAP * cs;
    const drift = this.reducedMotion ? 0 : (now / 1000) * SPARK_SPEED * cs;

    // Adds the lit part of an arm [from -> to] at fraction f, plus sparks
    // along it. `L` is the path length from the driver to `from`.
    const armLit = (Ly, fx, fy, tx, ty, f, on, L) => {
      const a = on ? 0 : f;
      const b = on ? f : 1;
      if (b <= a) return;
      Ly.lit.moveTo(fx + (tx - fx) * a, fy + (ty - fy) * a);
      Ly.lit.lineTo(fx + (tx - fx) * b, fy + (ty - fy) * b);
      // Spark positions s along the arm satisfy (L + s - drift) mod gap == 0.
      for (let s = (((drift - L) % gap) + gap) % gap; s <= half; s += gap) {
        const u = s / half;
        if (u < a || u > b) continue;
        const px = fx + (tx - fx) * u, py = fy + (ty - fy) * u;
        Ly.sparks.moveTo(px + sparkR, py);
        Ly.sparks.arc(px, py, sparkR, 0, Math.PI * 2);
      }
    };

    for (const [id, w] of engine.wires) {
      const k = nodeCell(id);
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      const bridge = id !== k;
      const Ly = engine.nodeKind(id) === 'bus' ? busL : bridge && id.endsWith('#v') ? over : base;
      const cx = x * cs + this.ox + half;
      const cy = y * cs + this.oy + half;
      if (bridge) {
        // Always show the crossing so a bridge reads as a bridge; a free end
        // stops short, so it doesn't look joined to what's beside it.
        const a = id.endsWith('#v') ? 1 : 0;
        for (const d of [a, a + 2]) {
          const len = w.conn & (1 << d) ? half : half * 0.55;
          Ly.dim.moveTo(cx, cy);
          Ly.dim.lineTo(cx + DIRS[d][0] * len, cy + DIRS[d][1] * len);
        }
      } else if (!w.conn) {
        Ly.dim.moveTo(cx + cs * 0.13, cy);
        Ly.dim.arc(cx, cy, cs * 0.13, 0, Math.PI * 2);
      } else {
        for (let d = 0; d < 4; d++) {
          if (w.conn & (1 << d)) {
            Ly.dim.moveTo(cx, cy);
            Ly.dim.lineTo(cx + DIRS[d][0] * half, cy + DIRS[d][1] * half);
          }
        }
        if (BRANCHES.has(w.conn)) {
          const dots = w.lit ? Ly.dotsLit : Ly.dots; // a solder dot where wires branch
          const r = cs * (Ly === busL ? 0.3 : 0.2);
          dots.moveTo(cx + r, cy);
          dots.arc(cx, cy, r, 0, Math.PI * 2);
        }
      }
      const t = this.waveT(w.changeAt, w.dist, w.net, now, windowMs);
      if (!w.lit && t >= 1) continue; // dark and settled
      const L0 = w.dist * cs;
      if (w.enter >= 0) {
        const ex = cx + DIRS[w.enter][0] * half, ey = cy + DIRS[w.enter][1] * half;
        armLit(Ly, ex, ey, cx, cy, clamp01(t * 2), w.lit, L0);
      }
      const fOut = clamp01(t * 2 - 1);
      let any = false;
      for (let d = 0; d < 4; d++) {
        if (d === w.enter || !(w.conn & (1 << d))) continue;
        any = true;
        armLit(Ly, cx, cy, cx + DIRS[d][0] * half, cy + DIRS[d][1] * half, fOut, w.lit, L0 + half);
      }
      if (!any && w.enter < 0 && w.lit && !bridge) {
        Ly.lit.moveTo(cx + cs * 0.11, cy);
        Ly.lit.arc(cx, cy, cs * 0.11, 0, Math.PI * 2);
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const strokeLayer = (Ly, underlay) => {
      if (underlay) {
        ctx.lineCap = 'butt';
        ctx.strokeStyle = P.bg;
        ctx.lineWidth = cs * 0.46;
        ctx.stroke(Ly.dim);
        ctx.lineCap = 'round';
      }
      ctx.strokeStyle = P.traceOff;
      ctx.lineWidth = cs * 0.26;
      ctx.stroke(Ly.dim);
      if (!this.busy) {
        ctx.strokeStyle = P.traceGlow;
        ctx.lineWidth = cs * 0.62;
        ctx.stroke(Ly.lit);
      }
      ctx.strokeStyle = P.traceOn;
      ctx.lineWidth = cs * 0.22;
      ctx.stroke(Ly.lit);
      ctx.strokeStyle = P.traceCore;
      ctx.lineWidth = cs * 0.07;
      ctx.stroke(Ly.lit);
      ctx.fillStyle = P.traceOff;
      ctx.fill(Ly.dots);
      ctx.fillStyle = P.traceOn;
      ctx.fill(Ly.dotsLit);
      ctx.fillStyle = P.spark;
      ctx.fill(Ly.sparks);
    };
    strokeLayer(base, false);
    strokeLayer(over, true);
    // Buses: a dark ribbon with a teal edge; live buses glow teal.
    ctx.strokeStyle = P.busOff;
    ctx.lineWidth = cs * 0.44;
    ctx.stroke(busL.dim);
    ctx.strokeStyle = P.bg;
    ctx.lineWidth = cs * 0.16;
    ctx.stroke(busL.dim);
    ctx.strokeStyle = P.busGlow;
    ctx.lineWidth = cs * 0.7;
    ctx.stroke(busL.lit);
    ctx.strokeStyle = P.busOn;
    ctx.lineWidth = cs * 0.4;
    ctx.stroke(busL.lit);
    ctx.strokeStyle = P.bg;
    ctx.lineWidth = cs * 0.12;
    ctx.stroke(busL.lit);
    ctx.fillStyle = P.busOff;
    ctx.fill(busL.dots);
    ctx.fillStyle = P.busOn;
    ctx.fill(busL.dotsLit);
    ctx.fillStyle = P.spark;
    ctx.fill(busL.sparks);

    // Components: leads first, then each body from the sprite cache.
    if (this.spriteScale !== `${cs}|${this.dpr}`) {
      this.sprites.clear();
      this.spriteScale = `${cs}|${this.dpr}`;
    }
    this.drawStubs(cs, visible);
    for (const [k, c] of engine.grid.cells) {
      if (TYPES[c.type].wire || (this.die && c.type === 'label' && isCaption(c))) continue;
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      this.stampComponent(c, engine.comps.get(k), x, y, x * cs + this.ox, y * cs + this.oy, cs, now, windowMs);
    }

    this.drawScreens(visible);
    this.drawSelection();
    this.drawHover(now, windowMs);
    this.drawMoments(now);
    if (this.doomed) {
      ctx.fillStyle = P.doomed;
      ctx.strokeStyle = P.erase;
      ctx.lineWidth = 2;
      for (const [x, y] of this.doomed.values()) {
        ctx.fillRect(x * cs + this.ox, y * cs + this.oy, cs, cs);
        ctx.strokeRect(x * cs + this.ox + 1, y * cs + this.oy + 1, cs - 2, cs - 2);
      }
    }
    drawStroke(ctx, this.stroke, (x, y) => [x * cs + this.ox, y * cs + this.oy], cs);
  }

  // Framebuffer screens: a 16 x 16 panel standing above each screen part.
  drawScreens(visible) {
    const { ctx, engine } = this;
    const cs = this.cs;
    for (const [k, c] of engine.grid.cells) {
      if (c.type !== 'screen') continue;
      const [x, y] = parseKey(k);
      if (!visible(x, y) && !visible(x, y - 4)) continue;
      const st = engine.comps.get(k);
      const [cx, cy] = this.cellCenter(x, y);
      drawPanel(ctx, cx, cy - cs * 0.6, cs * 4, st && st.fb);
    }
  }

  // Goal tags when a level opens, and the solve burst (see fx.js).
  drawMoments(now) {
    const m = this.moments;
    if (!m) return;
    const { ctx } = this;
    const cs = this.cs;
    const bt = m.burstT(now);
    if (bt !== null) {
      for (const [gx, gy] of m.burstGoals) {
        const [cx, cy] = this.cellCenter(gx, gy);
        // the goal lamps light up for the moment
        const glow = 1 - Math.max(0, bt - 1) / 0.6;
        const g = ctx.createRadialGradient(cx, cy, cs * 0.1, cx, cy, cs);
        g.addColorStop(0, `rgba(255, 213, 107, ${0.85 * glow})`);
        g.addColorStop(1, 'rgba(255, 213, 107, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - cs, cy - cs, cs * 2, cs * 2);
        ctx.beginPath();
        ctx.arc(cx, cy, cs * (0.4 + bt * 1.8), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 213, 107, ${0.7 * (1 - bt / 1.6)})`;
        ctx.lineWidth = 3;
        ctx.stroke();
        if (this.reducedMotion) continue;
        for (const [, , , vx, vy, vz, mint] of MOTES) {
          const px = cx + vx * bt * cs * 0.9, py = cy + vz * bt * cs * 0.9 - (vy * bt - 4.9 * bt * bt) * cs * 0.3;
          ctx.fillStyle = mint ? PALETTE.spring : PALETTE.traceOn;
          const r = cs * (0.07 * (1 - bt / 1.6) + 0.02);
          ctx.fillRect(px - r, py - r, r * 2, r * 2);
        }
      }
    }
    const a = m.tagAlpha(now);
    if (a > 0) {
      const bob = this.reducedMotion ? 0 : Math.sin(now / 260) * 3;
      for (const [gx, gy] of m.goals) {
        const [cx, cy] = this.cellCenter(gx, gy);
        drawGoalTag(ctx, cx, cy - cs * 0.45 + bob, a, Math.min(1.3, Math.max(0.8, cs / 40)));
      }
    }
    const h = cs / 2 - 2;
    drawGuide(ctx, m.guide, now, (x, y) => {
      const [cx, cy] = this.cellCenter(x, y);
      return [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]];
    }, (x, y) => this.cellCenter(x, y), Math.min(1.3, Math.max(0.8, cs / 40)), this.reducedMotion);
  }

  drawSelection() {
    if (!this.selected) return;
    const { ctx } = this;
    const cs = this.cs;
    const [x, y] = this.selected;
    ctx.save();
    ctx.strokeStyle = PALETTE.select;
    ctx.lineWidth = 2;
    ctx.setLineDash([cs * 0.14, cs * 0.1]);
    ctx.beginPath();
    ctx.roundRect(x * cs + this.ox + 1, y * cs + this.oy + 1, cs - 2, cs - 2, cs * 0.18);
    ctx.stroke();
    ctx.restore();
  }

  // Short leads from component bodies out to the traces they touch, all
  // batched into four paths (live/dark, bit/bus).
  drawStubs(cs, visible) {
    const { ctx, engine } = this;
    const cells = engine.grid.cells;
    const half = cs / 2;
    const paths = { traceOn: new Path2D(), traceOff: new Path2D(), busOn: new Path2D(), busOff: new Path2D() };
    for (const [k, c] of cells) {
      const T = TYPES[c.type];
      if (T.wire || T.inert) continue;
      const [x, y] = parseKey(k);
      if (!visible(x, y)) continue;
      const ports = T.ports(c);
      const cx = x * cs + this.ox + half, cy = y * cs + this.oy + half;
      for (let d = 0; d < 4; d++) {
        if (ports[d] === 'none') continue;
        const nk = `${x + DIRS[d][0]},${y + DIRS[d][1]}`;
        const n = cells.get(nk);
        if (!n || !TYPES[n.type].wire) continue;
        if (!(engine.wires.get(wireNode(nk, n, opp(d)))?.conn & (1 << opp(d)))) continue; // only passing by
        const net = engine.nets[engine.portNet.get(`${k}:${d}`)];
        const on = net && net.value && net.wires.length;
        const bus = ports[d] === 'bin' || ports[d] === 'bout';
        const path = paths[`${bus ? 'bus' : 'trace'}${on ? 'On' : 'Off'}`];
        path.moveTo(cx + DIRS[d][0] * cs * 0.3, cy + DIRS[d][1] * cs * 0.3);
        path.lineTo(cx + DIRS[d][0] * half, cy + DIRS[d][1] * half);
      }
    }
    ctx.lineCap = 'butt';
    const widths = { traceOn: 0.22, traceOff: 0.26, busOn: 0.4, busOff: 0.4 };
    for (const [name, path] of Object.entries(paths)) {
      ctx.strokeStyle = PALETTE[name];
      ctx.lineWidth = cs * widths[name];
      ctx.stroke(path);
    }
  }

  // Parts are drawn once per look into a small offscreen sprite and then
  // stamped with drawImage. The key captures everything that changes the
  // look; null means "animating right now, draw it live".
  spriteKey(c, st, now, windowMs) {
    const t = c.type;
    if (t === 'label') return null;
    if (t === 'lamp') {
      const g = this.lampGlow(st, now, windowMs);
      return g === 0 || g === 1 ? `l${g}` : null;
    }
    if (t === 'switch') return st && now - st.toggledAt < 140 ? null : `s${c.on ? 1 : 0}`;
    if (t === 'source') return `p${this.reducedMotion ? 6 : Math.round((0.5 + 0.5 * Math.sin(now / 420)) * 12)}`;
    if (t === 'display') return `7${st ? st.value & 15 : 'x'}`;
    if (t === 'clock') return `c${c.period}|${st ? `${st.phase}|${st.out}` : 'x'}`;
    if (t === 'delay') return `d${c.dir | 0}|${c.delay}|${st ? `${(st.buf || []).join('')}|${st.out}` : 'x'}`;
    return `${t}|${c.dir | 0}|${c.bit | 0}|${st ? `${st.out | 0}|${st.q ? 1 : 0}` : 'x'}`;
  }

  lampGlow(st, now, windowMs) {
    let glow = st && st.lit ? 1 : 0;
    if (st && st.changeAt !== -Infinity) {
      const arrive = st.via >= 0 ? st.arrive[st.via] : 0;
      const f = clamp01(this.waveT(st.changeAt, arrive, st.viaNet, now, windowMs));
      glow = st.lit ? f : 1 - f;
    }
    return glow;
  }

  stampComponent(c, st, x, y, sx, sy, cs, now, windowMs) {
    const key = this.spriteKey(c, st, now, windowMs);
    if (key === null) return this.drawComponent(c, st, x, y, sx, sy, cs, now, windowMs, 1);
    let sprite = this.sprites.get(key);
    if (!sprite) {
      const px = Math.ceil(cs * 2 * this.dpr);
      sprite = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(px, px) : Object.assign(document.createElement('canvas'), { width: px, height: px });
      const sctx = sprite.getContext('2d');
      sctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const main = this.ctx;
      this.ctx = sctx;
      if (c.type === 'source') this.pulseOverride = Number(key.slice(1)) / 12;
      try {
        this.drawComponent(c, st, x, y, cs / 2, cs / 2, cs, now, windowMs, 1);
      } finally {
        this.ctx = main;
        this.pulseOverride = undefined;
      }
      if (this.sprites.size > 800) this.sprites.clear();
      this.sprites.set(key, sprite);
    }
    this.ctx.drawImage(sprite, sx - cs / 2, sy - cs / 2, cs * 2, cs * 2);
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

    if (c.type === 'source') {
      // "Spring": a hexagonal cell that is always live.
      const pulse = this.pulseOverride ?? (this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 420));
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
      // "Toggle": a mint-rimmed box holding a pill with a sliding knob.
      const t = st ? clamp01((now - st.toggledAt) / 140) : 1;
      const k = easeOut(t);
      const onPos = c.on ? k : 1 - k;
      rr(sx + cs * 0.05, sy + cs * 0.05, cs * 0.9, cs * 0.9, cs * 0.16);
      ctx.fillStyle = P.body;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, cs * 0.07);
      ctx.strokeStyle = c.on ? P.spring : '#4f9c83';
      ctx.stroke();
      rr(sx + cs * 0.15, sy + cs * 0.29, cs * 0.7, cs * 0.42, cs * 0.21);
      ctx.fillStyle = c.on ? '#2c6b57' : P.bg;
      ctx.fill();
      const kx = sx + cs * (0.36 + 0.28 * onPos);
      ctx.fillStyle = c.on ? P.spring : '#c3c9dc';
      ctx.beginPath();
      ctx.arc(kx, cy, cs * 0.18, 0, Math.PI * 2);
      ctx.fill();
    } else if (c.type === 'lamp') {
      const glow = this.lampGlow(st, now, windowMs);
      if (glow > 0) {
        lampHalo(ctx, cx, cy, cs, glow);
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
      ctx.fillStyle = mix(P.lampOff, P.lampHot, glow);
      ctx.fill();
    } else if (c.type === 'display') {
      this.drawDisplay(st ? st.value & 15 : null, sx, sy, cs);
    } else if (c.type === 'label') {
      if (cs >= 9) {
        const size = Math.max(9, cs * 0.42);
        ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = P.labelText;
        const text = c.text || (alpha < 1 ? 'Aa' : '');
        if (c.align === 'center') {
          ctx.textAlign = 'center';
          ctx.fillText(text, cx, cy);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(text, sx + cs * 0.12, cy);
        }
      }
    } else if (GATE_STYLE[c.type]) {
      this.drawPart(c, st, sx, sy, cs, now);
    }
    ctx.restore();
  }

  // Directional parts (gates, delay) and the clock.
  drawPart(c, st, sx, sy, cs, now) {
    const { ctx } = this;
    const P = PALETTE;
    const style = GATE_STYLE[c.type];
    const cx = sx + cs / 2, cy = sy + cs / 2;
    const out = st ? st.out : 0;
    const line = Math.max(1, cs * 0.05);

    if (c.type === 'clock') {
      const period = c.period ?? 8;
      const phase = st && st.phase !== undefined ? st.phase : -1;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = P.body;
      ctx.fill();
      ctx.lineWidth = line;
      ctx.strokeStyle = out ? style.accent : P.bodyEdge;
      ctx.stroke();
      // Sweep: how far through the period we are.
      const frac = (phase + 1) / period;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, cs * 0.3, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = out ? style.accent : style.dim;
      ctx.globalAlpha *= out ? 0.9 : 0.6;
      ctx.fill();
      ctx.globalAlpha /= out ? 0.9 : 0.6;
      if (cs >= 18) this.label(String(period), cx, cy, cs * 0.26, P.text, P.body);
      return;
    }

    // Body, rotated to face c.dir: output nub on the front edge.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(((c.dir || 0) * Math.PI) / 2);
    ctx.beginPath();
    ctx.roundRect(-cs * 0.4, -cs * 0.4, cs * 0.72, cs * 0.8, [cs * 0.1, cs * 0.34, cs * 0.34, cs * 0.1]);
    ctx.fillStyle = P.body;
    ctx.fill();
    ctx.lineWidth = line;
    ctx.strokeStyle = style.accent;
    ctx.stroke();
    // Inputs: dark sockets. Output: an arrow out of the front.
    const ports = TYPES[c.type].ports({ ...c, dir: 0 });
    ctx.fillStyle = P.bg;
    ctx.strokeStyle = style.accent;
    for (let d = 0; d < 4; d++) {
      if (!isInput(ports[d])) continue;
      ctx.beginPath();
      ctx.arc(DIRS[d][0] * cs * 0.4, DIRS[d][1] * cs * 0.4, cs * 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cs * 0.5, 0);
    ctx.lineTo(cs * 0.3, -cs * 0.17);
    ctx.lineTo(cs * 0.3, cs * 0.17);
    ctx.closePath();
    ctx.fillStyle = out ? P.traceOn : '#fff4dc';
    ctx.fill();
    if (c.type === 'latch' || c.type === 'dff') {
      // Second output (not-Q): back for the latch, right side for the flip-flop.
      const nq = st && st.q ? 0 : 1;
      const [nx, ny] = c.type === 'latch' ? [-cs * 0.36, 0] : [0, cs * 0.34];
      ctx.beginPath();
      ctx.arc(nx, ny, cs * 0.07, 0, Math.PI * 2);
      ctx.fillStyle = st && nq ? P.traceOn : P.knobOff;
      ctx.fill();
      if (c.type === 'dff') {
        // Clock notch on the left (north when facing east).
        ctx.beginPath();
        ctx.moveTo(-cs * 0.1, -cs * 0.34);
        ctx.lineTo(0, -cs * 0.22);
        ctx.lineTo(cs * 0.1, -cs * 0.34);
        ctx.strokeStyle = style.accent;
        ctx.lineWidth = line;
        ctx.stroke();
      }
    }
    if (c.type === 'delay') {
      // Pipeline dots, oldest nearest the output.
      const n = c.delay ?? 2;
      const buf = (st && st.buf) || [];
      const shown = Math.min(n, 6);
      for (let i = 0; i < shown; i++) {
        const px = -cs * 0.22 + (shown === 1 ? cs * 0.2 : (i * cs * 0.4) / (shown - 1));
        const v = buf[Math.round((i * (n - 1)) / Math.max(1, shown - 1))];
        ctx.beginPath();
        ctx.arc(px, cs * 0.18, cs * 0.045, 0, Math.PI * 2);
        ctx.fillStyle = v ? P.traceOn : P.knobOff;
        ctx.fill();
      }
    }
    ctx.restore();
    if (cs >= 18) {
      const text =
        c.type === 'delay' ? `${c.delay ?? 2}`
        : c.type === 'join' || c.type === 'split' ? `b${c.bit ?? 0}`
        : style.label;
      const dy = c.type === 'delay' ? -cs * 0.06 : 0;
      this.label(text, cx - DIRS[c.dir || 0][0] * cs * 0.02, cy - DIRS[c.dir || 0][1] * cs * 0.02 + dy, cs * (text.length > 3 ? 0.18 : text.length > 2 ? 0.23 : 0.28), style.accent);
    }
  }

  // A 7-segment digit (hex) filling the cell. `value` null = ghost preview.
  drawDisplay(value, sx, sy, cs) {
    const { ctx } = this;
    const P = PALETTE;
    ctx.beginPath();
    ctx.roundRect(sx + cs * 0.06, sy + cs * 0.02, cs * 0.88, cs * 0.96, cs * 0.12);
    ctx.fillStyle = '#0c0e14';
    ctx.fill();
    ctx.lineWidth = Math.max(1, cs * 0.04);
    ctx.strokeStyle = P.bodyEdge;
    ctx.stroke();
    const on = value === null ? 0x7f : SEGMENTS[value];
    const w = cs * 0.46, h = cs * 0.36, t = Math.max(1.5, cs * 0.085);
    const x0 = sx + (cs - w) / 2, y0 = sy + cs * 0.14;
    // a b c d e f g as line segments.
    const segs = [
      [x0, y0, x0 + w, y0],
      [x0 + w, y0, x0 + w, y0 + h],
      [x0 + w, y0 + h, x0 + w, y0 + 2 * h],
      [x0, y0 + 2 * h, x0 + w, y0 + 2 * h],
      [x0, y0 + h, x0, y0 + 2 * h],
      [x0, y0, x0, y0 + h],
      [x0, y0 + h, x0 + w, y0 + h],
    ];
    ctx.lineCap = 'round';
    ctx.lineWidth = t;
    segs.forEach(([ax, ay, bx, by], i) => {
      const lit = (on >> i) & 1;
      const gx = (bx - ax) ? t * 0.7 : 0, gy = (by - ay) ? t * 0.7 : 0;
      ctx.strokeStyle = lit && value !== null ? P.segOn : P.segOff;
      ctx.beginPath();
      ctx.moveTo(ax + gx, ay + gy);
      ctx.lineTo(bx - gx, by - gy);
      ctx.stroke();
    });
  }

  label(text, x, y, size, color, halo) {
    const { ctx } = this;
    ctx.font = `700 ${size}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (halo) {
      ctx.lineWidth = size * 0.28;
      ctx.strokeStyle = halo;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y + size * 0.05);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y + size * 0.05);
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
    const refused = offDie(this);
    if (tool === 'erase' || refused) {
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
    if (tool === 'ip' && this.stamp) {
      // an IP block: its whole footprint, see-through
      for (const [dx, dy, c] of this.stamp) {
        const gx = sx + dx * cs, gy = sy + dy * cs;
        if (TYPES[c.type].wire) {
          ctx.save();
          ctx.globalAlpha = 0.45;
          ctx.fillStyle = c.type === 'bus' ? PALETTE.busOn : PALETTE.traceOn;
          ctx.fillRect(gx + cs * 0.38, gy + cs * 0.38, cs * 0.24, cs * 0.24);
          ctx.restore();
        } else this.drawComponent(c, null, x + dx, y + dy, gx, gy, cs, now, windowMs, 0.45);
      }
      return;
    }
    if (!cell && !refused && tool !== 'hand' && tool !== 'erase') {
      if (tool === 'trace' || tool === 'bridge' || tool === 'bus') {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = PALETTE.traceOff;
        ctx.beginPath();
        ctx.arc(sx + cs / 2, sy + cs / 2, cs * 0.13, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        this.drawComponent({ type: tool, on: false, ...this.ghost }, null, x, y, sx, sy, cs, now, windowMs, 0.45);
      }
    }
  }
}

// A starter board's sentence-long note. On a contract the card and its "?"
// already say it, so the board keeps only its short names (A, Q, Carry).
export const isCaption = (c) => (c.text || '').split(' ').length > 3;

// The light round a lit lamp: a wide halo and eight short rays, so a lit lamp
// stands out from the lit trace feeding it even when the board is small.
export function lampHalo(ctx, cx, cy, cs, glow) {
  const g = ctx.createRadialGradient(cx, cy, cs * 0.2, cx, cy, cs);
  g.addColorStop(0, `rgba(255, 213, 107, ${0.9 * glow})`);
  g.addColorStop(0.5, `rgba(255, 213, 107, ${0.4 * glow})`);
  g.addColorStop(1, 'rgba(255, 213, 107, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - cs, cy - cs, cs * 2, cs * 2);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) * Math.PI) / 4, x = Math.cos(a) * cs, y = Math.sin(a) * cs;
    ctx.moveTo(cx + x * 0.6, cy + y * 0.6);
    ctx.lineTo(cx + x * 0.84, cy + y * 0.84);
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.5, cs * 0.08);
  ctx.strokeStyle = `rgba(255, 240, 200, ${0.9 * glow})`;
  ctx.stroke();
}

// A 16 x 16 framebuffer drawn as a little monitor whose bottom-centre is (cx, by).
export function drawPanel(ctx, cx, by, size, fb) {
  const x0 = cx - size / 2, y0 = by - size;
  ctx.fillStyle = '#0b0d14';
  ctx.strokeStyle = '#3d4560';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x0 - 4, y0 - 4, size + 8, size + 8, 6);
  ctx.fill();
  ctx.stroke();
  const p = size / 16;
  for (let i = 0; i < 256; i++) {
    const v = fb ? fb[i] | 0 : 0;
    if (!v) continue;
    const t = v / 15;
    ctx.fillStyle = `rgb(${Math.round(60 + 195 * t)}, ${Math.round(40 + 150 * t)}, ${Math.round(30 + 40 * t)})`;
    ctx.fillRect(x0 + (i & 15) * p, y0 + (i >> 4) * p, Math.ceil(p), Math.ceil(p));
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
