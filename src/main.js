import { Grid } from './core/grid.js';
import { Engine, TYPES, DELAY_MAX, PERIOD_MIN, PERIOD_MAX, clampInt } from './core/engine.js';
import { EXAMPLES } from './core/examples.js';
import { boardToData, dataToBoard, packBoard, unpackBoard } from './core/serialize.js';
import { View } from './ui/view.js';
import { Input } from './ui/input.js';
import { storage } from './ui/storage.js';

const PLACEABLE = new Set(['trace', 'bridge', 'source', 'switch', 'lamp', 'not', 'and', 'or', 'xor', 'delay', 'clock', 'label']);
const NAMES = {
  trace: 'Trace', bridge: 'Bridge', source: 'Spring', switch: 'Toggle', lamp: 'Lamp',
  not: 'NOT', and: 'AND', or: 'OR', xor: 'XOR', delay: 'Delay', clock: 'Clock', label: 'Label',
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
  meta: {}, // board metadata (title, readouts) carried through save/share
  editedSinceLoad: false,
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
    if (tool === 'label') {
      if (!first) return;
      const text = prompt(cell && cell.type === 'label' ? 'Edit label' : 'Label text', cell && cell.type === 'label' ? cell.text : '');
      if (text === null) return;
      if (text.trim()) grid.set(x, y, { type: 'label', text: text.slice(0, 200) });
      else if (cell && cell.type === 'label') grid.remove(x, y);
      else return;
    } else if (tool === 'erase') {
      grid.remove(x, y);
      if (this.selected && this.selected[0] === x && this.selected[1] === y) this.select(null);
    } else if (PLACEABLE.has(tool)) {
      if (cell && first && cell.type === tool) {
        // Clicking a part with its own tool flips or turns it.
        if (tool === 'switch') engine.toggle(x, y, now);
        else if (TYPES[tool].directional) this.rotateAt(x, y);
        this.markDirty();
        return;
      }
      if (cell && !first) return; // drags only fill empty cells
      grid.set(x, y, this.makeCell(tool));
    }
    engine.settle(now);
    this.markDirty();
  },

  // Autosave shortly after any change.
  markDirty() {
    this.editedSinceLoad = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => storage.autosave(this.boardData()), 400);
  },

  boardData() {
    return boardToData(grid, this.meta);
  },

  loadData(data, { fit = true } = {}) {
    const { meta } = dataToBoard(data, grid);
    this.meta = meta;
    this.select(null);
    engine.build(-Infinity);
    if (fit) view.fit(grid.bounds());
    this.editedSinceLoad = false;
    readout.build(meta);
  },

  loadExample(id) {
    const ex = EXAMPLES.find((e) => e.id === id) || EXAMPLES[0];
    const { grid: g, meta } = ex.build();
    this.loadData(boardToData(g, meta));
    storage.autosave(this.boardData());
  },

  async share() {
    let url;
    try {
      const packed = await packBoard(this.boardData());
      url = `${location.origin}${location.pathname}#b=${packed}`;
      await navigator.clipboard.writeText(url);
      toast('Link copied. Anyone who opens it gets this board.');
    } catch {
      if (url) toast('Copy this link:', url);
      else toast('Could not make a link for this board.');
    }
  },

  endStroke() {},

  // Hand-tool tap.
  interact(x, y) {
    const c = grid.get(x, y);
    if (c && c.type === 'switch') {
      engine.toggle(x, y, performance.now());
      this.markDirty();
    }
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
    this.markDirty();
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
      this.markDirty();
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
document.getElementById('share').addEventListener('click', () => app.share());

// Board dialog: examples, device saves, clear.
const dialog = document.getElementById('board-dialog');
const examplesBox = document.getElementById('examples');
for (const ex of EXAMPLES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = ex.name;
  b.addEventListener('click', () => {
    if (app.editedSinceLoad && grid.cells.size && !confirm('Replace this board? Save it first to keep it.')) return;
    app.loadExample(ex.id);
    dialog.close();
  });
  examplesBox.append(b);
}
const savesList = document.getElementById('saves');
function renderSaves() {
  savesList.replaceChildren();
  const saves = storage.listSaves();
  if (!saves.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No saved boards yet.';
    savesList.append(li);
  }
  for (const s of saves) {
    const li = document.createElement('li');
    const name = Object.assign(document.createElement('span'), { className: 's-name', textContent: s.name });
    const date = Object.assign(document.createElement('span'), {
      className: 's-date',
      textContent: new Date(s.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    });
    const load = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Load' });
    load.addEventListener('click', () => {
      if (app.editedSinceLoad && grid.cells.size && !confirm('Replace this board? Save it first to keep it.')) return;
      try {
        app.loadData(s.data);
        storage.autosave(app.boardData());
        dialog.close();
      } catch {
        toast('That save could not be read.');
      }
    });
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Delete', className: 'danger' });
    del.setAttribute('aria-label', `Delete ${s.name}`);
    del.addEventListener('click', () => {
      if (!confirm(`Delete “${s.name}”?`)) return;
      storage.remove(s.name);
      renderSaves();
    });
    li.append(name, date, load, del);
    savesList.append(li);
  }
}
const saveName = document.getElementById('save-name');
function saveCurrent() {
  const name = saveName.value.trim() || app.meta.title || 'Untitled board';
  if (storage.save(name, app.boardData())) {
    saveName.value = '';
    app.editedSinceLoad = false;
    renderSaves();
    toast(`Saved “${name}”.`);
  } else {
    toast('Saving failed: this browser is blocking storage.');
  }
}
document.getElementById('save-btn').addEventListener('click', saveCurrent);
saveName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveCurrent();
  }
});
document.getElementById('board-btn').addEventListener('click', () => {
  renderSaves();
  dialog.showModal();
});
document.getElementById('clear').addEventListener('click', () => {
  if (grid.cells.size && !confirm('Clear the whole board?')) return;
  grid.clear();
  app.meta = {};
  readout.build(app.meta);
  app.select(null);
  engine.settle(performance.now());
  app.markDirty();
  dialog.close();
});

// Toast messages (optionally with a selectable link).
const toastEl = document.getElementById('toast');
let toastTimer;
function toast(msg, link) {
  toastEl.replaceChildren(document.createTextNode(msg));
  if (link) {
    const input = Object.assign(document.createElement('input'), { type: 'text', value: link, readOnly: true });
    toastEl.append(input);
    setTimeout(() => input.select(), 0);
  }
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), link ? 12000 : 2600);
}

// Readout card: shows rows of switches/lamps as binary + decimal.
const readout = {
  el: document.getElementById('readout'),
  rows: [],
  last: '',
  build(meta) {
    this.el.replaceChildren();
    this.rows = [];
    this.last = '';
    const list = (meta && meta.readouts) || [];
    this.el.hidden = !list.length;
    for (const r of list) {
      const cls = r.result ? 'result' : '';
      const label = Object.assign(document.createElement('span'), { className: `r-label ${cls}`, textContent: r.label });
      const bits = Object.assign(document.createElement('span'), { className: `r-bits ${cls}` });
      const dec = Object.assign(document.createElement('span'), { className: `r-dec ${cls}` });
      this.el.append(label, bits, dec);
      this.rows.push({ r, bits, dec });
    }
  },
  update() {
    if (!this.rows.length) return;
    const states = this.rows.map(({ r }) =>
      r.cells.map(([x, y]) => {
        const c = grid.get(x, y);
        if (!c) return '?';
        return (c.type === 'switch' ? c.on : engine.isLit(x, y)) ? '1' : '0';
      }).join(''),
    );
    const sig = states.join('|');
    if (sig === this.last) return;
    this.last = sig;
    this.rows.forEach(({ bits, dec }, i) => {
      bits.replaceChildren(
        ...[...states[i]].map((b) => Object.assign(document.createElement('span'), { className: b === '1' ? 'on' : 'off', textContent: b })),
      );
      dec.textContent = states[i].includes('?') ? '?' : `= ${parseInt(states[i], 2)}`;
    });
  },
};

const KEYS = {
  h: 'hand', t: 'trace', w: 'trace', b: 'bridge', s: 'source', g: 'switch', l: 'lamp',
  n: 'not', a: 'and', o: 'or', x: 'xor', d: 'delay', c: 'clock', k: 'label', e: 'erase',
};
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || dialog.open || e.metaKey || e.ctrlKey || e.altKey) return;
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
      app.markDirty();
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
  readout.update();
  requestAnimationFrame(frame);
}

// Start-up: a shared link wins, then the last autosave, then the gallery.
async function boot() {
  const m = location.hash.match(/^#b=([A-Za-z0-9_-]+)$/);
  if (m) {
    try {
      app.loadData(await unpackBoard(m[1]));
      app.editedSinceLoad = true; // keep it safe from an accidental example load
      storage.autosave(app.boardData());
      toast('Loaded a shared board.');
    } catch {
      toast('That share link could not be read.');
      app.loadExample('gallery');
    }
    // Drop the hash so later edits (autosaved) survive a reload.
    history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  const saved = storage.loadAutosave();
  if (saved) {
    try {
      app.loadData(saved);
      return;
    } catch {
      /* fall through to the gallery */
    }
  }
  app.loadExample('gallery');
}

window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#b=')) boot();
});

app.setTool('hand');
app.setPlaying(true);
boot();
requestAnimationFrame(frame);

// Exposed for debugging and automated screenshots.
window.sparkloom = { app, grid, engine, view };
