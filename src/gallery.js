// The gallery page: reads gallery.json (a static file next to this page),
// draws a small preview of each circuit, and links to it in the sandbox.
import { unpackBoard, dataToBoard } from './core/serialize.js';

const COLORS = {
  trace: '#3d4560', bridge: '#3d4560', bus: '#2f8f84', source: '#6ff0c0', switch: '#6ff0c0', lamp: '#ffd56b',
  display: '#ff9d5c', not: '#ff8fa3', and: '#8fb8ff', or: '#c49bff', xor: '#7fe0ff', delay: '#c9cfdf',
  clock: '#9be37a', latch: '#ffc46b', dff: '#f0a6ff', join: '#5fe0cf', split: '#5fe0cf',
};

function drawPreview(canvas, grid) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const cells = [...grid.cells].filter(([, c]) => c.type !== 'label').map(([k, c]) => [...k.split(',').map(Number), c]);
  if (!cells.length) return;
  const xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const cs = Math.min((w - 16) / (maxX - minX + 1), (h - 16) / (maxY - minY + 1));
  const ox = (w - (maxX - minX + 1) * cs) / 2, oy = (h - (maxY - minY + 1) * cs) / 2;
  for (const [x, y, c] of cells) {
    ctx.fillStyle = COLORS[c.type] || '#58607a';
    const wire = c.type === 'trace' || c.type === 'bridge' || c.type === 'bus';
    const pad = wire ? cs * 0.3 : cs * 0.12;
    ctx.fillRect(ox + (x - minX) * cs + pad, oy + (y - minY) * cs + pad, cs - pad * 2, cs - pad * 2);
  }
}

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

async function main() {
  const box = document.getElementById('gallery');
  let data;
  try {
    const res = await fetch('gallery.json', { cache: 'no-cache' });
    data = await res.json();
  } catch {
    box.append(el('p', { className: 'g-error', textContent: 'The gallery could not be loaded.' }));
    return;
  }
  for (const item of data.items || []) {
    if (typeof item.link !== 'string' || !/^#b=[A-Za-z0-9_-]+$/.test(item.link)) continue;
    const canvas = el('canvas', { ariaHidden: 'true' });
    const card = el(
      'a',
      { className: 'g-card', href: `./${item.link}`, ariaLabel: `Open ${item.title}` },
      canvas,
      el(
        'div',
        { className: 'g-body' },
        el('h2', { textContent: item.title }),
        el('p', { textContent: item.blurb }),
        el('div', { className: 'g-tags' }, ...(item.tags || []).map((t) => el('span', { textContent: t }))),
      ),
    );
    box.append(card);
    try {
      const { grid } = dataToBoard(await unpackBoard(item.link.slice(3)));
      drawPreview(canvas, grid);
    } catch {
      /* leave the preview blank */
    }
  }
}

main();

// Offline support: cache the app so it opens with no network (see sw.js).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
