// Campaign moments shared by both views: "goal" tags over a level's lamps when
// it opens, and the solve moment (a burst from each goal, plus an optional
// chime). Sound is off unless the player turns it on; it's synthesised with
// WebAudio, so there are no sound files.

const SOUND_KEY = 'sparkloom.sound.v1';

export const sound = {
  get on() {
    try {
      return localStorage.getItem(SOUND_KEY) === '1';
    } catch {
      return false;
    }
  },
  set on(v) {
    try {
      localStorage.setItem(SOUND_KEY, v ? '1' : '0');
    } catch {
      /* fine: off next visit */
    }
  },
};

let audio = null;
// A short rising arpeggio. Called only from a user's click (Check), so the
// browser allows audio to start.
export function chime(stars = 1) {
  if (!sound.on) return;
  try {
    audio ||= new AudioContext();
    const t0 = audio.currentTime + 0.02;
    const notes = [523.25, 659.25, 783.99, 1046.5].slice(0, 2 + Math.min(2, stars));
    notes.forEach((f, i) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      const t = t0 + i * 0.09;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + 0.55);
    });
  } catch {
    /* no audio here: silent */
  }
}

// The cells a level wants lit: its lamps and displays.
export function goalCells(grid) {
  const out = [];
  for (const [k, c] of grid.cells) {
    if (c.type === 'lamp' || c.type === 'display') out.push(k.split(',').map(Number));
  }
  return out;
}

// State both views read while drawing: tags until `tagsUntil`, bursts from `burstAt`.
export class Moments {
  constructor() {
    this.goals = [];
    this.tagsFrom = 0;
    this.tagsUntil = 0;
    this.burstAt = -Infinity;
    this.burstGoals = [];
  }

  showGoals(goals, now, delay = 0, ms = 5200) {
    this.goals = goals;
    this.tagsFrom = now + delay;
    this.tagsUntil = now + delay + ms;
  }

  burst(goals, now) {
    this.burstGoals = goals;
    this.burstAt = now;
    this.tagsUntil = 0;
  }

  // 0..1 fade for the goal tags
  tagAlpha(now) {
    if (now < this.tagsFrom || now > this.tagsUntil) return 0;
    return Math.min(1, (now - this.tagsFrom) / 250, (this.tagsUntil - now) / 600);
  }

  // seconds since the solve burst began, or null when it's over
  burstT(now) {
    const t = (now - this.burstAt) / 1000;
    return t >= 0 && t < 1.6 ? t : null;
  }
}

// A small "GOAL" pill with a pointer, drawn at a screen point (2D canvas).
export function drawGoalTag(ctx, sx, sy, alpha, scale = 1) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `700 ${11 * scale}px ui-sans-serif, system-ui, sans-serif`;
  const w = ctx.measureText('GOAL').width + 12 * scale, h = 18 * scale;
  ctx.fillStyle = '#ffb547';
  ctx.beginPath();
  ctx.roundRect(sx - w / 2, sy - h - 7 * scale, w, h, h / 2);
  ctx.moveTo(sx - 5 * scale, sy - 7.5 * scale);
  ctx.lineTo(sx + 5 * scale, sy - 7.5 * scale);
  ctx.lineTo(sx, sy);
  ctx.fill();
  ctx.fillStyle = '#1a1408';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GOAL', sx, sy - h / 2 - 7 * scale);
  ctx.restore();
}

// Deterministic spray of motes for a burst: [dx, dy, dz, vx, vy, vz, mint?]
export const MOTES = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2 + (i % 3) * 0.4;
  const sp = 1.1 + ((i * 7) % 5) * 0.25;
  return [Math.cos(a) * 0.15, 0.5, Math.sin(a) * 0.15, Math.cos(a) * sp, 3.2 + ((i * 5) % 4) * 0.5, Math.sin(a) * sp, i % 4 === 0];
});

// Guide overlay: pulsing outlines on the cells still to place and a hand
// pointing at the next one. `corners(x, y)` gives a cell's four screen
// corners, `center(x, y)` its centre (both views supply their own).
export function drawGuide(ctx, guide, now, corners, center, scale = 1, reduced = false) {
  if (!guide || !guide.todo.length) return;
  const pulse = reduced ? 0.7 : 0.55 + 0.35 * Math.sin(now / 220);
  ctx.save();
  ctx.lineWidth = 2 * scale;
  ctx.setLineDash([5 * scale, 4 * scale]);
  ctx.lineDashOffset = reduced ? 0 : -now / 60;
  guide.todo.forEach(([x, y], i) => {
    const p = corners(x, y);
    ctx.beginPath();
    ctx.moveTo(...p[0]);
    for (let j = 1; j < 4; j++) ctx.lineTo(...p[j]);
    ctx.closePath();
    ctx.fillStyle = `rgba(255, 181, 71, ${i === 0 ? 0.22 * pulse : 0.08})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(255, 181, 71, ${i === 0 ? pulse : 0.45})`;
    ctx.stroke();
  });
  ctx.setLineDash([]);
  // the hand: for a wire it slides along the cells to drag over, otherwise it
  // bobs toward the next cell
  let run = 1;
  if (guide.tool === 'trace') while (run < guide.todo.length && Math.abs(guide.todo[run][0] - guide.todo[run - 1][0]) + Math.abs(guide.todo[run][1] - guide.todo[run - 1][1]) === 1) run++;
  const slides = run > 1 && !reduced;
  const t = slides ? Math.min(run - 1, ((now / 1000) % (run / 7 + 0.9)) * 7) : 0;
  const i0 = Math.floor(t), i1 = Math.min(run - 1, i0 + 1);
  const a = center(...guide.todo[i0]), b = center(...guide.todo[i1]);
  const hx = a[0] + (b[0] - a[0]) * (t - i0), hy = a[1] + (b[1] - a[1]) * (t - i0);
  const bob = reduced || slides ? 0 : Math.abs(Math.sin(now / 300)) * 8 * scale;
  const s = 20 * scale;
  ctx.translate(hx + s * 0.4, hy + s * 0.4 + bob);
  ctx.rotate(-0.5);
  ctx.fillStyle = '#fff4dc';
  ctx.strokeStyle = '#1a1408';
  ctx.lineWidth = 1.6 * scale;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-s * 0.45, s * 1.15);
  ctx.lineTo(-s * 0.05, s * 0.95);
  ctx.lineTo(s * 0.15, s * 1.6);
  ctx.lineTo(s * 0.45, s * 1.5);
  ctx.lineTo(s * 0.25, s * 0.85);
  ctx.lineTo(s * 0.7, s * 0.8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// The wire being dragged: a pale line where it will go, a mint ring where it
// connects at its ends, and a rose "!" wherever it would also join a net it
// only brushes past. `pt(x, y)` maps cell coordinates (centre = +0.5) to the
// screen; `cs` is the cell size in pixels.
export function drawStroke(ctx, stroke, now, pt, cs, reduced = false) {
  if (!stroke) return;
  const mid = ([x, y]) => pt(x + 0.5, y + 0.5);
  const edge = (a, b) => pt((a[0] + b[0] + 1) / 2, (a[1] + b[1] + 1) / 2);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const line = new Path2D();
  for (const { cells, from, to } of stroke.pieces()) {
    const beside = (p, q) => q && Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) === 1;
    line.moveTo(...(beside(cells[0], from) ? edge(cells[0], from) : mid(cells[0])));
    for (const p of cells) line.lineTo(...mid(p));
    if (beside(cells.at(-1), to)) line.lineTo(...edge(cells.at(-1), to));
  }
  const w = Math.max(3, cs * 0.2);
  ctx.strokeStyle = 'rgba(255, 224, 163, 0.28)';
  ctx.lineWidth = w * 2.6;
  ctx.stroke(line);
  ctx.strokeStyle = '#ffe0a3';
  ctx.lineWidth = w;
  ctx.stroke(line);
  const r = Math.max(6, cs * 0.24);
  const pulse = reduced ? 1 : 1 + 0.18 * Math.sin(now / 110);
  const links = stroke.links();
  for (const l of links) {
    if (!l.ok) continue;
    ctx.beginPath();
    ctx.arc(...edge(l.from, l.to), r, 0, Math.PI * 2);
    ctx.strokeStyle = '#6ff0c0';
    ctx.lineWidth = Math.max(2, r * 0.35);
    ctx.stroke();
  }
  const shown = new Set(); // one "!" per net, a bar at every touching cell
  for (const l of links) {
    if (l.ok) continue;
    ctx.beginPath();
    ctx.moveTo(...mid(l.from));
    ctx.lineTo(...mid(l.to));
    ctx.strokeStyle = '#ff6b7a';
    ctx.lineWidth = w;
    ctx.stroke();
    if (shown.has(l.net)) continue;
    shown.add(l.net);
    const [x, y] = edge(l.from, l.to);
    const R = Math.max(9, r * 1.2) * pulse;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fillStyle = '#ff6b7a';
    ctx.fill();
    ctx.fillStyle = '#1a0c0f';
    ctx.font = `900 ${R * 1.4}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', x, y + 1);
  }
  ctx.restore();
}
