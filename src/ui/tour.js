// A short, skippable first-run tour. Steps advance on Next, or by themselves
// when the player does the thing the step asks for.
const SEEN = 'sparkloom.tour.v1';

const STEPS = [
  {
    title: 'Welcome to Sparkloom',
    body: 'Build logic circuits on a grid. Amber means a live signal, and you can watch it flow out from where it starts.',
  },
  {
    title: 'Flip a toggle',
    body: 'With the Hand tool, tap any toggle on the board (the little pill switches). Its trace lights up and the gate it feeds reacts.',
    highlight: '[data-tool="hand"]',
    until: 'toggle',
  },
  {
    title: 'Lay a trace',
    body: 'Pick Trace (T) and drag across empty cells. Traces join their neighbours, but never diagonally. Right-drag pans, and the wheel or a pinch zooms.',
    highlight: '[data-tool="trace"]',
    until: 'place',
    match: (tool) => tool === 'trace',
  },
  {
    title: 'Ticks and gates',
    body: 'Each gate faces a direction (R turns it) and takes one tick to answer. Pause and Step let you watch one tick at a time, and Ctrl/⌘+Z undoes.',
    highlight: '#step',
  },
  {
    title: 'Now the big one',
    body: 'Load the 4-bit adder and flip one of the A toggles along the top. Watch the carry ripple left until the sum settles.',
    extra: { label: 'Load the adder', action: (app) => app.loadExample('adder4') },
    until: 'toggle',
    when: (app) => app.meta.title === '4-bit adder',
    last: true,
  },
];

export class Tour {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.i = -1;
    this.lit = null;
    el.querySelector('.tour-next').addEventListener('click', () => this.next());
    el.querySelector('.tour-skip').addEventListener('click', () => this.finish());
    el.querySelector('.tour-extra').addEventListener('click', () => {
      const step = STEPS[this.i];
      if (step && step.extra) step.extra.action(this.app);
    });
    for (const name of ['toggle', 'place']) {
      app.events.addEventListener(name, (e) => this.onEvent(name, e.detail));
    }
  }

  seen() {
    try {
      return localStorage.getItem(SEEN) === '1';
    } catch {
      return false;
    }
  }

  start() {
    this.i = -1;
    this.next();
  }

  onEvent(name, detail) {
    const step = STEPS[this.i];
    if (!step || step.until !== name) return;
    if (step.match && !step.match(detail)) return;
    if (step.when && !step.when(this.app)) return;
    if (this.advancing) return; // one drag fires many events; advance once
    this.advancing = true;
    const at = this.i;
    // Let the player see the effect before moving on.
    setTimeout(() => {
      this.advancing = false;
      if (this.i !== at) return; // the player already moved on
      if (step.last) this.done();
      else this.next();
    }, step.last ? 1800 : 700);
  }

  next() {
    this.i++;
    if (this.i >= STEPS.length) return this.finish();
    this.show(STEPS[this.i]);
  }

  show(step) {
    const el = this.el;
    el.hidden = false;
    el.querySelector('.tour-step').textContent = `Tour · ${this.i + 1} of ${STEPS.length}`;
    el.querySelector('.tour-title').textContent = step.title;
    el.querySelector('.tour-body').textContent = step.body;
    const extra = el.querySelector('.tour-extra');
    extra.hidden = !step.extra;
    if (step.extra) extra.textContent = step.extra.label;
    const nextBtn = el.querySelector('.tour-next');
    nextBtn.textContent = step.last ? 'Finish' : step.until ? 'Skip step' : 'Next';
    nextBtn.classList.toggle('primary', !step.until);
    this.setHighlight(step.highlight);
  }

  done() {
    const el = this.el;
    el.querySelector('.tour-step').textContent = 'Tour · done';
    el.querySelector('.tour-title').textContent = 'That’s the whole idea';
    el.querySelector('.tour-body').textContent =
      'Everything else is building. Board → Campaign has 15 levels the engine will grade, from one wire to a counter on a display. Share turns any board into a link.';
    el.querySelector('.tour-extra').hidden = true;
    const nextBtn = el.querySelector('.tour-next');
    nextBtn.textContent = 'Close';
    nextBtn.classList.add('primary');
    this.setHighlight(null);
    this.i = STEPS.length - 1; // the next click finishes
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      /* fine: the tour may show again next visit */
    }
  }

  finish() {
    this.el.hidden = true;
    this.setHighlight(null);
    this.i = -1;
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      /* ignore */
    }
  }

  setHighlight(selector) {
    if (this.lit) this.lit.classList.remove('pulse');
    this.lit = selector ? document.querySelector(selector) : null;
    if (this.lit) this.lit.classList.add('pulse');
  }
}
