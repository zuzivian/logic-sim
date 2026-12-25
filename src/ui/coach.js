// One-time "here's how this works" bubbles, one per mechanic, shown the first
// time its control is on screen. Each points at the control for a few seconds
// and goes on any tap. A tap on the bubble itself only closes it.

export const COACH = [
  { key: 'wire', sel: 'button[data-tool="trace"]', text: 'Drag from A to Q', when: (app) => app.meta?.challenge === 'wire' },
  { key: 'gate', sel: 'button[data-tool="nand"]', text: 'NAND: off when both on' },
  { key: 'switch', sel: 'button[data-tool="hand"]', text: 'Hand: tap toggles to flip' },
  { key: 'lamp', sel: 'button[data-tool="lamp"]', text: 'Lamps glow when powered' },
  { key: 'clock', sel: 'button[data-tool="clock"]', text: 'Clocks blink on a beat' },
  { key: 'shop', sel: '#shop-sec', text: 'Buy parts, unlock contracts' },
  { key: 'ip', sel: 'button[data-tool="ip"]', text: 'Stamp your saved blocks' },
  { key: 'node', sel: '[data-buy^="node-"]', text: 'Finer node: more room' },
];
export const COACH_KEYS = COACH.map((c) => c.key);

const onScreen = (el) => {
  if (!el || el.hidden || !el.offsetParent) return false;
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth)) return false;
  // and not covered (by HQ, a dialog or a banner)
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!top && (el.contains(top) || top.contains(el));
};

export function createCoach({ app, seen, markSeen, ms = 4500 }) {
  let bubble = null, timer = 0, retry = 0;
  const close = (e) => {
    if (!bubble) return;
    if (e?.type === 'pointerdown') e.dismissed = true; // the board reads this (input.js)
    const b = bubble;
    if (!e || b.contains(e.target)) {
      b.classList.add('going'); // keep the rest of this tap, or one that just missed it, off what's below
      setTimeout(() => b.remove(), 300);
    } else b.remove();
    bubble = null;
    clearTimeout(timer);
    setTimeout(check, 400); // the next mechanic in line, if any
  };
  addEventListener('pointerdown', close, true);
  addEventListener('keydown', close, true);

  function show(el, entry) {
    bubble = document.createElement('div');
    bubble.className = 'coach';
    bubble.setAttribute('role', 'status');
    bubble.textContent = entry.text;
    document.body.append(bubble);
    const r = el.getBoundingClientRect(), b = bubble.getBoundingClientRect();
    // beside the control if there's room, else above it
    let x = r.right + 12, y = r.top + r.height / 2 - b.height / 2, side = 'right';
    if (x + b.width > innerWidth - 8 || r.top > innerHeight * 0.6) {
      x = Math.min(innerWidth - b.width - 8, Math.max(8, r.left + r.width / 2 - b.width / 2));
      y = r.top - b.height - 12;
      side = 'top';
      if (y < 8) { y = r.bottom + 12; side = 'bottom'; }
    }
    bubble.style.left = `${Math.round(x)}px`;
    bubble.style.top = `${Math.round(Math.max(8, y))}px`;
    bubble.dataset.side = side;
    bubble.style.setProperty('--ax', `${Math.round(r.left + r.width / 2 - x)}px`);
    timer = setTimeout(() => close(), ms);
  }

  // A beat later, so a banner opening right now goes first.
  function check() {
    clearTimeout(retry);
    retry = setTimeout(look, 60);
  }
  function look() {
    if (bubble) return;
    // wait for dialogs and the level banner to clear first
    if (document.querySelector('dialog[open]') || document.getElementById('level-banner')?.offsetParent) {
      clearTimeout(retry);
      retry = setTimeout(look, 700);
      return;
    }
    for (const entry of COACH) {
      if (seen(`m:${entry.key}`)) continue;
      if (entry.when && !entry.when(app)) continue;
      const el = document.querySelector(entry.sel);
      if (!onScreen(el)) continue;
      markSeen(`m:${entry.key}`);
      show(el, entry);
      return;
    }
  }
  return { check, close, get open() { return !!bubble; } };
}
