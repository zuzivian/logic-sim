// The first-run intro: about a minute from an empty board to a working AND
// gate, then on into level 1. Skippable at any point. Action steps advance by
// themselves once the board does what the step asks (checked a few times a second).
import { countParts, isAndCircuit, andLit } from '../core/intro.js';

const SEEN = 'sparkloom.tour.v1';
const POLL_MS = 300;

const STEPS = [
  {
    title: 'Build your first gate',
    body: 'In about a minute you’ll wire an AND gate: a lamp that lights only when two toggles are both on. Amber means a live signal. We’ll start on an empty board.',
    next: 'Start',
    enter: (t) => t.hooks.blank(),
  },
  {
    title: 'Place two toggles',
    body: 'Pick Toggle (G) and tap two empty cells, a few cells apart. Drag the board with the Hand tool or right-drag; pinch or scroll to zoom.',
    highlight: '[data-tool="switch"]',
    ready: (t) => (countParts(t.grid).switch || 0) >= 2,
  },
  {
    title: 'Add an AND gate',
    body: 'Pick AND (A) and place one between the toggles. The nub marks its front, the output. Its inputs are the back and both sides. R turns it.',
    highlight: '[data-tool="and"]',
    ready: (t) => (countParts(t.grid).and || 0) >= 1,
  },
  {
    title: 'Add a lamp',
    body: 'Pick Lamp (L) and place it a cell or two in front of the gate’s nub.',
    highlight: '[data-tool="lamp"]',
    ready: (t) => (countParts(t.grid).lamp || 0) >= 1,
  },
  {
    title: 'Wire it up',
    body: 'Pick Trace (T) and drag: one toggle to the gate’s back, the other to one side, and the front to the lamp. Traces never join diagonally. Ctrl/⌘+Z undoes.',
    highlight: '[data-tool="trace"]',
    ready: (t) => t.isAnd(),
  },
  {
    title: 'Try it',
    body: 'Pick the Hand (H) and tap both toggles on. The gate takes one tick to answer, then the lamp lights. Turn one off again and it goes dark.',
    highlight: '[data-tool="hand"]',
    ready: (t) => t.isAnd() && andLit(t.grid, t.engine),
    linger: 1500,
  },
];

export class Tour {
  constructor(app, el, hooks) {
    this.app = app;
    this.el = el;
    this.hooks = hooks; // { grid, engine, blank(), level1() }
    this.grid = hooks.grid;
    this.engine = hooks.engine;
    this.i = -1;
    this.lit = null;
    this.timer = null;
    el.querySelector('.tour-next').addEventListener('click', () => (this.i === STEPS.length ? this.level1() : this.next()));
    // Skipping an intro started from the map still lands you in level 1.
    el.querySelector('.tour-skip').addEventListener('click', () => (this.fromHome ? this.level1() : this.finish()));
    el.querySelector('.tour-extra').addEventListener('click', () => this.finish());
  }

  seen() {
    try {
      return localStorage.getItem(SEEN) === '1';
    } catch {
      return false;
    }
  }

  start({ fromHome = false } = {}) {
    this.fromHome = fromHome;
    this.i = -1;
    this.hooks.begin?.();
    this.next();
  }

  // isAndCircuit runs the board several times, so only redo it when the board changed.
  isAnd() {
    const v = this.grid.version;
    if (this.andAt !== v) {
      this.andAt = v;
      this.andOk = isAndCircuit(this.grid);
    }
    return this.andOk;
  }

  poll() {
    const step = STEPS[this.i];
    if (!step || !step.ready || this.waiting) return;
    if (!step.ready(this)) return;
    this.waiting = true; // let the player see the effect before moving on
    const at = this.i;
    setTimeout(() => {
      this.waiting = false;
      if (this.i === at) this.next();
    }, step.linger || 600);
  }

  next() {
    this.i++;
    if (this.i >= STEPS.length) return this.done();
    const step = STEPS[this.i - 1];
    if (step && step.enter) step.enter(this); // a step's action runs when the player moves past it
    this.show(STEPS[this.i]);
  }

  show(step) {
    const el = this.el;
    el.hidden = false;
    el.querySelector('.tour-step').textContent = `Intro · ${this.i + 1} of ${STEPS.length}`;
    el.querySelector('.tour-title').textContent = step.title;
    el.querySelector('.tour-body').textContent = step.body;
    el.querySelector('.tour-extra').hidden = true;
    el.querySelector('.tour-skip').hidden = false;
    const nextBtn = el.querySelector('.tour-next');
    nextBtn.textContent = step.next || (step.ready ? 'Skip step' : 'Next');
    nextBtn.classList.toggle('primary', !step.ready);
    this.setHighlight(step.highlight);
    clearInterval(this.timer);
    this.timer = step.ready ? setInterval(() => this.poll(), POLL_MS) : null;
  }

  done() {
    clearInterval(this.timer);
    this.i = STEPS.length;
    const el = this.el;
    el.querySelector('.tour-step').textContent = 'Intro · done';
    el.querySelector('.tour-title').textContent = 'You built an AND gate';
    el.querySelector('.tour-body').textContent =
      'On only when every input is on: that’s AND. The campaign takes it from here, with levels the engine grades for you, from one wire to a counter on a display.';
    const extra = el.querySelector('.tour-extra');
    extra.hidden = false;
    extra.textContent = 'Keep building';
    el.querySelector('.tour-skip').hidden = true;
    const nextBtn = el.querySelector('.tour-next');
    nextBtn.textContent = 'Start level 1';
    nextBtn.classList.add('primary');
    this.setHighlight(null);
    this.remember();
  }

  level1() {
    this.finish();
    this.hooks.level1();
  }

  finish() {
    clearInterval(this.timer);
    this.timer = null;
    this.el.hidden = true;
    this.hooks.end?.();
    this.setHighlight(null);
    this.i = -1;
    this.remember();
  }

  remember() {
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      /* fine: the intro may show again next visit */
    }
  }

  setHighlight(selector) {
    if (this.lit) this.lit.classList.remove('pulse');
    this.lit = selector ? document.querySelector(selector) : null;
    if (this.lit) this.lit.classList.add('pulse');
  }
}
