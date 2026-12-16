import { Grid } from './core/grid.js';
import { Engine, TYPES, DELAY_MAX, PERIOD_MIN, PERIOD_MAX, clampInt } from './core/engine.js';
import { parseLayout } from './core/layout.js';
import { View } from './ui/view.js';
import { Input } from './ui/input.js';

// Gallery: AND / OR / XOR / NOT with toggles, a clock driving a lamp
// directly and through a 3-tick delay, and two traces crossing on a bridge.
const DEMO = `
.o==.......o==.......o==................
...=.........=.........=................
...A==L......R==L......X==L....o==N==L..
...=.........=.........=................
.o==.......o==.......o==................
........................................
........................................
.C=====L......o.........................
.=............=.........................
.===D==L...o==+===L.....................
..............=.........................
..............L.........................
`;
const DEMO_LEGEND = { D: { type: 'delay', dir: 0, delay: 3 }, C: { type: 'clock', period: 8 } };

const PLACEABLE = new Set(['trace', 'bridge', 'source', 'switch', 'lamp', 'not', 'and', 'or', 'xor', 'delay', 'clock']);
const NAMES = {
  trace: 'Trace', bridge: 'Bridge', source: 'Spring', switch: 'Toggle', lamp: 'Lamp',
  not: 'NOT', and: 'AND', or: 'OR', xor: 'XOR', delay: 'Delay', clock: 'Clock',
};
// The one numeric setting a part has, if any.
const SETTING = {
  delay: { prop: 'delay', label: 'Delay', min: 1, max: DELAY_MAX, def: 2 },
  clock: { prop: 'period', label: 'Period', min: PERIOD_MIN, max: PERIOD_MAX, def: 8 },
};
const editable = (type) => !!(TYPES[type] && (TYPES[type].directional || SETTING[type]));

const grid = new Grid();
const engine = new Engine(grid);
const canvas = document.getElementById('board');
const view = new View(canvas, engine);

const app = {
  tool: 'hand',
  playing: true,
  tps: 4,
  lastTick: 0,
  selected: null, // [x, y] of a part picked with the Hand tool
  // Settings for the next part placed.
  defaults: { dir: 0, delay: 2, period: 8 },

  makeCell(tool) {
    const c = { type: tool };
    if (tool === 'switch') c.on = false;
    if (TYPES[tool].directional) c.dir = this.defaults.dir;
    if (SETTING[tool]) c[SETTING[tool].prop] = this.defaults[SETTING[tool].prop];
    return c;
  },

  applyTool(tool, x, y, first) {
    const cell = grid.get(x, y);
    const now = performance.now();
    if (tool === 'erase') {
      grid.remove(x, y);
      if (this.selected && this.selected[0] === x && this.selected[1] === y) this.select(null);
    } else if (PLACEABLE.has(tool)) {
      if (cell && first && cell.type === tool) {
        // Clicking a part with its own tool flips or turns it.
        if (tool === 'switch') engine.toggle(x, y, now);
        else if (TYPES[tool].directional) this.rotateAt(x, y);
        return;
      }
      if (cell && !first) return; // drags only fill empty cells
      grid.set(x, y, this.makeCell(tool));
    }
    engine.settle(now);
  },

  endStroke() {},

  // Hand-tool tap.
  interact(x, y) {
    const c = grid.get(x, y);
    if (c && c.type === 'switch') engine.toggle(x, y, performance.now());
    else if (c && editable(c.type)) this.select([x, y]);
    else this.select(null);
  },

  select(pos) {
    this.selected = pos;
    view.selected = pos;
    this.refreshInspector();
  },

  rotateAt(x, y) {
    const c = grid.get(x, y);
    if (!c || !TYPES[c.type].directional) return false;
    grid.set(x, y, { ...c, dir: ((c.dir || 0) + 1) & 3 });
    engine.settle(performance.now());
    return true;
  },

  // R: turn the selected part, else the part under the cursor, else the
  // direction new parts are placed in.
  rotate() {
    if (this.selected && this.rotateAt(...this.selected)) return;
    if (view.hover && this.rotateAt(...view.hover)) return;
    this.defaults.dir = (this.defaults.dir + 1) & 3;
    view.ghost = { ...view.ghost, dir: this.defaults.dir };
    this.refreshInspector();
  },

  adjust(delta) {
    const t = this.inspectorTarget();
    if (!t || !SETTING[t.type]) return;
    const s = SETTING[t.type];
    if (t.cell) {
      t.cell[s.prop] = clampInt((t.cell[s.prop] ?? s.def) + delta, s.min, s.max);
    } else {
      this.defaults[s.prop] = clampInt(this.defaults[s.prop] + delta, s.min, s.max);
      view.ghost = { ...view.ghost, [s.prop]: this.defaults[s.prop] };
    }
    this.refreshInspector();
  },

  // What the inspector edits: the selected part, or the current tool's defaults.
  inspectorTarget() {
    if (this.selected) {
      const cell = grid.get(...this.selected);
      if (cell) return { type: cell.type, cell };
    }
    if (editable(this.tool)) return { type: this.tool, cell: null };
    return null;
  },

  refreshInspector() {
    const box = document.getElementById('inspector');
    const t = this.inspectorTarget();
    box.hidden = !t;
    if (!t) return;
    const s = SETTING[t.type];
    box.querySelector('.insp-name').textContent = t.cell ? NAMES[t.type] : `New ${NAMES[t.type]}`;
    document.getElementById('rotate').hidden = !TYPES[t.type].directional;
    document.getElementById('value-group').hidden = !s;
    if (s) {
      const v = t.cell ? t.cell[s.prop] ?? s.def : this.defaults[s.prop];
      document.getElementById('value-label').textContent = s.label;
      document.getElementById('value').textContent = String(v);
      document.getElementById('dec').disabled = v <= s.min;
      document.getElementById('inc').disabled = v >= s.max;
    }
  },

  setTool(tool) {
    this.tool = tool;
    view.tool = tool;
    view.ghost = { dir: this.defaults.dir, delay: this.defaults.delay, period: this.defaults.period };
    for (const b of document.querySelectorAll('[data-tool]')) {
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    }
    canvas.dataset.tool = tool;
    if (tool !== 'hand') this.select(null);
    else this.refreshInspector();
  },

  setPlaying(on) {
    this.playing = on;
    this.lastTick = performance.now();
    const btn = document.getElementById('play');
    btn.setAttribute('aria-pressed', String(on));
    btn.querySelector('.label').textContent = on ? 'Pause' : 'Play';
    btn.title = on ? 'Pause (Space)' : 'Play (Space)';
  },

  step() {
    this.setPlaying(false);
    engine.tick(performance.now());
  },

  loadDemo() {
    grid.clear();
    this.select(null);
    parseLayout(DEMO, { grid, legend: DEMO_LEGEND });
    engine.build(-Infinity);
    view.fit(grid.bounds());
  },
};

new Input(canvas, view, app);

// Toolbar wiring.
for (const b of document.querySelectorAll('[data-tool]')) {
  b.addEventListener('click', () => app.setTool(b.dataset.tool));
}
document.getElementById('play').addEventListener('click', () => app.setPlaying(!app.playing));
document.getElementById('step').addEventListener('click', () => app.step());
document.getElementById('rotate').addEventListener('click', () => app.rotate());
document.getElementById('dec').addEventListener('click', () => app.adjust(-1));
document.getElementById('inc').addEventListener('click', () => app.adjust(1));
const speed = document.getElementById('speed');
const speedOut = document.getElementById('speed-out');
speed.addEventListener('input', () => {
  app.tps = Number(speed.value);
  speedOut.textContent = `${app.tps}/s`;
});
document.getElementById('demo').addEventListener('click', () => app.loadDemo());
document.getElementById('clear').addEventListener('click', () => {
  if (grid.cells.size && !confirm('Clear the whole board?')) return;
  grid.clear();
  app.select(null);
  engine.settle(performance.now());
});

const KEYS = {
  h: 'hand', t: 'trace', w: 'trace', b: 'bridge', s: 'source', g: 'switch', l: 'lamp',
  n: 'not', a: 'and', o: 'or', x: 'xor', d: 'delay', c: 'clock', e: 'erase',
};
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === ' ') {
    e.preventDefault();
    app.setPlaying(!app.playing);
  } else if (k === '.') {
    app.step();
  } else if (k === 'f') {
    view.fit(grid.bounds());
  } else if (k === 'r') {
    app.rotate();
  } else if (k === '[' || k === '-') {
    app.adjust(-1);
  } else if (k === ']' || k === '=' || k === '+') {
    app.adjust(1);
  } else if (k === 'escape') {
    app.select(null);
  } else if (k === 'delete' || k === 'backspace') {
    if (app.selected) {
      grid.remove(...app.selected);
      app.select(null);
      engine.settle(performance.now());
    }
  } else if (KEYS[k]) {
    app.setTool(KEYS[k]);
  }
});

window.addEventListener('resize', () => view.resize());

// Main loop: fixed-rate ticks, render every frame.
const tickReadout = document.getElementById('ticks');
function frame() {
  const now = performance.now();
  const interval = 1000 / app.tps;
  if (app.playing) {
    if (now - app.lastTick > interval * 4) app.lastTick = now - interval; // tab was hidden
    while (now - app.lastTick >= interval) {
      app.lastTick += interval;
      engine.tick(now);
    }
  }
  engine.ensureBuilt(now);
  // Waves get most of a tick to cross their net while running, or a fixed
  // beat when paused so edits still animate.
  const windowMs = app.playing ? Math.min(600, interval * 0.8) : 420;
  view.render(now, windowMs);
  tickReadout.textContent = String(engine.tickCount);
  requestAnimationFrame(frame);
}

app.setTool('hand');
app.setPlaying(true);
app.loadDemo();
requestAnimationFrame(frame);

// Exposed for debugging and automated screenshots.
window.sparkloom = { app, grid, engine, view };
