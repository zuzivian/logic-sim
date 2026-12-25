// A brand-new player's first eight contracts, in a fresh profile, with real
// touches on a phone and a real mouse on a desktop: every build is drawn on
// the board and shipped, and the things that got in the way are checked.
// Part of npm run test:ui
const path = require('node:path');
const { run, check, cellPos, drag, DESKTOP, PHONE, SHOTS } = require('./harness.cjs');

// Steps: [tool, ...cells to tap], or ['wire', cell, cell, ...] for one drag.
const BUILDS = {
  wire: [['wire', [0, 0], [12, 0]]],
  not: [['nand', [6, 0]], ['wire', [0, 0], [12, 0]], ['wire', [5, 0], [5, 1], [6, 1]]],
  and: [['nand', [5, 0], [7, 0]], ['wire', [0, 0], [12, 0]], ['wire', [0, 4], [5, 4], [5, 0]], ['wire', [6, 0], [6, -1], [7, -1]]],
  or: [['nand', [3, 0], [3, 4], [7, 0]], ['wire', [0, 0], [12, 0]], ['wire', [2, 0], [2, 1], [3, 1]], ['wire', [0, 4], [3, 4]], ['wire', [2, 4], [2, 3], [3, 3]], ['wire', [4, 4], [7, 4], [7, 0]]],
  'latch-build': [['or', [3, 0], [3, 4]], ['not', [5, 0], [5, 4]], ['wire', [0, 0], [11, 0]], ['wire', [0, 4], [5, 4]], ['wire', [6, 4], [6, 2], [3, 2], [3, 1]], ['wire', [8, 0], [8, 6], [3, 6], [3, 5]]],
  'not-without-not': [['xor', [6, 2]], ['source', [6, 1]], ['wire', [0, 2], [12, 2]]],
  'half-adder': [['rotate', 'and'], ['and', [1, 4]], ['xor', [3, 4]], ['wire', [1, 4], [1, 6]], ['wire', [3, 4], [3, 6]], ['wire', [-1, 0], [4, 0], [4, 1]], ['wire', [4, 3], [4, 4]], ['wire', [0, 1]], ['wire', [0, 3], [0, 4]], ['wire', [1, 2], [3, 2]], ['wire', [2, 3], [2, 4]], ['bridge', [0, 2], [4, 2]]],
  'xor-build': 'guide', // follow the guide on screen
};

// The same two orders again with their wires laid right beside each other.
const TIGHT = {
  'half-adder': [['turn', 'and', 1], ['and', [1, 4]], ['xor', [3, 4]], ['wire', [-1, 0], [4, 0], [4, 4], [3, 4]], ['wire', [1, 0], [1, 4]], ['wire', [-1, 2], [3, 2], [3, 4]], ['wire', [0, 2], [0, 4], [1, 4]], ['bridge', [1, 2]], ['wire', [1, 4], [1, 6]], ['wire', [3, 4], [3, 6]]],
  'xor-build': [['turn', 'nand', 0], ['nand', [5, 3]], ['or', [5, 5]], ['and', [7, 4]], ['wire', [0, 0], [5, 0], [5, 3]], ['wire', [3, 0], [3, 5], [5, 5]], ['wire', [0, 8], [5, 8], [5, 5]], ['wire', [2, 8], [2, 3], [5, 3]], ['bridge', [3, 3]], ['wire', [5, 3], [7, 3], [7, 4]], ['wire', [5, 5], [7, 5], [7, 4]], ['wire', [7, 4], [8, 4], [8, 10], [7, 10]]],
};

// Do what the guide on screen asks, with the tools on screen, until it's done.
async function follow(page, touch) {
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(60);
    const s = await page.evaluate(() => { const g = window.sparkloom.view.moments.guide; return g && { tool: g.tool, todo: g.todo }; });
    if (!s) return;
    await page.click(`button[data-tool="${s.tool}"]`);
    if (s.tool !== 'trace') {
      await drag(page, [s.todo[0]], { touch });
      continue;
    }
    let n = 1;
    while (n < s.todo.length && Math.abs(s.todo[n][0] - s.todo[n - 1][0]) + Math.abs(s.todo[n][1] - s.todo[n - 1][1]) === 1) n++;
    await drag(page, s.todo.slice(0, n), { touch });
  }
}

async function build(page, steps, touch) {
  if (steps === 'guide') return follow(page, touch);
  for (const [tool, ...cells] of steps) {
    if (tool === 'rotate' || tool === 'turn') {
      await page.click(`button[data-tool="${cells[0]}"]`);
      const facing = () => page.evaluate(() => window.sparkloom.app.defaults.dir);
      if (tool === 'turn') while ((await facing()) !== cells[1]) await page.click('#rotate');
      else for (let i = 0; i < (cells[1] || 1); i++) await page.click('#rotate');
      continue;
    }
    await page.click(`button[data-tool="${tool === 'wire' ? 'trace' : tool}"]`);
    if (tool === 'wire') await drag(page, cells, { touch });
    else for (const c of cells) await drag(page, [c], { touch });
    await page.waitForTimeout(40);
  }
}

async function player(open, name, opts) {
  const touch = !!opts.hasTouch;
  const { ctx, page } = await open(opts, null);
  page.setDefaultTimeout(5000);
  const say = (ok, what) => check(ok, `${name}: ${what}`);
  const field = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.fd-fields input')].map((e) => e.getBoundingClientRect().height)));
  say(field >= 32, `the founder's name fields are full height (${field}px)`);
  await page.fill('#fd-company', 'Brightfield Silicon');
  await page.fill('#fd-name', 'Sam');
  const drawn = await page.evaluate(async () => {
    document.getElementById('fd-go').click();
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); // before the once-a-second redraw
    const c = document.querySelector('#continue canvas');
    return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(Boolean);
  });
  say(drawn, 'the first card shows its picture straight away');

  const order = [];
  let small = 99, bad = [];
  for (let n = 0; n < 8; n++) {
    if (await page.isVisible('#home')) {
      if ((await page.getAttribute('#continue', 'data-next')) === 'buy') await page.click('#continue');
      await page.click('#continue');
    }
    await page.waitForTimeout(150);
    // skip the intro the way a player does: tap the card away
    const card = await page.evaluate(() => { const r = document.getElementById('level-banner').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    if (touch) await page.touchscreen.tap(...card);
    else await page.mouse.click(...card);
    await page.waitForTimeout(350);
    const id = await page.evaluate(() => window.sparkloom.app.meta.challenge);
    order.push(id);
    const at = await page.evaluate(() => {
      const s = window.sparkloom, v = s.view, pulse = document.querySelector('.guide-pulse')?.getBoundingClientRect();
      const io = [...s.grid.cells].filter(([, c]) => c.type !== 'label').map(([k]) => v.cellCenter(...k.split(',').map(Number)));
      return { cs: v.cs, seen: io.every(([x, y]) => x > 0 && x < v.w && y > 0 && y < v.h), pulse: !pulse || (pulse.left >= 0 && pulse.right <= innerWidth), tools: [...document.querySelectorAll('button[data-tool]')].filter((b) => b.hidden).map((b) => `-${b.dataset.tool}`) };
    });
    small = Math.min(small, at.cs);
    if (!at.seen) bad.push(`${id}: a toggle or lamp is off screen`);
    if (!at.pulse) bad.push(`${id}: the tool to pick is off screen`);
    if (id === 'xor-build' && !at.tools.includes('-xor')) bad.push('xor-build: the XOR it bans is still on offer');
    const missing = BUILDS[id] !== 'guide' && BUILDS[id].map(([t, c]) => (t === 'wire' ? 'trace' : t === 'rotate' ? c : t)).find((t) => at.tools.includes(`-${t}`));
    if (missing) {
      bad.push(`${id} comes before its ${missing} gate`);
      break;
    }
    await build(page, BUILDS[id], touch);
    if (n === 7) await page.screenshot({ path: path.join(SHOTS, `first-eight-${name}.png`) });
    await page.click('#ch-check');
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => {
      const b = document.getElementById('ch-next');
      const r = b.getBoundingClientRect();
      const cam = document.querySelector('.cam'), c = cam.getBoundingClientRect(), st = document.getElementById('stage').getBoundingClientRect();
      return {
        done: Object.keys(JSON.parse(localStorage.getItem('sparkloom.career.v1')).done),
        next: !b.hidden && [0.15, 0.5, 0.85].every((k) => b.contains(document.elementFromPoint(r.left + r.width * k, r.top + r.height / 2))),
        stars: (() => { const e = document.querySelector('.lb-title').getBoundingClientRect(), t = document.elementFromPoint(e.left + e.width / 2, e.top + e.height / 2); return !!t?.closest('#level-banner'); })(),
        cam: cam.hidden || c.top > st.top + st.height / 2,
        lamp: (() => { // the goal lamp isn't behind a card
          const s = window.sparkloom, r = s.view.canvas.getBoundingClientRect();
          return s.view.moments.burstGoals.every(([x, y]) => { const [a, b] = s.view.cellCenter(x, y); return document.elementFromPoint(r.left + a, r.top + b)?.id === 'board'; });
        })(),
        why: document.querySelector('.ch-details').innerText,
      };
    });
    if (!after.done.includes(id)) bad.push(`${id} did not ship: ${after.why}`);
    if (!after.next) bad.push(`${id}: Next is covered`);
    if (!after.stars) bad.push(`${id}: the stars are covered`);
    if (!after.lamp) bad.push(`${id}: a card covers the lit lamp`);
    if (!after.cam) bad.push(`${id}: the camera buttons jumped`);
    if (n === 0) await page.screenshot({ path: path.join(SHOTS, `first-shipped-${name}-fresh.png`) });
    if (!after.done.includes(id)) break;
    await page.click('#ch-next');
    await page.waitForTimeout(150);
  }
  say(order.length === 8 && !bad.length, `ships the first eight contracts, nothing in the way (${order.join(' ')}) ${bad.join('; ')}`);
  for (const [id, steps] of Object.entries(TIGHT)) {
    await page.evaluate((id) => window.sparkloom.play(id), id);
    await page.waitForTimeout(150);
    const card = await page.evaluate(() => { const r = document.getElementById('level-banner').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    if (touch) await page.touchscreen.tap(...card);
    else await page.mouse.click(...card);
    await page.waitForTimeout(350);
    await build(page, steps, touch);
    await page.screenshot({ path: path.join(SHOTS, `tight-${id}-${name}.png`) });
    await page.click('#ch-check');
    await page.waitForTimeout(100);
    const r = await page.evaluate(() => ({ ok: document.getElementById('challenge').classList.contains('solved'), why: document.querySelector('.ch-details').innerText }));
    say(r.ok, `${id} ships with its wires right beside each other ${r.why}`);
  }
  say(small >= 22, `board cells stay big enough to hit (smallest ${small.toFixed(1)}px)`);
  say(page.errors.length === 0, `no console errors ${page.errors.join(' ')}`);
  await ctx.close();
}

run(async ({ open }) => {
  await Promise.all([['desktop', DESKTOP], ['phone', PHONE]].map(([name, opts]) => player(open, name, opts)));
});
