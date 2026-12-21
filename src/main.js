import { Grid } from './core/grid.js';
import { Engine, TYPES, DELAY_MAX, PERIOD_MIN, PERIOD_MAX, BUS_BITS, clampInt } from './core/engine.js';
import { EXAMPLES } from './core/examples.js';
import { boardToData, dataToBoard, packBoard, unpackBoard } from './core/serialize.js';
import { View } from './ui/view.js';
import { View3D, webgl2Available } from './ui/view3d.js';
import { Moments, goalCells, chime, sound } from './ui/fx.js';
import { Input } from './ui/input.js';
import { storage } from './ui/storage.js';
import { History } from './core/history.js';
import { LEVELS, levelById, CHAPTERS, starsFor } from './core/campaign.js';
import { localDate, streak, logicCount } from './core/daily.js';
import { customLevel } from './core/custom.js';
import { Maker } from './ui/maker.js';
import { adderN } from './core/examples.js';
import { Tour } from './ui/tour.js';

const PLACEABLE = new Set(['trace', 'bridge', 'source', 'switch', 'lamp', 'not', 'and', 'or', 'xor', 'delay', 'clock', 'latch', 'dff', 'bus', 'join', 'split', 'display', 'label']);
const NAMES = {
  trace: 'Trace', bridge: 'Bridge', source: 'Spring', switch: 'Toggle', lamp: 'Lamp',
  not: 'NOT', and: 'AND', or: 'OR', xor: 'XOR', delay: 'Delay', clock: 'Clock', latch: 'SR latch', dff: 'D flip-flop', bus: 'Bus', join: 'Join', split: 'Split', display: 'Display', label: 'Label',
};
// The one numeric setting a part has, if any.
const SETTING = {
  delay: { prop: 'delay', label: 'Delay', min: 1, max: DELAY_MAX, def: 2 },
  clock: { prop: 'period', label: 'Period', min: PERIOD_MIN, max: PERIOD_MAX, def: 8 },
  join: { prop: 'bit', label: 'Bit', min: 0, max: BUS_BITS - 1, def: 0, unit: '' },
  split: { prop: 'bit', label: 'Bit', min: 0, max: BUS_BITS - 1, def: 0, unit: '' },
};
const editable = (type) => !!(TYPES[type] && (TYPES[type].directional || SETTING[type]));

const grid = new Grid();
const engine = new Engine(grid);
const canvas = document.getElementById('board');
const glCanvas = document.getElementById('board3d');
// Two views of one engine: the voxel world (default where WebGL2 works) and
// the flat 2D board (accessibility / low-power fallback). Same input, same sim.
const view2d = new View(canvas, engine);
let view3d = null;
let view = view2d;
const VIEW_KEY = 'sparkloom.view.v1';
const moments = new Moments(); // goal tags and solve bursts, drawn by either view
view2d.moments = moments;

const app = {
  tool: 'hand',
  playing: true,
  tps: 4,
  lastTick: 0,
  selected: null, // [x, y] of a part picked with the Hand tool
  meta: {}, // board metadata (title, readouts, challenge) carried through save/share
  editedSinceLoad: false,
  inStroke: false,
  history: new History(),
  events: new EventTarget(),

  emit(name, detail) {
    this.events.dispatchEvent(new CustomEvent(name, { detail }));
  },
  // Settings for the next part placed.
  defaults: { dir: 0, delay: 2, period: 8, bit: 0 },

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
      this.emit('place', tool);
    }
    engine.settle(now);
    this.markDirty();
  },

  // A drag is one undo step.
  beginStroke() {
    this.inStroke = true;
  },
  endStroke() {
    this.inStroke = false;
    this.commitHistory();
  },

  // Throw away an unfinished stroke (it turned out to be a pinch).
  cancelStroke() {
    this.inStroke = false;
    if (this.history.current) this.restore(this.history.current);
  },

  commitHistory() {
    this.history.commit(this.boardData());
    this.refreshHistory();
  },

  refreshHistory() {
    document.getElementById('undo').disabled = !this.history.canUndo;
    document.getElementById('redo').disabled = !this.history.canRedo;
  },

  // Restore a snapshot, keeping the live state of toggles that still exist.
  restore(data) {
    const live = new Map();
    for (const [k, c] of grid.cells) if (c.type === 'switch') live.set(k, c.on);
    this.loadData(data, { fit: false });
    for (const [k, on] of live) {
      const c = grid.cells.get(k);
      if (c && c.type === 'switch') c.on = on;
    }
    engine.settle(performance.now());
    this.editedSinceLoad = true;
    this.history.current = this.boardData();
    storage.autosave(this.history.current);
    this.refreshHistory();
  },
  undo() {
    const d = this.history.undo();
    if (d) this.restore(d);
  },
  redo() {
    const d = this.history.redo();
    if (d) this.restore(d);
  },

  // Autosave shortly after any change.
  markDirty() {
    this.editedSinceLoad = true;
    if (!this.inStroke) this.commitHistory();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => storage.autosave(this.fullData()), 400);
  },

  boardData() {
    return boardToData(grid, this.meta);
  },

  // Everything needed to reproduce the board exactly: parts, labels, live
  // part state (counts, latches, clock phases) and the tick speed.
  fullData() {
    return boardToData(grid, this.meta, { state: engine.snapshotState(), sim: { tps: this.tps } });
  },

  setSpeed(tps) {
    this.tps = tps;
    speed.value = String(tps);
    speedOut.textContent = `${tps}/s`;
  },

  loadData(data, { fit = true } = {}) {
    const { meta, state, sim } = dataToBoard(data, grid);
    this.meta = meta;
    this.select(null);
    engine.build(-Infinity);
    if (state.length) engine.restoreState(state, -Infinity);
    if (sim.tps) this.setSpeed(sim.tps);
    this.editedSinceLoad = false;
    readout.build(meta);
    challengeCard.build(meta);
    readout.update();
    if (fit) this.fit();
  },

  // Fit the board below any overlay cards in the top-left corner.
  fit() {
    const stage = canvas.getBoundingClientRect();
    let top = 0;
    for (const el of document.querySelectorAll('.overlays > :not([hidden])')) {
      top = Math.max(top, el.getBoundingClientRect().bottom - stage.top + 8);
    }
    view.fit(grid.bounds(), 2, top);
  },

  loadExample(id) {
    const ex = EXAMPLES.find((e) => e.id === id) || EXAMPLES[0];
    const { grid: g, meta } = ex.build();
    this.loadData(boardToData(g, meta));
    storage.autosave(this.boardData());
    this.commitHistory(); // loading is undoable
    this.emit('load', id);
  },

  loadCustom(spec) {
    const level = customLevel(spec);
    this.loadData(boardToData(level.build(), { title: level.name, challenge: 'custom', custom: level.spec }));
    storage.autosave(this.fullData());
    this.commitHistory();
    this.emit('load', 'custom');
  },

  loadChallenge(id) {
    const ch = levelById(id);
    if (!ch) return;
    const meta = { title: `Level ${ch.number} · ${ch.name}`, challenge: ch.id };
    if (id === 'adder-2') meta.readouts = adderN(2).meta.readouts;
    this.loadData(boardToData(ch.build(), meta));
    storage.autosave(this.boardData());
    this.commitHistory();
    this.emit('load', id);
  },

  async share() {
    let url;
    try {
      const packed = await packBoard(this.fullData());
      url = `${location.origin}${location.pathname}#b=${packed}`;
      await navigator.clipboard.writeText(url);
      toast('Link copied. Anyone who opens it gets this board.');
    } catch {
      if (url) toast('Copy this link:', url);
      else toast('Could not make a link for this board.');
    }
  },


  // Hand-tool tap.
  interact(x, y) {
    const c = grid.get(x, y);
    if (c && c.type === 'switch') {
      engine.toggle(x, y, performance.now());
      this.markDirty();
      this.emit('toggle', [x, y]);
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
      document.querySelector('.insp-unit').textContent = s.unit ?? 'ticks';
      document.getElementById('value').textContent = String(v);
      document.getElementById('dec').disabled = v <= s.min;
      document.getElementById('inc').disabled = v >= s.max;
    }
  },

  setTool(tool) {
    this.tool = tool;
    view.tool = tool;
    view.ghost = { dir: this.defaults.dir, delay: this.defaults.delay, period: this.defaults.period, bit: this.defaults.bit };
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

const input = new Input(canvas, view, app);

function setViewMode(mode, { save = true } = {}) {
  if (mode === '3d' && !view3d) {
    try {
      view3d = new View3D(glCanvas, canvas, engine);
      view3d.moments = moments;
    } catch {
      mode = '2d'; // no WebGL2 here: stay flat
    }
  }
  const next = mode === '3d' ? view3d : view2d;
  if (next !== view) {
    for (const k of ['hover', 'tool', 'ghost', 'selected']) next[k] = view[k];
    view = next;
    input.view = view;
  }
  // A context switch on the shared canvas: the 2D view needs a fresh size.
  glCanvas.hidden = mode !== '3d';
  document.body.dataset.view = mode;
  const btn = document.getElementById('view-toggle');
  btn.setAttribute('aria-pressed', String(mode === '3d'));
  btn.querySelector('.label').textContent = mode === '3d' ? '2D' : '3D';
  btn.title = mode === '3d' ? 'Switch to the flat 2D board (V)' : 'Switch to the 3D block world (V)';
  view.resize();
  app.fit();
  if (save) {
    try {
      localStorage.setItem(VIEW_KEY, mode);
    } catch {
      /* fine */
    }
  }
}
document.getElementById('view-toggle').addEventListener('click', () => setViewMode(view === view3d ? '2d' : '3d'));
document.getElementById('cam-left').addEventListener('click', () => view.snapIso?.(-1));
document.getElementById('cam-right').addEventListener('click', () => view.snapIso?.(1));
document.getElementById('cam-top').addEventListener('click', () => view.topDown?.());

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
document.getElementById('undo').addEventListener('click', () => app.undo());
document.getElementById('redo').addEventListener('click', () => app.redo());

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
const challengesBox = document.getElementById('challenges');
// Stars: one per solved level, kept in this browser. Challenges solved
// before the campaign existed carry over.
const SOLVED_KEY = 'sparkloom.campaign.v1';
const OLD_SOLVED_KEY = 'sparkloom.challenges.v1';
function solvedSet() {
  try {
    return new Set([
      ...JSON.parse(localStorage.getItem(SOLVED_KEY) || '[]'),
      ...JSON.parse(localStorage.getItem(OLD_SOLVED_KEY) || '[]'),
    ]);
  } catch {
    return new Set();
  }
}
function markSolved(id) {
  const s = solvedSet();
  s.add(id);
  try {
    localStorage.setItem(SOLVED_KEY, JSON.stringify([...s]));
  } catch {
    /* storage blocked: the badge just won't persist */
  }
}
// The home screen is the campaign map: chapters, level tiles with stars, and
// a Continue button for the next unsolved level.
// Load a level and introduce it: a title banner, "goal" tags over the lamps
// it wants lit, and in 3D a camera flight from those lamps out to the board.
function playLevel(id) {
  app.loadChallenge(id);
  app.fit();
  const ch = levelById(id);
  if (!ch) return;
  const goals = goalCells(grid);
  const now = performance.now();
  const flies = !!view.flyover && !view.reducedMotion;
  if (flies) view.flyover(goals, now);
  moments.showGoals(goals, now, flies ? 300 : 0);
  banner(ch.daily ? 'Puzzle of the day' : `Level ${ch.number} of ${LEVELS.length}`, ch.name, ch.brief);
}
const bannerEl = document.getElementById('level-banner');
function banner(kicker, title, text) {
  bannerEl.querySelector('.lb-kicker').textContent = kicker;
  bannerEl.querySelector('.lb-title').textContent = title;
  bannerEl.querySelector('.lb-text').textContent = text;
  bannerEl.hidden = false;
  bannerEl.classList.remove('show', 'solved');
  void bannerEl.offsetWidth; // restart the animation
  bannerEl.classList.add('show');
  clearTimeout(banner.timer);
  banner.timer = setTimeout(() => (bannerEl.hidden = true), 3400);
}
// The solve moment: lamps burst, a banner with the stars, and a chime if sound is on.
function celebrate(stars, text) {
  moments.burst(goalCells(grid), performance.now());
  banner('Solved', stars ? `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}` : '★', text);
  bannerEl.classList.add('solved');
  chime(stars || 1);
}

const home = {
  el: document.getElementById('home'),
  get open() {
    return !this.el.hidden;
  },
  show() {
    this.render();
    this.el.hidden = false;
    document.body.classList.add('at-home');
  },
  hide() {
    this.el.hidden = true;
    document.body.classList.remove('at-home');
    view.resize();
  },
  // Open a level, keeping work in progress if the board already holds it.
  play(id) {
    const fresh = app.meta.challenge !== id;
    if (fresh && app.editedSinceLoad && grid.cells.size && !app.meta.challenge && !confirm('Leave this sandbox board? Save it first to keep it.')) return;
    this.hide();
    if (fresh) playLevel(id);
    else app.fit();
  },
  render() {
    const today = localDate();
    const solvedDaily = dailySolved();
    const n = streak(solvedDaily, today);
    document.getElementById('daily-sub').textContent =
      (solvedDaily[today] !== undefined ? `★ solved with ${solvedDaily[today]} parts` : 'A new one every day') + (n ? ` · ${n}-day streak` : '');
    const solved = solvedSet();
    const best = bestScores();
    const stars = (l) => (solved.has(l.id) ? Math.max(1, starsFor(l, best[l.id])) : 0);
    const total = LEVELS.reduce((t, l) => t + stars(l), 0);
    document.getElementById('stars').textContent = `${total} / ${LEVELS.length * 3} ★`;
    const next = LEVELS.find((l) => !solved.has(l.id));
    const cont = document.getElementById('continue');
    const first = !tour.seen() && !solved.size;
    cont.querySelector('.c-kicker').textContent = first ? 'New here? A one-minute intro, then level 1' : next ? (solved.size ? 'Continue' : 'Start') : 'Every level solved';
    cont.querySelector('.c-title').textContent = first ? 'Start playing' : next ? `Level ${next.number} · ${next.name}` : 'Try the puzzle of the day';
    cont.onclick = () => {
      if (first) {
        this.hide();
        tour.start({ fromHome: true });
      } else if (next) this.play(next.id);
      else document.getElementById('daily-btn').click();
    };
    const map = document.getElementById('map');
    map.replaceChildren();
    for (const chapter of CHAPTERS) {
      const levels = LEVELS.filter((l) => l.chapter === chapter.n);
      const got = levels.reduce((t, l) => t + stars(l), 0);
      const sec = document.createElement('section');
      const h = document.createElement('h2');
      h.append(
        Object.assign(document.createElement('span'), { textContent: `Chapter ${chapter.n} · ${chapter.name}` }),
        Object.assign(document.createElement('span'), { textContent: `${got} / ${levels.length * 3} ★` }),
      );
      const box = Object.assign(document.createElement('div'), { className: 'map-levels' });
      for (const l of levels) {
        const k = stars(l);
        const bs = best[l.id];
        const t = Object.assign(document.createElement('button'), { type: 'button', className: 'tile' });
        if (k) t.classList.add('solved');
        if (l === next) t.classList.add('next');
        const st = Object.assign(document.createElement('span'), { className: 't-stars' });
        st.append(Object.assign(document.createElement('b'), { textContent: '★'.repeat(k) }), '☆'.repeat(3 - k));
        const par = `par ${l.par.gates}`;
        const foot = Object.assign(document.createElement('span'), { className: 't-foot' });
        foot.append(st, Object.assign(document.createElement('span'), { textContent: bs ? `${bs.parts} / ${par}` : par }));
        t.append(
          Object.assign(document.createElement('span'), { className: 't-num', textContent: `Level ${l.number}` }),
          Object.assign(document.createElement('span'), { className: 't-name', textContent: l.name }),
          foot,
        );
        const ticks = (n) => `${n} tick${n === 1 ? '' : 's'}`;
        t.title = `${l.brief}\nPar: ${l.par.gates} gate${l.par.gates === 1 ? '' : 's'}${l.par.ticks ? `, settles in ${ticks(l.par.ticks)}` : ''}` +
          (bs ? `\nBest: ${bs.parts} gate${bs.parts === 1 ? '' : 's'}${bs.ticks ? `, ${ticks(bs.ticks)}` : ''}` : '') +
          '\n★ solve · ★★ at par gates · ★★★ par gates and ticks';
        t.setAttribute('aria-label', `Level ${l.number}: ${l.name}, ${k} of 3 stars${l === next ? ', up next' : ''}`);
        t.addEventListener('click', () => this.play(l.id));
        box.append(t);
      }
      sec.append(h, box);
      map.append(sec);
    }
  },
};
document.getElementById('home-btn').addEventListener('click', () => home.show());
document.getElementById('go-sandbox').addEventListener('click', () => {
  if (app.meta.challenge) app.loadExample('gallery'); // leave the level; the sandbox starts on the example board
  home.hide();
});
const soundBtn = document.getElementById('sound-toggle');
const showSound = () => {
  soundBtn.querySelector('b').textContent = `Sound: ${sound.on ? 'on' : 'off'}`;
  soundBtn.setAttribute('aria-pressed', String(sound.on));
};
showSound();
soundBtn.addEventListener('click', () => {
  sound.on = !sound.on;
  showSound();
  chime(1); // a preview, so you know what you turned on
});
document.getElementById('go-maker').addEventListener('click', () => {
  home.hide();
  maker.open();
});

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
  if (storage.save(name, app.fullData())) {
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
function clearBoard() {
  grid.clear();
  app.meta = {};
  readout.build(app.meta);
  challengeCard.build(app.meta);
  app.select(null);
  engine.settle(performance.now());
  app.markDirty();
}
document.getElementById('clear').addEventListener('click', () => {
  if (grid.cells.size && !confirm('Clear the whole board?')) return;
  clearBoard();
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

// Challenge card: brief, hint and an engine-graded Check button.
// The level a board belongs to: a player-made level carried in its
// metadata, or a campaign / daily level by id.
function resolveLevel(meta) {
  if (!meta) return null;
  if (meta.custom) {
    try {
      return customLevel(meta.custom);
    } catch {
      return null;
    }
  }
  return meta.challenge ? levelById(meta.challenge) || null : null;
}

const challengeCard = {
  el: document.getElementById('challenge'),
  id: null,
  build(meta) {
    const ch = resolveLevel(meta);
    this.level = ch;
    this.id = ch ? ch.id : null;
    this.el.hidden = !ch;
    this.el.classList.remove('solved');
    if (!ch) return;
    this.el.querySelector('.ch-name').textContent =
      ch.daily ? ch.name : ch.custom ? `Player level · ${ch.name}` : `Level ${ch.number} of ${LEVELS.length} · ${ch.name}`;
    this.renderTable(ch);
    this.el.querySelector('.ch-learned').hidden = true;
    this.el.querySelector('#ch-next').hidden = true;
    // Small screens start with the card folded so the board stays visible.
    this.el.classList.toggle('collapsed', innerHeight < 600 || innerWidth < 420);
    this.el.querySelector('.ch-brief').textContent = ch.brief;
    this.el.querySelector('.ch-hint p').textContent = ch.hint;
    this.el.querySelector('.ch-hint').open = false;
    this.el.querySelector('.ch-summary').textContent = solvedSet().has(ch.id) ? 'Solved before. Check again any time.' : '';
    this.el.querySelector('.ch-details').replaceChildren();
  },
  check() {
    const ch = this.level;
    if (!ch) return;
    const r = ch.check(grid, app.meta);
    this.el.classList.toggle('solved', r.pass);
    this.el.querySelector('.ch-summary').textContent = r.summary;
    // Failures first, then a few passes for reassurance.
    const rows = [...r.details.filter((d) => !d.ok), ...r.details.filter((d) => d.ok)].slice(0, 8);
    this.el.querySelector('.ch-details').replaceChildren(
      ...rows.map((d) => Object.assign(document.createElement('li'), { className: d.ok ? '' : 'bad', textContent: d.text })),
    );
    this.el.classList.remove('collapsed'); // show what failed, or what you learned
    const parts = logicCount(grid);
    const score = `${parts} gate${parts === 1 ? '' : 's'}${r.ticks ? ` · settles in ${r.ticks} tick${r.ticks === 1 ? '' : 's'}` : ''}`;
    if (r.pass && ch.daily) {
      const solved = dailySolved();
      solved[ch.date] = Math.min(solved[ch.date] ?? Infinity, r.parts);
      saveDaily(solved);
      app.emit('solved', ch.id);
      celebrate(0, `Today's puzzle in ${r.parts} part${r.parts === 1 ? '' : 's'}.`);
      this.el.querySelector('.ch-summary').textContent =
        `★ ${r.summary}${r.ticks ? ` Settles in ${r.ticks} tick${r.ticks === 1 ? '' : 's'}.` : ''} Best today: ${solved[ch.date]}. Streak: ${streak(solved)} day${streak(solved) === 1 ? '' : 's'}.`;
      return;
    }
    if (r.pass && ch.custom) {
      app.emit('solved', ch.id);
      celebrate(0, ch.name);
      this.el.querySelector('.ch-summary').textContent = `★ Solved: ${score}.`;
      return;
    }
    if (r.pass) {
      markSolved(ch.id);
      app.emit('solved', ch.id);
      const best = bestScores();
      const prev = best[ch.id] || {};
      best[ch.id] = {
        parts: Math.min(prev.parts ?? Infinity, parts),
        ...(r.ticks || prev.ticks ? { ticks: Math.min(prev.ticks ?? Infinity, r.ticks ?? Infinity) } : {}),
      };
      saveBest(best);
      const b = best[ch.id];
      const now = starsFor(ch, { parts, ticks: r.ticks });
      celebrate(now, now < 3 ? `${score}. Par is ${ch.par.gates} gate${ch.par.gates === 1 ? '' : 's'}${ch.par.ticks ? `, ${ch.par.ticks} tick${ch.par.ticks === 1 ? '' : 's'}` : ''}.` : `${score}. Par or better!`);
      this.el.querySelector('.ch-summary').textContent =
        `★ Solved: ${score}. Best: ${b.parts} gate${b.parts === 1 ? '' : 's'}${b.ticks ? `, ${b.ticks} tick${b.ticks === 1 ? '' : 's'}` : ''}.`;
      const learned = this.el.querySelector('.ch-learned');
      learned.hidden = !ch.learned;
      learned.textContent = ch.learned ? `What you learned: ${ch.learned}` : '';
      const next = LEVELS[ch.number];
      const btn = this.el.querySelector('#ch-next');
      btn.hidden = false;
      btn.textContent = next ? `Next: ${next.name} →` : 'Back to the map →';
    }
  },
};
challengeCard.renderTable = function (ch) {
  const box = this.el.querySelector('.ch-table');
  box.replaceChildren();
  box.hidden = !ch.table;
  if (!ch.table) return;
  const n = ch.inputs.length;
  const tr = (cells, tag = 'td') => {
    const row = document.createElement('tr');
    for (const c of cells) row.append(Object.assign(document.createElement(tag), { textContent: c }));
    return row;
  };
  const outs = ch.outputNames || ['Q'];
  box.append(tr([...ch.inputs, ...outs], 'th'));
  ch.table.forEach((q, r) => {
    const vals = Array.isArray(q) ? q : [q];
    const row = tr([...ch.inputs.map((_, i) => (r >> (n - 1 - i)) & 1), ...vals.map((v) => v.toString(16).toUpperCase())]);
    if (vals.some(Boolean)) row.classList.add('on');
    box.append(row);
  });
};

// Best score per campaign level: fewest gates and fewest ticks to settle.
const BEST_KEY = 'sparkloom.best.v1';
function bestScores() {
  try {
    const v = JSON.parse(localStorage.getItem(BEST_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function saveBest(v) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(v));
  } catch {
    /* storage blocked */
  }
}

// Puzzle of the day: best part count per date, kept in this browser.
const DAILY_KEY = 'sparkloom.daily.v1';
function dailySolved() {
  try {
    const v = JSON.parse(localStorage.getItem(DAILY_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function saveDaily(v) {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(v));
  } catch {
    /* storage blocked: the streak just won't persist */
  }
}
document.getElementById('daily-btn').addEventListener('click', () => {
  if (app.editedSinceLoad && grid.cells.size && !confirm('Replace this board? Save it first to keep it.')) return;
  home.hide();
  playLevel(`daily-${localDate()}`);
});

document.getElementById('ch-check').addEventListener('click', () => challengeCard.check());
document.querySelector('#challenge .ch-name').addEventListener('click', () => {
  challengeCard.el.classList.toggle('collapsed');
});
document.getElementById('ch-next').addEventListener('click', () => {
  const cur = levelById(challengeCard.id);
  const next = cur && LEVELS[cur.number];
  if (next) playLevel(next.id);
  else home.show(); // the last level: back to the map
});

// Level maker.
const maker = new Maker({ dialog: document.getElementById('maker'), grid, app, toast });
document.getElementById('make-level').addEventListener('click', () => {
  dialog.close();
  maker.open();
});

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
  n: 'not', a: 'and', o: 'or', x: 'xor', d: 'delay', c: 'clock', j: 'latch', p: 'dff', u: 'bus', i: 'join', y: 'split', 7: 'display', k: 'label', e: 'erase',
};
window.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.altKey && !(e.target instanceof HTMLInputElement) && !document.querySelector('dialog[open]')) {
    const k = e.key.toLowerCase();
    if (k === 'z' || k === 'y') {
      e.preventDefault();
      if (k === 'y' || e.shiftKey) app.redo();
      else app.undo();
      return;
    }
  }
  if (e.target instanceof HTMLInputElement || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (home.open) {
    if (k === 'escape' || k === 'm') home.hide();
    return;
  }
  if (k === 'm') return home.show();
  if (k === 'v') return setViewMode(view === view3d ? '2d' : '3d');
  if (k === 'q' && view.snapIso) return view.snapIso(e.shiftKey ? 1 : -1);
  if (k === ' ') {
    e.preventDefault();
    app.setPlaying(!app.playing);
  } else if (k === '.') {
    app.step();
  } else if (k === 'f') {
    app.fit();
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
{
  let saved = null;
  try {
    saved = localStorage.getItem(VIEW_KEY);
  } catch {
    /* default */
  }
  setViewMode(saved || (webgl2Available() ? '3d' : '2d'), { save: false });
}
// Keep running state (counts, latches) when the tab goes away.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') storage.autosave(app.fullData());
});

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
  const lv = location.hash.match(/^#l=([A-Za-z0-9_-]+)$/);
  if (lv) {
    try {
      app.loadCustom(await unpackBoard(lv[1]));
      app.history.reset(app.boardData());
      app.bootedFromShare = true;
      toast('Loaded a player-made level. Press Check when you think you have it.');
    } catch {
      toast('That level link could not be read.');
      app.loadExample('gallery');
    }
    history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  const m = location.hash.match(/^#b=([A-Za-z0-9_-]+)$/);
  if (m) {
    try {
      app.loadData(await unpackBoard(m[1]));
      app.history.reset(app.boardData());
      app.editedSinceLoad = true; // keep it safe from an accidental example load
      storage.autosave(app.boardData());
      toast('Loaded a shared board.');
      app.bootedFromShare = true;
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
  if (location.hash.startsWith('#b=') || location.hash.startsWith('#l=')) boot();
});

const tour = new Tour(app, document.getElementById('tour'), {
  grid,
  engine,
  blank: () => {
    if (grid.cells.size) clearBoard(); // undoable: Ctrl/⌘+Z brings the old board back
    app.setTool('switch');
    app.fit();
    view.zoomAt(...view.cellCenter(0, 0), 1.6); // big cells for a first try
  },
  level1: () => playLevel('wire'),
});
document.getElementById('help').addEventListener('click', () => tour.start());

app.setTool('hand');
app.setPlaying(true);
boot().then(() => {
  app.history.reset(app.boardData());
  app.refreshHistory();
  if (!app.bootedFromShare) home.show(); // the campaign map is the front door
});
requestAnimationFrame(frame);

// Exposed for debugging and automated screenshots.
window.sparkloom = {
  app, grid, engine, tour, setViewMode,
  get view() {
    return view;
  },
};

// Offline support: cache the app so it opens with no network (see sw.js).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
