// Tiny animated previews of what a contract wants, instead of a paragraph:
// toggles on the left step through their combinations and the lamps on the
// right show the answer. Memory and processor orders get a little picture.
const DEMOS = {
  wire: { ins: 1, outs: (a) => [a[0]] },
  not: { ins: 1, outs: (a) => [1 - a[0]] },
  and: { ins: 2, outs: (a) => [a[0] & a[1]] },
  or: { ins: 2, outs: (a) => [a[0] | a[1]] },
  'xor-build': { ins: 2, outs: (a) => [a[0] ^ a[1]] },
  'not-without-not': { ins: 1, outs: (a) => [1 - a[0]] },
  'half-adder': { ins: 2, outs: (a) => [a[0] ^ a[1], a[0] & a[1]] },
  'full-adder': { ins: 3, outs: (a) => [a[0] ^ a[1] ^ a[2], (a[0] & a[1]) | (a[2] & (a[0] ^ a[1]))] },
  blinker: { ins: 0, outs: (a, t) => [t % 2] },
  'latch-build': { ins: 2, seq: true, outs: (a, t, st) => ((st.q = a[0] ? 1 : a[1] ? 0 : st.q || 0), [st.q]) },
  edge: { ins: 1, seq: true, outs: (a, t, st) => { const o = a[0] && !st.p ? 1 : 0; st.p = a[0]; return [o]; } },
};
// Picture for orders without a truth table, by chapter.
const PICTURE = { 1: 'chip', 2: 'memory', 3: 'memory', 4: 'cpu', 5: 'cpu', 6: 'gpu' };

const COL = { on: '#ffb547', off: '#3a4158', body: '#232838', edge: '#3d4560', mint: '#6ff0c0', line: '#566080' };

// One frame of a contract's preview. `step` counts up over time.
export function drawDemo(canvas, contract, step, reduced = false) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 120, h = canvas.clientHeight || 44;
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const d = DEMOS[contract.id];
  if (!d) return drawPicture(g, w, h, PICTURE[contract.level.chapter] || 'chip', step, reduced);
  const n = d.ins;
  const rows = Math.max(1, 1 << n);
  const t = reduced ? rows - 1 : step;
  const row = t % rows;
  const ins = Array.from({ length: n }, (_, i) => (row >> (n - 1 - i)) & 1);
  canvas._st ||= {};
  const outs = d.outs(ins, t, canvas._st);
  const cy = (i, k) => (h / (k + 1)) * (i + 1);
  // toggles
  ins.forEach((v, i) => {
    const y = cy(i, n);
    g.fillStyle = COL.body;
    g.strokeStyle = v ? COL.mint : COL.edge;
    g.lineWidth = 1.5;
    g.beginPath();
    g.roundRect(6, y - 6, 20, 12, 6);
    g.fill();
    g.stroke();
    g.fillStyle = v ? COL.mint : '#58607a';
    g.beginPath();
    g.arc(v ? 20 : 12, y, 4, 0, Math.PI * 2);
    g.fill();
    // wire in
    g.strokeStyle = v ? COL.on : COL.line;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(28, y);
    g.lineTo(w * 0.42, h / 2);
    g.stroke();
  });
  // the "?" box in the middle: your circuit
  g.fillStyle = COL.body;
  g.strokeStyle = COL.edge;
  g.lineWidth = 1.5;
  g.beginPath();
  g.roundRect(w * 0.42, h / 2 - 11, w * 0.18, 22, 5);
  g.fill();
  g.stroke();
  g.fillStyle = '#8a90a8';
  g.font = '700 12px ui-sans-serif, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('?', w * 0.51, h / 2 + 1);
  // lamps
  outs.forEach((v, i) => {
    const y = cy(i, outs.length);
    g.strokeStyle = v ? COL.on : COL.line;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(w * 0.6, h / 2);
    g.lineTo(w - 26, y);
    g.stroke();
    if (v) {
      const r = g.createRadialGradient(w - 14, y, 2, w - 14, y, 14);
      r.addColorStop(0, 'rgba(255,213,107,0.7)');
      r.addColorStop(1, 'rgba(255,213,107,0)');
      g.fillStyle = r;
      g.fillRect(w - 28, y - 14, 28, 28);
    }
    g.fillStyle = v ? '#ffd56b' : '#2b3044';
    g.strokeStyle = COL.edge;
    g.beginPath();
    g.arc(w - 14, y, 6, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  });
  return true;
}

function drawPicture(g, w, h, kind, step, reduced) {
  const cx = w / 2, cy = h / 2, s = Math.min(w, h) * 0.38;
  g.fillStyle = COL.body;
  g.strokeStyle = COL.edge;
  g.lineWidth = 1.5;
  g.beginPath();
  g.roundRect(cx - s, cy - s, s * 2, s * 2, 4);
  g.fill();
  g.stroke();
  // pins
  g.strokeStyle = COL.line;
  for (let i = -2; i <= 2; i++) {
    const o = (i * s) / 2.6;
    for (const [x1, y1, x2, y2] of [[cx + o, cy - s, cx + o, cy - s - 5], [cx + o, cy + s, cx + o, cy + s + 5], [cx - s, cy + o, cx - s - 5, cy + o], [cx + s, cy + o, cx + s + 5, cy + o]]) {
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    }
  }
  const lit = (i) => (reduced ? i % 2 === 0 : (step + i) % 4 < 2);
  if (kind === 'memory') {
    for (let i = 0; i < 4; i++) {
      g.fillStyle = lit(i) ? COL.on : COL.off;
      g.fillRect(cx - s * 0.6, cy - s * 0.65 + i * s * 0.35, s * 1.2, s * 0.22);
    }
  } else if (kind === 'gpu') {
    for (let i = 0; i < 4; i++) {
      g.fillStyle = lit(i) ? COL.mint : COL.off;
      g.fillRect(cx - s * 0.6 + (i % 2) * s * 0.65, cy - s * 0.6 + (i >> 1) * s * 0.65, s * 0.55, s * 0.55);
    }
  } else {
    g.fillStyle = lit(0) ? COL.on : COL.off;
    g.fillRect(cx - s * 0.45, cy - s * 0.45, s * 0.9, s * 0.9);
    if (kind === 'cpu') {
      g.fillStyle = COL.body;
      g.fillRect(cx - s * 0.22, cy - s * 0.22, s * 0.44, s * 0.44);
    }
  }
  return true;
}

// Animate every preview on the page about once a second.
export function animateDemos(getContract, reduced) {
  let step = 0;
  const tick = () => {
    step++;
    for (const cv of document.querySelectorAll('canvas[data-demo]')) {
      if (!cv.isConnected || !cv.offsetParent) continue;
      const k = getContract(cv.dataset.demo);
      if (k) drawDemo(cv, k, step, reduced);
    }
  };
  tick();
  return setInterval(tick, reduced ? 4000 : 900);
}
