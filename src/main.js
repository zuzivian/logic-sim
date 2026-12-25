import { Grid } from './core/grid.js';
import { Engine, TYPES, DIRS, DELAY_MAX, PERIOD_MIN, PERIOD_MAX, BUS_BITS, clampInt } from './core/engine.js';
import { EXAMPLES, gallery } from './core/examples.js';
import { boardToData, dataToBoard, packBoard, unpackBoard, encodeCell, decodeCell } from './core/serialize.js';
import { View, isCaption } from './ui/view.js';
import { View3D, webgl2Available } from './ui/view3d.js';
import { Moments, goalCells, chime, sound } from './ui/fx.js';
import { Input } from './ui/input.js';
import { WireStroke, EraseStroke, settlePlaced, eraseCell } from './core/wiring.js';
import { storage } from './ui/storage.js';
import { History } from './core/history.js';
import { LEVELS, levelById } from './core/campaign.js';
import {
  CONTRACTS, CUSTOMERS, SHOP, NODES, IP_SLOTS, nextBuy, priceOf, netPaid, nodeLevel, hasIP, makeIP, contractById, newCareer, sanitize, ownedParts, isOpen, missing, canBuy, buy, deliver, dieSize, dieRect, benchLevel, exportCode, importCode,
} from './core/career.js';
import { drawAvatar, AVATAR_OPTIONS } from './ui/avatar.js';
import { assemble, disassemble } from './core/isa.js';
import { partName } from './core/names.js';
import { GUIDES, guideStep, guideTools } from './core/guide.js';
import { createCoach } from './ui/coach.js';
import { reveals, offered, shippedContracts, visibleShop, visibleTools, fresh, migrate } from './core/reveal.js';
import { animateDemos } from './ui/demo.js';
import { localDate, streak, logicCount } from './core/daily.js';
import { customLevel } from './core/custom.js';
import { Maker } from './ui/maker.js';
import { adderN } from './core/examples.js';
import { Tour } from './ui/tour.js';

const PLACEABLE = new Set(['trace', 'bridge', 'busbridge', 'xover', 'source', 'switch', 'lamp', 'not', 'and', 'or', 'xor', 'nand', 'reg', 'ram', 'rom', 'alu', 'mux', 'const', 'nib', 'pin', 'screen', 'chip', 'delay', 'clock', 'latch', 'dff', 'bus', 'join', 'split', 'display', 'label']);
// The one numeric setting a part has, if any.
const SETTING = {
  delay: { prop: 'delay', label: 'Delay', min: 1, max: DELAY_MAX, def: 2 },
  clock: { prop: 'period', label: 'Period', min: PERIOD_MIN, max: PERIOD_MAX, def: 8 },
  join: { prop: 'bit', label: 'Bit', min: 0, max: BUS_BITS - 1, def: 0, unit: '' },
  split: { prop: 'bit', label: 'Bit', min: 0, max: BUS_BITS - 1, def: 0, unit: '' },
  const: { prop: 'value', label: 'Value', min: 0, max: 255, def: 1, unit: '' },
  pin: { prop: 'sideIndex', label: 'Side', min: 0, max: 7, def: 0, unit: '' },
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
  wire: null, // the wire being dragged, if any
  shownWire: null, // the same, ending on the part under the pointer
  wireOver: null, // the part it is held over, until it's clear where it goes next
  eraser: null, // the erase drag, if any
  history: new History(),
  events: new EventTarget(),

  emit(name, detail) {
    this.events.dispatchEvent(new CustomEvent(name, { detail }));
  },
  // Settings for the next part placed.
  defaults: { dir: 0, delay: 2, period: 8, bit: 0 , sideIndex: 0 },

  makeCell(tool) {
    const c = { type: tool };
    if (tool === 'switch') c.on = false;
    if (TYPES[tool].directional) c.dir = this.defaults.dir;
    if (SETTING[tool]) c[SETTING[tool].prop] = this.defaults[SETTING[tool].prop];
    if (tool === 'pin') pinFromIndex(c);
    return c;
  },

  applyTool(tool, x, y, first) {
    const cell = grid.get(x, y);
    const now = performance.now();
    // The order's own toggles, lamps and labels stay put (the checker looks for them).
    if (cell && app.fixed && app.fixed.has(`${x},${y}`) && activeContract() && !(tool === cell.type && cell.type === 'switch')) {
      if (first && tool !== 'hand') toast('That part came with the order. Build around it.');
      return;
    }
    if (tool === 'label') {
      if (!first) return;
      const text = prompt(cell && cell.type === 'label' ? 'Edit label' : 'Label text', cell && cell.type === 'label' ? cell.text : '');
      if (text === null) return;
      if (text.trim()) grid.set(x, y, { type: 'label', text: text.slice(0, 200) });
      else if (cell && cell.type === 'label') grid.remove(x, y);
      else return;
    } else if (tool === 'chip') {
      if (!first || !app.chipIP) return;
      const k = activeContract();
      if (k && app.die && (x < app.die.x0 || x > app.die.x1 || y < app.die.y0 || y > app.die.y1)) return toast('That is off the die.');
      if (k && app.chipIP.cells.some(([, , c]) => !allowedParts().has(c.type) && c.type !== 'pin')) return toast('This chip uses a part you have not unlocked.');
      if (cell && cell.type === 'chip') {
        this.rotateAt(x, y);
        this.markDirty();
        return;
      }
      if (cell) return;
      grid.set(x, y, { type: 'chip', dir: this.defaults.dir, ip: app.chipIP });
      settlePlaced(engine, [[x, y]]);
      this.emit('place', 'chip');
    } else if (tool === 'ip') {
      if (!first || !app.ipCells) return;
      const k = activeContract();
      const ok = allowedParts();
      for (const [dx, dy, c] of app.ipCells) {
        const tx = x + dx, ty = y + dy;
        if (grid.get(tx, ty)) return toast('An IP block needs empty cells for its whole footprint.');
        if (k && !ok.has(c.type)) return toast('This IP block uses a part you have not unlocked.');
        if (k && app.die && (tx < app.die.x0 || tx > app.die.x1 || ty < app.die.y0 || ty > app.die.y1)) return toast('That IP block would hang off the die.');
      }
      for (const [dx, dy, c] of app.ipCells) grid.set(x + dx, y + dy, { ...c });
      settlePlaced(engine, app.ipCells.map(([dx, dy]) => [x + dx, y + dy]));
      this.emit('place', 'ip');
    } else if (tool === 'erase') {
      eraseCell(grid, x, y);
      if (this.selected && this.selected[0] === x && this.selected[1] === y) this.select(null);
    } else if (PLACEABLE.has(tool)) {
      const k = activeContract();
      if (k && !allowedParts().has(tool)) {
        if (first) toast(banned().includes(tool) ? 'Not allowed in this order.' : 'That part is locked. Buy it in the tech shop.');
        return;
      }
      if (k && app.die && (x < app.die.x0 || x > app.die.x1 || y < app.die.y0 || y > app.die.y1)) {
        if (first) toast('That is off the die. A bigger die is in the tech shop.');
        return;
      }
      if (cell && first && cell.type === tool) {
        // Clicking a part with its own tool flips or turns it.
        if (tool === 'switch') engine.toggle(x, y, now);
        else if (tool === 'rom') return romDialog.open(cell);
        else if (TYPES[tool].directional) this.rotateAt(x, y);
        this.markDirty();
        return;
      }
      if (cell && !first) return; // drags only fill empty cells
      const made = this.makeCell(tool);
      const s = this.guide?.find((g) => g.tool === tool && g.dir !== undefined && g.cells.some((p) => p[0] === x && p[1] === y));
      if (s) made.dir = s.dir; // the guide knows which way it goes
      grid.set(x, y, made);
      settlePlaced(engine, [[x, y]]); // wires that end here join it
      this.select(first && editable(tool) ? [x, y] : null); // Rotate now turns this one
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
    this.layWire();
    this.rubOut();
    this.inStroke = false;
    this.commitHistory();
  },

  // Throw away an unfinished stroke (it turned out to be a pinch).
  cancelStroke() {
    this.inStroke = false;
    if (this.eraser) {
      this.eraser = null; // nothing has gone yet
      return;
    }
    if (this.wire) {
      this.wire = this.shownWire = null; // nothing was laid yet
      return;
    }
    if (this.history.current) this.restore(this.history.current);
  },

  // An erase drag: what it would take is shown, and goes on release.
  startErase(x, y) {
    const fixed = (cx, cy) => !!(activeContract() && this.fixed?.has(`${cx},${cy}`));
    if (grid.get(x, y) && fixed(x, y)) toast('That part came with the order. Build around it.');
    this.eraser = new EraseStroke(grid, fixed);
    this.eraser.start(x, y);
  },
  rubOut() {
    const e = this.eraser;
    this.eraser = null;
    if (!e || !e.apply()) return;
    if (this.selected && !grid.get(...this.selected)) this.select(null);
    engine.settle(performance.now());
    this.markDirty();
  },

  // Is this one of the cells the guide is asking for, with its tool in hand?
  guided([x, y]) {
    const s = moments.guide;
    return !!s && s.tool === this.tool && s.todo.some((p) => p[0] === x && p[1] === y);
  },

  offDie(x, y) {
    const d = activeContract() ? this.die : null;
    return !!d && (x < d.x0 || x > d.x1 || y < d.y0 || y > d.y1);
  },
  // Aiming a hair over the edge of the die means the cell at its edge: a gate
  // there stands tall enough to hide it.
  snap([x, y]) {
    const d = this.die;
    if (!this.offDie(x, y) || this.tool === 'hand' || this.tool === 'erase') return [x, y];
    const c = [Math.min(d.x1, Math.max(d.x0, x)), Math.min(d.y1, Math.max(d.y0, y))];
    return Math.abs(c[0] - x) <= 1 && Math.abs(c[1] - y) <= 1 ? c : [x, y];
  },

  // A wire being dragged: previewed by the view, laid on release.
  startWire(x, y) {
    const inside = (cx, cy) => !this.offDie(cx, cy);
    if (!inside(x, y)) toast('That is off the die. A bigger die is in the tech shop.');
    this.wire = new WireStroke(engine, this.tool, inside);
    this.wire.start(x, y);
    this.shownWire = this.wire;
    this.wireOver = null;
  },
  // Follow the pointer over the ground. Over a part's block, show the wire
  // ending on that part; the stroke itself waits, so passing in front of a
  // block doesn't bend it.
  aimWire(x, y, part) {
    const under = grid.get(x, y);
    const over = part || (under && !TYPES[under.type].wire ? [x, y] : null);
    const was = this.wireOver;
    if (over) this.wireOver = over;
    else if (!was || this.wire.leave(was, [x, y]) || Math.max(Math.abs(x - was[0]), Math.abs(y - was[1])) > 1) {
      this.wire.move(x, y);
      this.wireOver = null;
    } // else still beside the part: wait and see which way it's going
    this.shownWire = this.wire.clone();
    this.shownWire.move(...(over || [x, y]));
    this.shownWire.aim();
  },
  layWire() {
    const w = this.shownWire;
    this.wire = this.shownWire = null;
    if (!w || !w.lay()) return;
    engine.settle(performance.now());
    this.emit('place', w.type);
    this.markDirty();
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
    const card = challengeCard.folds();
    this.loadData(data, { fit: false });
    if (card.id === challengeCard.id) challengeCard.fold(card); // undo leaves the card as it was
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
    liveCheck();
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
    refreshLocks();
  },

  // Fit the board below any overlay cards in the top-left corner.
  // What "fit" frames: the board; in a contract, the small die's area round
  // the order (all of it on a small die). A bigger die is there to pan into,
  // so buying one doesn't shrink everything.
  fitBounds() {
    const b = grid.bounds();
    const d = view.die;
    if (!d) return b;
    const s = this.dieView;
    const u = { minX: s.x0, maxX: s.x1, minY: s.y0, maxY: s.y1 };
    for (const [k, c] of grid.cells) {
      if (c.type === 'label' && isCaption(c)) continue; // not drawn here
      const [x, y] = k.split(',').map(Number);
      u.minX = Math.min(u.minX, Math.max(d.x0, x - 1), x);
      u.maxX = Math.max(u.maxX, Math.min(d.x1, x + 1), x);
      u.minY = Math.min(u.minY, Math.max(d.y0, y - 1), y);
      u.maxY = Math.max(u.maxY, Math.min(d.y1, y + 1), y);
    }
    return u;
  },
  fit() {
    const stage = canvas.getBoundingClientRect();
    let top = 0, left = 0;
    for (const el of document.querySelectorAll('.overlays > :not([hidden])')) {
      const r = el.getBoundingClientRect();
      top = Math.max(top, r.bottom - stage.top + 8);
      left = Math.max(left, r.right - stage.left + 8);
    }
    // and keep clear of the hint line and camera buttons along the bottom
    let bottom = 0;
    for (const el of document.querySelectorAll('.workspace .hint, .workspace .cam')) {
      if (!el.offsetParent) continue;
      bottom = Math.max(bottom, stage.bottom - el.getBoundingClientRect().top + 6);
    }
    bottom = Math.min(bottom, stage.height * 0.25);
    // Leave room for the cards: below them, or beside them when that's roomier
    // (a short, wide window). Compared on the board's own aspect.
    const b = this.fitBounds();
    const bw = b ? b.maxX - b.minX + 3 : 1, bh = b ? b.maxY - b.minY + 3 : 1;
    const below = Math.min(stage.width / bw, (stage.height - top - bottom) / bh);
    const beside = Math.min((stage.width - left) / bw, (stage.height - bottom) / bh);
    const pad = view.die ? 0.5 : 2; // the die outline is margin enough
    if (left > 0 && left < stage.width * 0.45 && beside > below) view.fit(b, pad, 0, bottom, left);
    else view.fit(b, pad, top, bottom);
  },

  loadExample(id) {
    const ex = EXAMPLES.find((e) => e.id === id) || EXAMPLES[0];
    // the parts gallery shows only parts you own
    const { grid: g, meta } = ex.id === 'gallery' ? gallery(ownedParts(career)) : ex.build();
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
    settlePlaced(engine, [[x, y]]);
    engine.settle(performance.now());
    this.markDirty();
    return true;
  },

  // R: turn the part under the pointer, or the one about to go down there; with
  // no pointer on the board (the Rotate button), the part just placed or
  // picked. Only turning a part still to come changes the ones after it.
  rotate() {
    const placing = PLACEABLE.has(this.tool);
    if (this.selected && !(placing && view.hover)) {
      if (this.rotateAt(...this.selected)) return;
    }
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
      if (t.cell.type === 'pin' && t.cell.sideIndex === undefined) t.cell.sideIndex = PIN_SIDES.indexOf(t.cell.side) + (t.cell.bus ? 4 : 0);
      t.cell[s.prop] = clampInt((t.cell[s.prop] ?? s.def) + delta, s.min, s.max);
      if (t.cell.type === 'pin') {
        pinFromIndex(t.cell);
        grid.version++; // its ports changed
      }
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
    box.querySelector('.insp-name').textContent = t.cell ? partName(t.type) : `New ${partName(t.type)}`;
    document.getElementById('rotate').hidden = document.getElementById('insp-aim').hidden = !TYPES[t.type].directional;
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

  setTool(tool, picked = false) {
    if (tool === 'ip' && !picked) {
      if (!hasIP(career)) return toast('IP blocks need the IP library from the tech shop.');
      return ipDialog.open();
    }
    if (activeContract() && PLACEABLE.has(tool) && !allowedParts().has(tool)) {
      toast(banned().includes(tool) ? 'Not allowed in this order.' : 'That part is locked. Buy it in the tech shop.');
      return;
    }
    this.tool = tool;
    view.tool = tool;
    view.ghost = { dir: this.defaults.dir, delay: this.defaults.delay, period: this.defaults.period, bit: this.defaults.bit };
    for (const b of document.querySelectorAll('button[data-tool]')) {
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
      if (b.dataset.tool === tool && TYPES[tool]?.directional) b.append(toolAim);
    }
    if (!TYPES[tool]?.directional) toolAim.remove();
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
for (const b of document.querySelectorAll('button[data-tool]')) {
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
  b.dataset.example = ex.id;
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
// Career: your company, money and shop unlocks, saved in this browser.
const CAREER_KEY = 'sparkloom.career.v1';
const career = (() => {
  try {
    return sanitize(JSON.parse(localStorage.getItem(CAREER_KEY) || 'null'));
  } catch {
    return newCareer();
  }
})();
if (migrate(career)) {
  try {
    localStorage.setItem(CAREER_KEY, JSON.stringify(career));
  } catch {
    /* fine */
  }
}
function saveCareer() {
  try {
    localStorage.setItem(CAREER_KEY, JSON.stringify(career));
  } catch {
    /* storage blocked: progress lasts this visit */
  }
  // The coin counters follow the balance whatever changed it (the ship moment
  // updates them itself, after the coins land).
  clearTimeout(saveCareer.sync);
  saveCareer.sync = setTimeout(() => {
    if (shownMoney !== career.money) setMoney();
  }, 900);
}
const money = (n) => `$${n.toLocaleString('en-US')}`;
const shopName = (id) => (SHOP.find((s) => s.id === id) || {}).name || id;
// The contract on the board right now, if any (sandbox boards have none).
const activeContract = () => (app.meta && app.meta.challenge ? contractById(app.meta.challenge) : null);
// Parts you may place: what you own, plus whatever the customer's starter came with.
function allowedParts() {
  const s = new Set([...ownedParts(career), ...(app.starterTypes || [])]);
  for (const t of banned()) s.delete(t);
  return s;
}
// Parts the level on the board doesn't allow.
const banned = () => resolveLevel(app.meta)?.check.forbid || [];
const INTRO_TOOLS = ['hand', 'trace', 'switch', 'and', 'lamp'];
const FIXED_TYPES = new Set(['switch', 'lamp', 'display', 'label']);
function refreshLocks() {
  const k = activeContract();
  if (k) {
    // the customer's starter decides the die's position and the parts it came with
    const g = k.level.build();
    app.starterTypes = [...new Set([...g.cells.values()].map((c) => c.type))];
    app.fixed = new Set([...g.cells].filter(([, c]) => FIXED_TYPES.has(c.type)).map(([key]) => key));
    app.die = dieRect(g.bounds(), dieSize(career), nodeLevel(career));
    app.dieView = dieRect(g.bounds(), 0); // the part of it that fit() frames
  }
  // Only tools you can use are shown: owned, introduced, or given by the customer.
  const vis = visibleTools(career, k ? app.starterTypes : []);
  for (const t of banned()) vis.delete(t);
  if (app.introTools && !k) for (const t of INTRO_TOOLS) vis.add(t);
  for (const b of document.querySelectorAll('button[data-tool]')) b.hidden = !vis.has(b.dataset.tool);
  // separators only between visible groups
  const kids = [...document.querySelectorAll('.tools > *')];
  kids.forEach((e, i) => {
    if (e.tagName !== 'HR') return;
    const before = kids.slice(0, i).reverse();
    const after = kids.slice(i + 1);
    const prev = before.find((x) => x.tagName === 'HR' || !x.hidden);
    const next = after.find((x) => x.tagName === 'HR' || !x.hidden);
    e.hidden = !prev || prev.tagName === 'HR' || !next || next.tagName === 'HR';
  });
  if (app.tool && app.tool !== 'chip' && !vis.has(app.tool) && document.querySelector(`button[data-tool="${app.tool}"]`)) app.setTool(vis.has('hand') ? 'hand' : 'trace');
  view.die = k ? app.die : null;
  // The first contracts walk you through, while you have the parts they use.
  const guide = k && career.guided && !career.done[k.id] && GUIDES[k.id];
  app.guide = guide && guideTools(guide).every((t) => vis.has(t)) ? guide : null;
  applyReveals();
}

// The little arrows on the tool button and by its name: which way the next part
// (or the picked one) will face, as seen from the current camera.
const toolAim = Object.assign(document.createElement('span'), { className: 'aim', innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h13M11 5l8 7-8 7"/></svg>' });
let aimKey = '';
function updateAim() {
  const t = app.inspectorTarget();
  const angle = (dir) => {
    const [dx, dy] = DIRS[dir & 3];
    const a = view.cellCenter(0, 0), b = view.cellCenter(dx, dy);
    return Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI);
  };
  const next = angle(app.defaults.dir), here = angle(t?.cell ? t.cell.dir : app.defaults.dir);
  if (aimKey === (aimKey = `${next} ${here}`)) return;
  toolAim.style.setProperty('--aim', `${next}deg`);
  document.getElementById('insp-aim').style.setProperty('--aim', `${here}deg`);
}

// Each frame: outline the guide's next cells, pulse its tool (or Check).
let guideKey = '';
function updateGuide() {
  if (app.guide && career.done[app.meta?.challenge]) app.guide = null; // shipped
  const s = app.guide ? guideStep(app.guide, grid) : null;
  moments.guide = s;
  const target = !app.guide ? '' : s ? (app.tool === s.tool ? '' : `button[data-tool="${s.tool}"]`) : '#ch-check';
  if (target === guideKey) return;
  for (const e of document.querySelectorAll('.guide-pulse')) e.classList.remove('guide-pulse');
  guideKey = target;
  const el = target && document.querySelector(target);
  if (el) {
    el.classList.add('guide-pulse');
    el.scrollIntoView({ block: 'nearest', inline: 'center' }); // the parts dock scrolls on a phone
  }
}

// Progressive disclosure: show each feature only once it's been earned, and
// give it one short "new!" moment the first time it appears.
function applyReveals() {
  const rv = reveals(career);
  for (const el of document.querySelectorAll('[data-reveal]')) el.hidden = !rv.has(el.dataset.reveal);
  const more = document.getElementById('more-nav');
  if (more) more.hidden = ![...more.querySelectorAll('.more-grid > *')].some((e) => !e.hidden);
  announce();
}
function announce() {
  const news = fresh(career);
  let changed = false;
  for (const key of news) {
    const [kind, name] = key.split(':');
    const el = kind === 't' ? document.querySelector(`button[data-tool="${name}"]`) : document.querySelector(`[data-reveal="${name}"]`);
    if (!el || el.hidden || !el.offsetParent || getComputedStyle(el).visibility === 'hidden') continue; // not on screen yet: announce it later
    el.classList.add('is-new');
    setTimeout(() => el.classList.remove('is-new'), 4200);
    career.seen.push(key);
    changed = true;
  }
  if (changed) saveCareer();
  coach?.check();
}
let drawDemos = null; // set once the page is up
let coach = null; // created once the app object exists (below)

// The coin counters tick up to the balance.
let shownMoney = career.money;
function setMoney(animate = true) {
  const target = career.money;
  const els = [document.querySelector('#money b'), document.querySelector('#hud-money b')].filter(Boolean);
  const from = shownMoney;
  shownMoney = target;
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  for (const e of els) e.parentElement.setAttribute('aria-label', `Money: ${money(target)}`);
  if (!animate || from === target || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const e of els) e.textContent = fmt(target);
    return;
  }
  const t0 = performance.now(), ms = 700;
  const step = (now) => {
    const t = Math.min(1, (now - t0) / ms), k = 1 - (1 - t) ** 3;
    for (const e of els) e.textContent = fmt(from + (target - from) * k);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// A spray of coins from an element to the coin counter in the top strip.
function coinBurst(fromEl) {
  const to = document.getElementById('hud-money');
  if (!fromEl || !to || to.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = fromEl.getBoundingClientRect(), b = to.getBoundingClientRect();
  for (let i = 0; i < 10; i++) {
    const c = Object.assign(document.createElement('span'), { className: 'coin-fly' });
    c.setAttribute('aria-hidden', 'true');
    const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2;
    c.style.left = `${x0}px`;
    c.style.top = `${y0}px`;
    document.body.append(c);
    const dx = b.left + b.width / 2 - x0, dy = b.top + b.height / 2 - y0;
    const mx = (Math.random() - 0.5) * 120, my = -60 - Math.random() * 60;
    c.animate(
      [{ transform: 'translate(0,0) scale(0.6)', opacity: 0 }, { transform: `translate(${mx}px, ${my}px) scale(1)`, opacity: 1, offset: 0.35 }, { transform: `translate(${dx}px, ${dy}px) scale(0.5)`, opacity: 0.9 }],
      { duration: 700 + i * 45, easing: 'cubic-bezier(.3,.6,.4,1)' },
    ).onfinish = () => c.remove();
  }
}
// Small icon chips for a contract's pay and bonus targets.
const METRIC = {
  area: { icon: '▣', name: 'gates' },
  latency: { icon: '⏱', name: 'ticks' },
  power: { icon: '⚡', name: 'output flips' },
};
function termsChips(k, d) {
  const out = [];
  const coin = Object.assign(document.createElement('span'), { className: 'chip pay' });
  coin.innerHTML = '<span class="coin-dot" aria-hidden="true"></span>';
  coin.append(d ? money(netPaid(d)).slice(1) : k.base.toLocaleString('en-US'));
  coin.setAttribute('aria-label', d ? `Paid ${money(netPaid(d))}` : `Pays ${money(k.base)}`);
  out.push(coin);
  for (const [m, v] of Object.entries(k.targets)) {
    const got = d && d.metrics[m];
    const c = Object.assign(document.createElement('span'), { className: got ? 'chip got' : 'chip' });
    c.textContent = `${got ? '★' : '☆'}${METRIC[m].icon}${v}`;
    c.setAttribute('aria-label', `${got ? 'Earned' : 'Bonus'}: at most ${v} ${METRIC[m].name} for ${money(k.bonus)}`);
    c.title = `Bonus ${money(k.bonus)}: ≤ ${v} ${METRIC[m].name}`;
    out.push(c);
  }
  return out;
}
// What the next shop item costs; the full price is struck out when the
// customer covers part of it.
function priceChips(item) {
  const chip = Object.assign(document.createElement('span'), { className: 'chip pay' });
  chip.innerHTML = '<span class="coin-dot" aria-hidden="true"></span>';
  const now = priceOf(career, item);
  if (now < item.cost) chip.append(Object.assign(document.createElement('s'), { textContent: item.cost.toLocaleString('en-US') }), ' ');
  chip.append(now.toLocaleString('en-US'));
  return [chip];
}
// A pin's setting 0-7 picks its side and kind: back, left, right, front;
// 0-3 carry a bit, 4-7 a bus.
const PIN_SIDES = ['back', 'left', 'right', 'front'];
function pinFromIndex(c) {
  const i = (c.sideIndex | 0) & 7;
  c.side = PIN_SIDES[i & 3];
  c.bus = i >= 4;
  return c;
}

// ROM programming with the built-in LM-8 assembler and a live program view.
const romDialog = {
  el: document.getElementById('rom-dialog'),
  cell: null,
  mode: () => document.querySelector('input[name="rom-mode"]:checked').value,
  open(cell) {
    this.cell = cell;
    const data = cell.data || new Array(16).fill(0);
    document.querySelector('input[name="rom-mode"][value="asm"]').checked = true;
    const lines = disassemble(data);
    let last = 15;
    while (last >= 0 && !data[last]) last--;
    document.getElementById('rom-src').value = lines.slice(0, last + 1).join('\n');
    this.preview();
    this.el.showModal();
  },
  parse() {
    const src = document.getElementById('rom-src').value;
    if (this.mode() === 'asm') return assemble(src);
    const words = src.trim().split(/[\s,]+/).filter(Boolean);
    if (words.length > 16) throw new Error('the ROM holds 16 words');
    return Array.from({ length: 16 }, (_, i) => {
      if (words[i] === undefined) return 0;
      if (!/^[0-9a-f]{1,2}$/i.test(words[i])) throw new Error(`"${words[i]}" is not a hex word`);
      return parseInt(words[i], 16);
    });
  },
  preview() {
    const view = document.getElementById('rom-view');
    const err = document.getElementById('rom-error');
    try {
      const data = this.parse();
      const dis = disassemble(data);
      view.textContent = data.map((b, i) => `${i.toString(16).toUpperCase()}  ${b.toString(16).padStart(2, '0').toUpperCase()}  ${dis[i]}`).join('\n');
      err.textContent = '';
      return data;
    } catch (e) {
      err.textContent = e.message;
      return null;
    }
  },
  apply() {
    const data = this.preview();
    if (!data || !this.cell) return;
    this.cell.data = data;
    grid.version++; // contents changed: rebuild
    engine.settle(performance.now());
    app.markDirty();
    this.el.close();
  },
};
document.getElementById('rom-src').addEventListener('input', () => romDialog.preview());
for (const r of document.querySelectorAll('input[name="rom-mode"]')) {
  r.addEventListener('change', () => {
    // switching format converts what's there
    const src = document.getElementById('rom-src');
    try {
      const data = r.value === 'hex' ? assemble(src.value) : src.value.trim().split(/\s+/).filter(Boolean).map((w) => parseInt(w, 16) & 255);
      src.value = r.value === 'hex' ? data.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ') : disassemble(data).join('\n');
    } catch {
      /* leave the text for the player to fix */
    }
    romDialog.preview();
  });
}
document.getElementById('rom-ok').addEventListener('click', () => romDialog.apply());

// Lab test bench: re-verify the contract quietly after each edit.
function liveCheck() {
  clearTimeout(liveCheck.timer);
  if (!activeContract() || benchLevel(career) < 2) return;
  liveCheck.timer = setTimeout(() => {
    const ch = challengeCard.level;
    if (!ch) return;
    const r = ch.check(grid, app.meta);
    const ok = r.details.filter((d) => d.ok).length;
    const el = document.querySelector('#challenge .ch-live');
    el.hidden = false;
    el.textContent = r.pass ? 'Live bench: all checks pass. Press Check to ship.' : `Live bench: ${ok} of ${r.details.length} pass`;
    el.classList.toggle('ok', r.pass);
  }, 500);
}
function milestone(text) {
  const el = document.getElementById('milestone');
  if (home.open) document.body.append(el);
  else document.getElementById('stage').append(el);
  el.querySelector('.ms-text').textContent = text;
  drawAvatar(el.querySelector('canvas'), career.avatar, 56);
  el.classList.remove('going');
  el.hidden = false;
  clearTimeout(milestone.timer);
  milestone.timer = setTimeout(() => putAway(el), 3600);
}

// Load a level and introduce it: a title banner, "goal" tags over the lamps
// it wants lit, and in 3D a camera flight from those lamps out to the board.
function playLevel(id) {
  document.getElementById('milestone').hidden = true; // last contract's news is old now
  view.resetAngle?.(); // each contract starts from the standard angle
  app.loadChallenge(id);
  app.fit();
  const ch = levelById(id);
  if (!ch) return;
  const goals = goalCells(grid);
  const now = performance.now();
  const flies = !!view.flyover && !view.reducedMotion;
  if (flies) view.flyover(goals, now);
  moments.showGoals(goals, now, flies ? 300 : 0);
  const k = contractById(id);
  // a long brief waits behind "?"
  if (k) banner(CUSTOMERS[k.customer].name, k.order, ch.brief.split(' ').length <= 10 ? ch.brief : '');
  else banner(ch.daily ? 'Puzzle of the day' : `Level ${ch.number} of ${LEVELS.length}`, ch.name, ch.brief);
}
const bannerEl = document.getElementById('level-banner');
function banner(kicker, title, text) {
  bannerEl.querySelector('.lb-kicker').textContent = kicker;
  bannerEl.querySelector('.lb-title').replaceChildren(...(Array.isArray(title) ? title : [title]));
  bannerEl.querySelector('.lb-text').textContent = text;
  bannerEl.hidden = false;
  bannerEl.classList.remove('show', 'solved', 'going');
  void bannerEl.offsetWidth; // restart the animation
  bannerEl.classList.add('show');
  clearTimeout(banner.timer);
  banner.timer = setTimeout(() => putAway(bannerEl), 3400);
  placeBanner();
}
// Low on the board if the usual spot would cover a toggle or lamp of the order.
function placeBanner() {
  bannerEl.classList.remove('low');
  const r = bannerEl.getBoundingClientRect(), b = canvas.getBoundingClientRect();
  if (!view.w || !r.width) return;
  const cam = view.fly && view.camState();
  if (cam) view.setCam(view.fly.to); // where the board will be once the flight lands
  const io = [...grid.cells].filter(([, c]) => c.type === 'switch' || c.type === 'lamp' || c.type === 'display').map(([k]) => view.cellCenter(...k.split(',').map(Number)));
  if (cam) view.setCam(cam);
  const w = bannerEl.offsetWidth, h = bannerEl.offsetHeight;
  const hits = (top) => io.filter(([x, y]) => Math.abs(x + b.left - (r.left + r.width / 2)) < w / 2 + 16 && y > top - 16 && y < top + h + 16).length;
  bannerEl.classList.toggle('low', hits(bannerEl.offsetTop) > hits(b.height - h - 64));
}
// A card that has just faded still catches a tap for a moment: it was aimed at
// the card, not at the board under it.
function putAway(el, ms = 600) {
  el.classList.add('going');
  setTimeout(() => {
    if (!el.classList.contains('going')) return; // it has news again
    el.classList.remove('going');
    el.hidden = true;
  }, ms);
}
// Tapping one of these cards puts it away. The card keeps the whole tap (it
// goes once the click has landed), so nothing underneath is pressed.
for (const id of ['level-banner', 'milestone', 'toast']) {
  const el = document.getElementById(id);
  el.addEventListener('pointerdown', (e) => {
    if (e.target instanceof HTMLInputElement) return; // the link to copy
    if (id === 'level-banner') view.skipFly?.();
    putAway(el, 300);
  });
}
// Pressing anything but the board: no ghost part under the resting pointer.
addEventListener('pointerdown', (e) => {
  if (e.target !== canvas) input.hush(e);
}, true);
// Bonus stars: gold for the ones earned, small and grey for the rest.
function starRow(got, of) {
  const row = Array.from({ length: Math.max(of, got) }, (_, i) => Object.assign(document.createElement('span'), { className: i < got ? 'star' : 'star none', textContent: i < got ? '★' : '☆' }));
  row[0]?.setAttribute('aria-label', `${got} of ${of} bonus stars`);
  return row;
}
// The solve moment: lamps burst, a banner with the stars, and a chime if sound is on.
function celebrate(stars, text, kicker = 'Solved', of = 3) {
  moments.burst(goalCells(grid), performance.now());
  banner(kicker, stars || contractById(app.meta?.challenge) ? starRow(stars, of) : '★', text);
  bannerEl.classList.add('solved');
  bannerEl.classList.remove('low'); // this one has its own place
  chime(stars || 1);
}

// The home screen is company HQ: your founder and money, the contract board
// (the campaign levels, as orders from customers) and the tech shop.
const home = {
  el: document.getElementById('home'),
  get open() {
    return !this.el.hidden;
  },
  show() {
    this.render();
    this.el.hidden = false;
    this.el.classList.remove('enter');
    void this.el.offsetWidth;
    this.el.classList.add('enter'); // slide in
    document.body.classList.add('at-home');
    if (!career.company) founderDialog.open(true);
    applyReveals();
  },
  hide() {
    this.el.hidden = true;
    document.body.classList.remove('at-home');
    const ws = document.querySelector('.workspace');
    ws.classList.remove('enter');
    void ws.offsetWidth;
    ws.classList.add('enter');
    view.resize();
    applyReveals();
  },
  // Open a contract, keeping work in progress if the board already holds it.
  play(id) {
    const k = contractById(id);
    if (k && !isOpen(career, k)) {
      toast(`Needs ${missing(career, k).map(shopName).join(' and ')} from the tech shop.`);
      return;
    }
    const fresh = app.meta.challenge !== id;
    if (fresh && app.editedSinceLoad && grid.cells.size && !app.meta.challenge && !confirm('Leave this sandbox board? Save it first to keep it.')) return;
    this.hide();
    if (fresh) playLevel(id);
    else app.fit();
  },
  buy(item) {
    if (!buy(career, item.id)) return;
    saveCareer();
    this.render();
    refreshLocks();
    milestone(item.node ? `${item.name.replace(' process', '')} process!` : `${item.name} unlocked!`);
  },
  render() {
    requestAnimationFrame(() => drawDemos?.()); // no blank previews on the way in
    const today = localDate();
    const solvedDaily = dailySolved();
    const n = streak(solvedDaily, today);
    document.getElementById('daily-sub').textContent = solvedDaily[today] !== undefined ? `★ ${solvedDaily[today]} parts${n ? ` · ${n} days` : ''}` : 'New today';
    setMoney(false);
    drawAvatar(document.getElementById('hq-avatar'), career.avatar, 72);
    document.getElementById('hq-company').textContent = career.company || 'Your company';
    document.getElementById('hq-founder').textContent = career.founder || '';
    const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text !== undefined ? { textContent: text } : {});
    const demo = (k, cls) => {
      const cv = el('canvas', cls);
      cv.dataset.demo = k.id;
      cv.setAttribute('aria-hidden', 'true');
      return cv;
    };

    // The one big button: the next contract (or the shop, when that's what's next).
    const open = offered(career);
    const next = open[0];
    const get = nextBuy(career); // set only when no contract is left to take
    const short = get && career.money < get.item.cost;
    const cont = document.getElementById('continue');
    const cdemo = cont.querySelector('.c-demo');
    const goal = next || get?.contract; // the preview shows what you'll be building
    cdemo.dataset.demo = goal ? goal.id : '';
    cdemo.hidden = !goal;
    cont.dataset.next = next ? 'contract' : get ? 'buy' : 'done';
    cont.querySelector('.c-kicker').textContent = next ? CUSTOMERS[next.customer].name : short ? `${CUSTOMERS[get.contract.customer].name} pays the rest` : get ? 'Shop' : 'Done!';
    cont.querySelector('.c-title').textContent = next ? next.order : get ? `Get ${get.item.name}` : 'All shipped';
    const pay = cont.querySelector('.c-pay');
    pay.replaceChildren(...(next ? termsChips(next, null) : get ? priceChips(get.item) : []));
    cont.setAttribute('aria-label', next ? `Next contract: ${CUSTOMERS[next.customer].name}, ${next.order}. Pays ${money(next.base)}.` : get ? `Buy ${get.item.name} for ${money(priceOf(career, get.item))}. Opens ${get.contract.order}.` : cont.textContent);
    cont.onclick = () => {
      if (next) this.play(next.id);
      else if (get) this.buy(get.item);
      else document.getElementById('daily-btn').click();
    };

    // Other contracts you can take now. Locked ones aren't shown.
    const box = document.getElementById('contracts');
    box.replaceChildren();
    for (const k of open.slice(1)) {
      const cust = CUSTOMERS[k.customer];
      const card = el('button', 'card k-card');
      card.type = 'button';
      const top = el('div', 'k-top');
      const logo = el('span', 'logo', cust.name[0]);
      logo.style.background = cust.color;
      top.append(logo, el('span', 'k-title', k.order));
      const foot = el('div', 'k-foot');
      foot.append(...termsChips(k, null));
      card.append(top, demo(k, 'k-demo'), foot);
      card.title = k.level.brief;
      card.setAttribute('aria-label', `${cust.name}: ${k.order}. Pays ${money(k.base)}.`);
      card.addEventListener('click', () => this.play(k.id));
      box.append(card);
    }
    document.getElementById('more-contracts').hidden = open.length < 2;

    // Shipped contracts: tiny tiles with their stars; tap one to improve it.
    const done = shippedContracts(career);
    const sbox = document.getElementById('shipped');
    sbox.replaceChildren();
    for (const k of done) {
      const d = career.done[k.id];
      const t = el('button', 'ship-tile');
      t.type = 'button';
      const stars = Object.keys(k.targets).map((m) => (d.metrics[m] ? '★' : '☆')).join('');
      t.append(el('span', 'st', stars), el('span', 'sn', k.order));
      t.setAttribute('aria-label', `${k.order}: shipped, ${stars.split('★').length - 1} of ${Object.keys(k.targets).length} bonus stars. Open to improve.`);
      t.addEventListener('click', () => this.play(k.id));
      sbox.append(t);
    }
    document.getElementById('shipped-sec').hidden = !done.length;

    // Shop: only what you can buy next. Descriptions live in the tooltip.
    const shop = document.getElementById('shop');
    shop.replaceChildren();
    // When the big button is a purchase, the shop holds only extras you can afford.
    const extras = visibleShop(career).filter((s) => !get || (s !== get.item && canBuy(career, s)));
    document.getElementById('shop-sec').classList.toggle('empty', !extras.length);
    for (const item of extras) {
      const card = el('div', 'card s-card');
      const title = el('span', 'k-title');
      const price = el('span', 'price');
      price.innerHTML = '<span class="coin-dot" aria-hidden="true"></span>';
      price.append(item.cost.toLocaleString('en-US'));
      title.append(el('span', '', item.name), price);
      card.title = item.desc;
      const btn = el('button', canBuy(career, item) ? 'primary' : '', 'Buy');
      btn.type = 'button';
      btn.disabled = !canBuy(career, item);
      btn.dataset.buy = item.id;
      btn.setAttribute('aria-label', `Buy ${item.name} for ${money(item.cost)}. ${item.desc}`);
      btn.addEventListener('click', () => this.buy(item));
      card.append(title, btn);
      shop.append(card);
    }
    applyReveals();
  },
};

// IP blocks: your saved designs, stamped back in as a group of cells.
const ipDialog = {
  el: document.getElementById('ip-dialog'),
  open() {
    const list = document.getElementById('ip-list');
    list.replaceChildren();
    if (!career.ip.length) {
      list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'No IP blocks yet. Build something, then Board → Save this board as an IP block.' }));
    }
    career.ip.forEach((b, i) => {
      const li = document.createElement('li');
      li.append(
        Object.assign(document.createElement('span'), { className: 's-name', textContent: b.name }),
        Object.assign(document.createElement('span'), { className: 's-date', textContent: `${b.cells.length} cells` }),
      );
      const decoded = () => b.cells.map(([dx, dy, code]) => [dx, dy, decodeCell(code)]).filter(([, , c]) => c);
      if (b.cells.some(([, , code]) => /^If/.test(code))) {
        const chipBtn = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Chip' });
        chipBtn.title = 'Place this design as one packaged chip (its pins become the chip\'s sides)';
        chipBtn.addEventListener('click', () => {
          if (!career.owned.includes('chips')) return toast('Packaging chips needs Chip packaging from the tech shop.');
          const cells = decoded();
          const STATEFUL = ['reg', 'ram', 'dff', 'latch', 'delay', 'clock', 'screen'];
          const logic = cells.filter(([, , c]) => !TYPES[c.type].wire && !['pin', 'label', 'const'].includes(c.type)).length;
          let h = 0;
          for (const ch of JSON.stringify(b.cells)) h = (h * 31 + ch.charCodeAt(0)) | 0;
          app.chipIP = { id: `ip-${(h >>> 0).toString(36)}`, name: b.name, depth: Math.min(32, 2 + logic), stateful: cells.some(([, , c]) => STATEFUL.includes(c.type)), cells };
          this.el.close();
          app.setTool('chip', true);
          toast(`Placing ${b.name} as a chip: click a cell, R turns it.`);
        });
        li.append(chipBtn);
      }
      const use = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Use', className: 'primary' });
      use.addEventListener('click', () => {
        try {
          app.ipCells = b.cells.map(([dx, dy, code]) => [dx, dy, decodeCell(code)]);
        } catch {
          return toast('That IP block could not be read.');
        }
        view.stamp = app.ipCells;
        this.el.close();
        app.setTool('ip', true);
        toast(`Stamping ${b.name}: click where its top-left corner goes.`);
      });
      const del = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Delete', className: 'danger' });
      del.addEventListener('click', () => {
        if (!confirm(`Delete the IP block “${b.name}”?`)) return;
        career.ip.splice(i, 1);
        saveCareer();
        this.open();
      });
      li.append(use, del);
      list.append(li);
    });
    if (!this.el.open) this.el.showModal();
  },
};
document.getElementById('save-ip').addEventListener('click', () => {
  if (!hasIP(career)) return toast('Saving IP blocks needs the IP library from the tech shop.');
  if (career.ip.length >= IP_SLOTS) return toast(`Your IP library is full (${IP_SLOTS}). Delete one first.`);
  const name = prompt('Name this IP block', app.meta.title || 'My block');
  if (name === null) return;
  const ip = makeIP(name.trim() || 'My block', grid, encodeCell);
  if (!ip) return toast('There is nothing to save: an IP block is the parts and traces on the board.');
  career.ip.push(ip);
  saveCareer();
  toast(`Saved “${ip.name}” to your IP library.`);
});

// Founder setup: company and founder names plus a blocky avatar.
const founderDialog = {
  el: document.getElementById('founder'),
  draft: null,
  open(first = false) {
    this.first = first;
    this.draft = { ...career.avatar };
    document.getElementById('fd-company').value = career.company;
    document.getElementById('fd-name').value = career.founder;
    document.getElementById('fd-title').textContent = first ? 'Found your chip company' : 'Your company';
    document.getElementById('fd-go').textContent = first ? 'Open for business' : 'Save';
    document.getElementById('fd-reset').hidden = first;
    this.askReset(false);
    this.renderOptions();
    this.el.returnValue = ''; // or closing with Escape would save, like last time
    if (!this.el.open) this.el.showModal();
  },
  renderOptions() {
    const box = document.getElementById('fd-options');
    box.replaceChildren();
    const rows = [
      ['hair', 'Hair', AVATAR_OPTIONS.hair.map((n) => [n])],
      ['hairColor', 'Colour', AVATAR_OPTIONS.hairColor],
      ['glasses', 'Glasses', AVATAR_OPTIONS.glasses.map((n) => [n])],
      ['top', 'Top', AVATAR_OPTIONS.top],
      ['skin', 'Skin', AVATAR_OPTIONS.skin.map((c, i) => [`Tone ${i + 1}`, c])],
    ];
    for (const [key, label, opts] of rows) {
      const row = Object.assign(document.createElement('div'), { className: 'fd-row' });
      row.append(Object.assign(document.createElement('span'), { textContent: label }));
      opts.forEach(([name, color], i) => {
        const b = Object.assign(document.createElement('button'), { type: 'button' });
        b.setAttribute('aria-pressed', String(this.draft[key] === i));
        b.setAttribute('aria-label', `${label}: ${name}`);
        if (color) {
          const sw = Object.assign(document.createElement('span'), { className: 'swatch' });
          sw.style.background = color;
          b.append(sw);
          if (key !== 'skin') b.append(` ${name}`);
        } else b.textContent = name;
        b.addEventListener('click', () => {
          this.draft[key] = i;
          this.renderOptions();
        });
        row.append(b);
      });
      box.append(row);
    }
    drawAvatar(document.getElementById('fd-avatar'), this.draft, 128);
  },
  // "Start over", asked for inside this dialog, with the save code first.
  askReset(on) {
    document.getElementById('fd-sure').hidden = !on;
    document.getElementById('fd-foot').hidden = on;
    this.el.querySelector('.fd-grid').hidden = on;
    document.getElementById('fd-code').value = on ? exportCode(career) : '';
    document.getElementById('fd-copy').textContent = 'Copy save code';
    if (on) {
      document.getElementById('fd-title').textContent = 'Start over?';
      document.getElementById('fd-copy').focus();
    }
  },
  reset() {
    for (const k of Object.keys(career)) delete career[k];
    Object.assign(career, newCareer());
    for (const k of [SOLVED_KEY, OLD_SOLVED_KEY, BEST_KEY, DAILY_KEY]) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* storage blocked: nothing was saved */
      }
    }
    app.ipCells = app.chipIP = null;
    saveCareer();
    app.setTool('hand');
    app.loadExample('gallery');
    app.history.reset(app.boardData());
    app.refreshHistory();
    this.first = false; // closing now must not save the old name
    this.el.addEventListener('close', () => home.show(), { once: true });
    this.el.close('reset');
  },
  save() {
    career.company = document.getElementById('fd-company').value.trim().slice(0, 40) || 'Brightfield Silicon';
    career.founder = document.getElementById('fd-name').value.trim().slice(0, 40) || 'Founder';
    career.avatar = { ...this.draft };
    saveCareer();
    home.render();
  },
};
document.getElementById('founder').addEventListener('close', () => {
  if (founderDialog.el.returnValue === 'go' || founderDialog.first) founderDialog.save();
});
document.getElementById('founder').addEventListener('cancel', (e) => {
  if (founderDialog.first) e.preventDefault(); // name the company first
});
document.getElementById('fd-reset').addEventListener('click', () => founderDialog.askReset(true));
document.getElementById('fd-keep').addEventListener('click', () => founderDialog.open(false));
document.getElementById('fd-wipe').addEventListener('click', () => founderDialog.reset());
document.getElementById('fd-copy').addEventListener('click', async (e) => {
  const code = document.getElementById('fd-code');
  code.select();
  try {
    await navigator.clipboard.writeText(code.value);
    e.target.textContent = 'Copied ✓';
  } catch {
    e.target.textContent = 'Press Ctrl/⌘+C'; // it's selected
  }
});
document.getElementById('edit-founder').addEventListener('click', () => founderDialog.open(false));
document.getElementById('save-code').addEventListener('click', () => {
  const code = exportCode(career);
  try {
    navigator.clipboard.writeText(code);
  } catch {
    /* the prompt shows it anyway */
  }
  const v = prompt('This is your save code (copied). To move a company here, paste its code and press OK.', code);
  if (!v || v.trim() === code) return;
  try {
    const next = importCode(v);
    if (!confirm(`Replace ${career.company || 'your company'} with ${next.company || 'that company'}?`)) return;
    Object.keys(career).forEach((k) => delete career[k]);
    Object.assign(career, next);
    saveCareer();
    home.render();
    toast(`Welcome back, ${career.founder || 'founder'}.`);
  } catch {
    toast('That save code could not be read.');
  }
});
document.getElementById('home-btn').addEventListener('click', () => home.show());
document.getElementById('go-sandbox').addEventListener('click', () => {
  // Leave the level; the sandbox starts on the example board. An untouched
  // full gallery from an older save is swapped too (it showed locked parts).
  const full = gallery().grid.cells;
  const untouched = grid.cells.size === full.size && [...grid.cells].every(([k, c]) => full.get(k)?.type === c.type);
  if (app.meta.challenge || untouched) app.loadExample('gallery');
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
  // examples built from parts you haven't unlocked stay hidden
  const have = new Set([...ownedParts(career), 'gallery']);
  for (const b of examplesBox.children) {
    const ex = EXAMPLES.find((e) => e.id === b.dataset.example);
    b.hidden = (ex.solves && !career.done[ex.solves]) || ex.id !== 'gallery' && ![...ex.build().grid.cells.values()].every((c) => have.has(c.type));
  }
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
  refreshLocks();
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
  toastEl.classList.remove('going');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => putAway(toastEl), link ? 12000 : 2600);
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
    const k = contractById(ch.id);
    const name = this.el.querySelector('.ch-name');
    name.textContent = ch.daily ? ch.name : ch.custom ? ch.name : k ? k.order : ch.name;
    name.style.setProperty('--cust', k ? CUSTOMERS[k.customer].color : 'var(--muted)');
    name.classList.toggle('has-cust', !!k);
    name.title = k ? CUSTOMERS[k.customer].name : '';
    const cdemo = this.el.querySelector('.ch-demo');
    cdemo.dataset.demo = k ? k.id : '';
    cdemo.hidden = !k;
    this.el.querySelector('.ch-moretext').hidden = true;
    this.el.querySelector('#ch-more').setAttribute('aria-expanded', 'false');
    this.renderTable(ch);
    this.el.querySelector('.ch-learned').hidden = true;
    this.el.querySelector('.ch-live').hidden = true;
    this.el.querySelector('#ch-next').hidden = true;
    // Small screens start with the card folded so the board stays visible.
    this.el.classList.toggle('collapsed', innerHeight < 600 || innerWidth < 420);
    this.el.querySelector('.ch-brief').textContent = ch.brief;
    this.el.querySelector('.ch-hint p').textContent = ch.hint;
    this.el.querySelector('.ch-hint').open = false;
    const d = k && career.done[k.id];
    const terms = this.el.querySelector('.ch-terms');
    terms.replaceChildren(...(k ? termsChips(k, d) : []));
    terms.hidden = !k;
    this.el.querySelector('.ch-summary').textContent = '';
    this.el.querySelector('.ch-details').replaceChildren();
  },
  // Which of its parts are open, to put back after an undo.
  folds() {
    const $ = (s) => this.el.querySelector(s);
    return { id: this.id, folded: this.el.classList.contains('collapsed'), more: !$('.ch-moretext').hidden, hint: $('.ch-hint').open };
  },
  fold({ folded, more, hint }) {
    const $ = (s) => this.el.querySelector(s);
    this.el.classList.toggle('collapsed', folded);
    $('.ch-moretext').hidden = !more;
    $('#ch-more').setAttribute('aria-expanded', String(more));
    $('.ch-hint').open = hint;
  },
  check() {
    const ch = this.level;
    if (!ch) return;
    const r = ch.check(grid, app.meta);
    this.el.classList.toggle('solved', r.pass);
    this.el.querySelector('.ch-summary').textContent = r.summary;
    // Failures first, then a few passes for reassurance. On a contract the
    // basic test bench keeps the vectors hidden and shows only the first failure.
    const k = activeContract();
    const bench = k ? benchLevel(career) : 2;
    let rows = [...r.details.filter((d) => !d.ok), ...r.details.filter((d) => d.ok)].slice(0, 8);
    if (bench === 0) rows = rows.filter((d) => !d.ok).slice(0, 1);
    this.el.querySelector('.ch-details').replaceChildren(
      ...rows.map((d) => Object.assign(document.createElement('li'), { className: d.ok ? '' : 'bad', textContent: d.text })),
    );
    this.el.classList.remove('collapsed'); // show what failed, or what you learned
    const parts = logicCount(grid);
    const score = `${parts} gate${parts === 1 ? '' : 's'}${r.ticks ? ` · settles in ${r.ticks} tick${r.ticks === 1 ? '' : 's'}` : ''}${r.power !== undefined && bench ? ` · ${r.power} flips` : ''}`;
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
    if (r.pass && k) {
      markSolved(ch.id);
      app.emit('solved', ch.id);
      const first = !Object.keys(career.done).length;
      const res = deliver(career, k, { parts, ticks: r.ticks, power: r.power });
      saveCareer();
      const cust = CUSTOMERS[k.customer].name;
      const met = Object.keys(k.targets).filter((m) => res.metrics[m]);
      const stars = Object.keys(k.targets).map((m) => `${res.metrics[m] ? '★' : '☆'} ${m}`).join('  ');
      const summary = this.el.querySelector('.ch-summary');
      summary.textContent = res.paid ? `Shipped! +${money(res.paid)}` : 'Passes again';
      // The long version waits behind "?".
      const learned = this.el.querySelector('.ch-learned');
      learned.hidden = false;
      learned.textContent = `${res.paid ? `${cust} paid ${money(res.paid)}${res.fab ? ` after ${money(res.fab)} fab on ${NODES[nodeLevel(career)].name}` : ''}. ` : ''}${score}. ${stars}${met.length < Object.keys(k.targets).length ? ' · beat the targets for bonus pay' : ''}${ch.learned ? ` · What you learned: ${ch.learned}` : ''}`;
      const next = CONTRACTS.find((c) => !career.done[c.id] && isOpen(career, c));
      const btn = this.el.querySelector('#ch-next');
      btn.hidden = false;
      btn.textContent = next ? 'Next →' : 'HQ →';
      btn.title = next ? next.order : 'Back to HQ';
      btn.dataset.next = next ? next.id : '';
      celebrate(met.length, res.paid ? `+${money(res.paid)}${res.fab ? ` · after ${money(res.fab)} to build` : ''}` : 'No new bonus', first ? 'First customer!' : 'Shipped', Object.keys(k.targets).length);
      applyReveals(); // the coin counter (and other new things) may appear now
      coinBurst(document.getElementById('ch-check'));
      setTimeout(() => setMoney(), 500);
      this.el.querySelector('.ch-terms').replaceChildren(...termsChips(k, career.done[k.id]));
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
      celebrate(0, score);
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
document.getElementById('ch-more').addEventListener('click', (e) => {
  const more = challengeCard.el.querySelector('.ch-moretext');
  more.hidden = !more.hidden;
  e.currentTarget.setAttribute('aria-expanded', String(!more.hidden));
  challengeCard.el.classList.remove('collapsed');
});
document.querySelector('#challenge .ch-name').addEventListener('click', () => {
  challengeCard.el.classList.toggle('collapsed');
});
document.getElementById('ch-next').addEventListener('click', () => {
  const nextId = document.getElementById('ch-next').dataset.next;
  if (activeContract()) {
    if (nextId) home.play(nextId);
    else home.show();
    return;
  }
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
    view.resetAngle?.(); // a clean, standard view
    app.fit();
  } else if (k === 'r') {
    app.rotate();
  } else if (k === '[' || k === '-') {
    app.adjust(-1);
  } else if (k === ']' || k === '=' || k === '+') {
    app.adjust(1);
  } else if (k === 'escape') {
    if (app.wire || app.eraser) app.cancelStroke();
    app.select(null);
  } else if (k === 'delete' || k === 'backspace') {
    if (app.selected && activeContract() && app.fixed?.has(app.selected.join(','))) {
      toast('That part came with the order. Build around it.');
    } else if (app.selected) {
      eraseCell(grid, ...app.selected);
      app.select(null);
      engine.settle(performance.now());
      app.markDirty();
    }
  } else if (KEYS[k]) {
    app.setTool(KEYS[k]);
  }
});

window.addEventListener('resize', () => view.resize());
// The board can first get a size only after HQ hides; refit when it does.
if (typeof ResizeObserver === 'function') {
  const ro = new ResizeObserver(() => {
    const was = view.w;
    view.resize();
    if (was < 2 && view.w >= 2) app.fit();
  });
  for (const id of ['stage', 'board', 'board3d']) ro.observe(document.getElementById(id));
}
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
  updateGuide();
  updateAim();
  view.stroke = app.shownWire;
  view.doomed = app.eraser?.cells;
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
    // undoable: Ctrl/⌘+Z brings the old board back. Always leaves a contract,
    // so its locked parts, die and fixed cells don't apply to the intro.
    if (grid.cells.size || app.meta?.challenge) clearBoard();
    app.setTool('switch');
    app.fit();
    view.zoomAt(...view.cellCenter(0, 0), 1.6); // big cells for a first try
  },
  level1: () => playLevel('wire'),
  // The intro needs its own parts whatever you've bought.
  begin: () => {
    app.introTools = true;
    refreshLocks();
  },
  end: () => {
    app.introTools = false;
    refreshLocks();
  },
});
document.getElementById('help').addEventListener('click', () => tour.start());
document.getElementById('replay-intro').addEventListener('click', () => {
  home.hide();
  tour.start();
});

app.setTool('hand');
app.setPlaying(true);
coach = createCoach({
  app,
  seen: (k) => career.seen.includes(k),
  markSeen: (k) => {
    career.seen.push(k);
    saveCareer();
  },
});
boot().then(() => {
  app.history.reset(app.boardData());
  app.refreshHistory();
  if (!app.bootedFromShare) home.show(); // company HQ is the front door
  else {
    document.body.classList.remove('at-home');
    refreshLocks();
  }
});
requestAnimationFrame(frame);
drawDemos = animateDemos((id) => contractById(id), matchMedia('(prefers-reduced-motion: reduce)').matches);

// Exposed for debugging and automated screenshots.
window.sparkloom = {
  app, grid, engine, tour, setViewMode,
  play: (id) => home.play(id),
  get view() {
    return view;
  },
};

// Offline support: cache the app so it opens with no network (see sw.js).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
