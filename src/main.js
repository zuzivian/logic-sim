import { Grid } from './core/grid.js';
import { Engine } from './core/engine.js';
import { parseLayout } from './core/layout.js';
import { View } from './ui/view.js';
import { Input, PLACEABLE } from './ui/input.js';

const DEMO = `
..........................
.o==========L.............
..........................
.O====....S==========.....
.....=..............=.....
.....=======L.......====L.
..........................
.o===.....................
....=======L..............
.o===.....................
..........................
`;

const grid = new Grid();
const engine = new Engine(grid);
const canvas = document.getElementById('board');
const view = new View(canvas, engine);

const app = {
  tool: 'hand',
  playing: true,
  tps: 4,
  lastTick: 0,

  applyTool(tool, x, y, first) {
    const cell = grid.get(x, y);
    if (tool === 'erase') {
      grid.remove(x, y);
    } else if (PLACEABLE.has(tool)) {
      if (cell && cell.type === 'switch' && tool === 'switch' && first) {
        engine.toggle(x, y, performance.now());
        return;
      }
      if (cell && (!first || cell.type === tool)) return; // drags only fill empty cells
      grid.set(x, y, tool === 'switch' ? { type: 'switch', on: false } : { type: tool });
    }
    engine.settle(performance.now());
  },

  endStroke() {},

  interact(x, y) {
    engine.toggle(x, y, performance.now());
  },

  setTool(tool) {
    this.tool = tool;
    view.tool = tool;
    for (const b of document.querySelectorAll('[data-tool]')) {
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    }
    canvas.dataset.tool = tool;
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
    parseLayout(DEMO, grid);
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
  engine.settle(performance.now());
});

const KEYS = { 1: 'hand', 2: 'trace', 3: 'source', 4: 'switch', 5: 'lamp', 6: 'erase', h: 'hand', t: 'trace', w: 'trace', s: 'source', g: 'switch', l: 'lamp', e: 'erase', x: 'erase' };
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === ' ') {
    e.preventDefault();
    app.setPlaying(!app.playing);
  } else if (k === '.' || k === 'n') {
    app.step();
  } else if (k === 'f') {
    view.fit(grid.bounds());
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
