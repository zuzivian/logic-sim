// Browser smoke test: layout on desktop and phones, real touch input, and
// share links. Needs Playwright with Chromium (not a project dependency):
//   npm run test:ui
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
// DEPLOY[path] = text appended to that file: stands in for a new deploy.
const DEPLOY = {};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  const extra = DEPLOY[url.pathname];
  if (extra) return res.end(fs.readFileSync(file, 'utf8') + extra);
  fs.createReadStream(file).pipe(res);
});

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
};

const VIEWPORTS = [
  { name: 'desktop 1280×760', opts: { viewport: { width: 1280, height: 760 } } },
  { name: 'phone 360×640', opts: { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
  { name: 'iPhone 13', opts: { ...devices['iPhone 13'] } },
  { name: 'phone landscape 844×390', opts: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
];

// Chapter 1 shipped: enough progress that HQ shows every feature. These
// saves have no `seen` list, like saves from before progressive reveal.
const DONE = Object.fromEntries(['wire', 'not', 'and', 'or', 'xor-build', 'not-without-not', 'half-adder', 'full-adder', 'adder-2', 'blinker', 'latch-build'].map((id) => [id, { paid: 100, metrics: {} }]));
const careerJSON = (extra = {}) => JSON.stringify({ company: 'Test Foundry', founder: 'Robin', money: 0, owned: [], done: DONE, ...extra });
const SHOP_ALL = ['gates', 'bridge', 'die-m', 'timing', 'memory', 'bus', 'xor', 'bench-pro', 'bench-lab', 'ip', 'node-45'];
// A returning player: intro seen, company founded, chapter 1 shipped.
const seedWith = (json) => async (ctx) =>
  ctx.addInitScript((c) => {
    localStorage.setItem('sparkloom.tour.v1', '1');
    if (!localStorage.getItem('sparkloom.career.v1')) localStorage.setItem('sparkloom.career.v1', c);
  }, json);
// the 4-bit register and counter have shipped too, so their finished examples are on offer
const SEED = seedWith(careerJSON({ owned: SHOP_ALL, done: { ...DONE, register: DONE.wire, 'counter-display': DONE.wire } }));

async function open(browser, base, opts, seed = SEED) {
  const ctx = await browser.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] });
  await seed(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  await page.goto(base);
  await page.waitForTimeout(400);
  if (await page.isVisible('#go-sandbox')) await page.click('#go-sandbox'); // most checks want the board
  return { ctx, page, errors };
}

const cellPos = (page, x, y) =>
  page.evaluate(([x, y]) => {
    const v = window.sparkloom.view;
    const r = v.canvas.getBoundingClientRect();
    const [sx, sy] = v.cellCenter(x, y);
    return [r.left + sx, r.top + sy];
  }, [x, y]);

// Real touch events through the DevTools protocol (supports several fingers).
async function touch(page, cdp, frames) {
  const types = ['touchStart', ...Array(frames.length - 2).fill('touchMove'), 'touchEnd'];
  for (let i = 0; i < frames.length; i++) {
    const points = types[i] === 'touchEnd' ? [] : frames[i].map(([x, y], id) => ({ x, y, id }));
    await cdp.send('Input.dispatchTouchEvent', { type: types[i], touchPoints: points });
    await page.waitForTimeout(i === 0 ? 30 : 16);
  }
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();

  for (const vp of VIEWPORTS) {
    const { ctx, page, errors } = await open(browser, base, vp.opts);
    const m = await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      return {
        // phones widen the layout viewport to fit overflowing content, so compare with the device width
        overflow: document.documentElement.scrollWidth > innerWidth || innerWidth > screen.width,
        bar: rect('.bar').height,
        canvas: rect('#board').height,
        dock: rect('.tools'),
        vh: innerHeight,
        vw: innerWidth,
      };
    });
    check(!m.overflow, `${vp.name}: no sideways page scroll`);
    check(m.bar <= 64, `${vp.name}: top bar is one row (${Math.round(m.bar)}px)`);
    check(m.canvas >= 180, `${vp.name}: board gets room (${Math.round(m.canvas)}px tall)`);
    check(m.dock.bottom <= m.vh + 1 && m.dock.right <= m.vw + 1, `${vp.name}: parts dock is on screen`);
    await page.click('#board-btn');
    const dlg = await page.evaluate(() => document.querySelector('dialog').getBoundingClientRect());
    check(dlg.left >= 0 && dlg.right <= m.vw && dlg.top >= 0 && dlg.bottom <= m.vh, `${vp.name}: Board dialog fits`);
    await page.keyboard.press('Escape');
    await page.click('#home-btn');
    await page.click('#continue');
    await page.waitForTimeout(200);
    const card = await page.evaluate(() => document.getElementById('challenge').getBoundingClientRect());
    check(card.height < m.canvas * 0.75, `${vp.name}: level card leaves the board visible`);
    check(errors.length === 0, `${vp.name}: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Touch input on a phone.
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[2].opts);
    const cdp = await ctx.newCDPSession(page);
    await page.click('#board-btn');
    await page.click('text=Clear board');
    await page.waitForTimeout(200);
    const count = () => page.evaluate(() => window.sparkloom.grid.cells.size);
    await page.tap('[data-tool="trace"]');
    const a = await cellPos(page, 0, 0);
    await touch(page, cdp, [[a], [a]]);
    await page.waitForTimeout(250);
    check((await count()) === 1, 'touch: a tap places one trace');
    const b = await cellPos(page, 0, 2), c = await cellPos(page, 4, 2);
    const steps = Array.from({ length: 8 }, (_, i) => [[b[0] + ((c[0] - b[0]) * i) / 7, b[1] + ((c[1] - b[1]) * i) / 7]]);
    await touch(page, cdp, [steps[0], ...steps, steps[7]]);
    await page.waitForTimeout(200);
    check((await count()) === 6, `touch: a drag paints a line (${await count()} cells)`);
    const z0 = await page.evaluate(() => window.sparkloom.view.zoom);
    const p = await cellPos(page, 2, 6), q = await cellPos(page, 3, 6);
    const pinch = Array.from({ length: 8 }, (_, i) => [[p[0] - i * 12, p[1]], [q[0] + i * 12, q[1]]]);
    await touch(page, cdp, [pinch[0], ...pinch, pinch[7]]);
    await page.waitForTimeout(200);
    const z1 = await page.evaluate(() => window.sparkloom.view.zoom);
    check(z1 > z0 * 1.2, `touch: two-finger pinch zooms (${z0.toFixed(2)} → ${z1.toFixed(2)})`);
    check((await count()) === 6, 'touch: a pinch places nothing');
    await page.evaluate(() => window.sparkloom.app.fit());
    await page.tap('[data-tool="switch"]');
    const s = await cellPos(page, 0, 4);
    await touch(page, cdp, [[s], [s]]);
    await page.waitForTimeout(200);
    await page.tap('[data-tool="hand"]');
    await touch(page, cdp, [[s], [s]]);
    await page.waitForTimeout(200);
    check(await page.evaluate(() => window.sparkloom.grid.get(0, 4).on === true), 'touch: Hand tap flips a toggle');
    check(errors.length === 0, `touch: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Share link: a running counter resumes in a fresh browser.
  {
    const { ctx, page } = await open(browser, base, VIEWPORTS[0].opts);
    await page.click('#board-btn');
    await page.click('#examples >> text=Counter on a display');
    await page.fill('#speed', '7');
    await page.dispatchEvent('#speed', 'input');
    await page.waitForTimeout(2500);
    await page.click('#step'); // pause so the state holds still
    // The counter ripples: 3 shows 2, then 0, on its way to 4. Step on until it
    // has held a value for a few ticks, and share that.
    const value = await page.evaluate(() => {
      const { engine } = window.sparkloom;
      const shown = () => engine.compAt(13, 3).value;
      for (let last = shown(), held = 0; held < 3; ) {
        engine.tick(performance.now());
        held = shown() === last ? held + 1 : 0;
        last = shown();
      }
      return shown();
    });
    await page.click('#share');
    await page.waitForTimeout(300);
    const link = await page.evaluate(() => navigator.clipboard.readText());
    check(/#b=1[A-Za-z0-9_-]+$/.test(link), `share: link made (${link.length} chars)`);
    const other = await open(browser, link, VIEWPORTS[0].opts);
    await other.page.click('#play'); // pause right away
    // It ran for a moment before the pause. So the original, run on from the
    // shared moment, must pass through exactly its state: every part's memory,
    // not just the digit.
    const snap = (p) => p.evaluate(() => JSON.stringify([...window.sparkloom.engine.snapshotState()].sort()));
    const resumed = await snap(other.page);
    const v2 = await other.page.evaluate(() => window.sparkloom.engine.compAt(13, 3).value);
    const ran = await page.evaluate((want) => {
      const { engine } = window.sparkloom;
      for (let n = 0; n <= 60; n++) {
        if (JSON.stringify([...engine.snapshotState()].sort()) === want) return n;
        engine.tick(performance.now());
      }
      return -1;
    }, resumed);
    const tps = await other.page.evaluate(() => window.sparkloom.app.tps);
    check(value > 0 && ran >= 0, `share: counter resumes from ${value} and keeps count (shows ${v2}, ${ran} ticks on)`);
    check(tps === 7, 'share: tick speed travels with the link');
    await other.ctx.close();
    await ctx.close();
  }

  // HQ: the contract board, money and shop come from the saved career.
  for (const vp of [VIEWPORTS[0], VIEWPORTS[1]]) {
    const ctx = await browser.newContext(vp.opts);
    await seedWith(careerJSON({ money: 350, earned: 350, done: { wire: { paid: 100, metrics: {} }, not: { paid: 110, metrics: {} }, and: { paid: 130, metrics: {} } } }))(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForTimeout(400);
    check((await page.textContent('#money b')) === '350' && (await page.getAttribute('#money', 'aria-label')) === 'Money: $350', `hq (${vp.name}): money from the saved career`);
    const cont = await page.textContent('#continue .c-title');
    check(/Either-sensor/.test(cont), `hq (${vp.name}): Continue offers the next open contract (${cont})`);
    const scroll = await page.evaluate(() => {
      const h = document.getElementById('home');
      return h.scrollWidth - h.clientWidth;
    });
    check(scroll <= 0, `hq (${vp.name}): no sideways scroll`);
    const hidden = await page.evaluate(() => [...document.querySelectorAll('#home button, #home .card')].filter((e) => e.offsetParent && /locked|needs/i.test(e.className + e.textContent)).length);
    check(hidden === 0, `hq (${vp.name}): nothing locked is shown (${hidden})`);
    await page.click('[data-buy="gates"]');
    await page.waitForTimeout(900); // the coin counter ticks down
    check((await page.textContent('#money b')) === '100', `hq (${vp.name}): buying the gate library costs $250`);
    await page.click('#continue');
    await page.waitForTimeout(200);
    const at = await page.evaluate(() => ({
      id: window.sparkloom.app.meta.challenge,
      andOk: !document.querySelector('button[data-tool="and"]').hidden,
      busLocked: document.querySelector('button[data-tool="bus"]').hidden,
      die: !!window.sparkloom.view.die,
    }));
    check(at.id === 'or' && at.andOk && at.busLocked && at.die && (await page.isHidden('#home')), `hq (${vp.name}): contract opens with owned parts, hides the rest, shows the die (${JSON.stringify(at)})`);
    await page.click('#home-btn');
    check(await page.isVisible('#home'), `hq (${vp.name}): the Map button returns to HQ`);
    check(errors.length === 0, `hq (${vp.name}): no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Shipping a contract pays the customer's fee, and a save code round-trips.
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts, seedWith(careerJSON({ done: {}, seen: [] })));
    await page.click('#continue'); // Signal pass-through
    await page.evaluate(() => window.sparkloom.view.skipFly?.()); // land the intro flyover first
    await page.click('button[data-tool="trace"]');
    // Dragging a trace that starts on toggle A (as the QA run did) keeps A.
    const [ax, ay] = await cellPos(page, 0, 0);
    const [bx, by] = await cellPos(page, 3, 0);
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    await page.mouse.move(bx, by, { steps: 8 });
    await page.mouse.up();
    const keptA = await page.evaluate(() => (window.sparkloom.grid.get(0, 0) || {}).type);
    check(keptA === 'switch', `contract: a trace dragged from A leaves the toggle in place (${keptA})`);
    for (let x = 1; x <= 11; x++) {
      const [px, py] = await cellPos(page, x, 0);
      await page.mouse.click(px, py);
    }
    const tools = await page.evaluate(() => [...document.querySelectorAll('button[data-tool]')].filter((b) => !b.hidden).map((b) => b.dataset.tool).join());
    check(tools === 'trace', `contract: only unlocked tools are in the toolbar (${tools})`);
    const [ox, oy] = await cellPos(page, 40, 0);
    await page.mouse.click(ox, oy);
    check(!(await page.evaluate(() => window.sparkloom.grid.get(40, 0))), 'contract: nothing can be placed off the die');
    await page.click('#ch-check');
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
    check(after.money === 160 && after.done.wire, `contract: shipping pays base + bonuses ($${after.money})`);
    check((await page.textContent('#level-banner .lb-kicker')) === 'First customer!', 'contract: the first customer gets a celebration');
    check((await page.$$('.coin-fly')).length > 0, 'contract: coins fly to the counter');
    await page.waitForTimeout(1200);
    const bal = await page.evaluate(() => ({ hud: document.querySelector('#hud-money b').textContent, hq: document.querySelector('#money b').textContent, state: JSON.parse(localStorage.getItem('sparkloom.career.v1')).money }));
    check(bal.hud === String(bal.state) && bal.hq === String(bal.state) && bal.state === 160 && (await page.isVisible('#hud-money')), `contract: the coin counters equal the balance after a payout (${JSON.stringify(bal)})`);
    check(await page.evaluate(() => !!document.querySelector('#hud-money.is-new')), 'contract: the new counter gets a "new!" reveal');
    check(errors.length === 0, `contract: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts);
    let code = '';
    page.removeAllListeners('dialog');
    page.on('dialog', async (d) => {
      if (d.type() === 'prompt') {
        code = d.defaultValue();
        await d.accept(code);
      } else await d.accept();
    });
    await page.click('#home-btn');
    await page.click('#save-code');
    check(/^SLC1\./.test(code), 'save code: export makes a code');
    check(errors.length === 0, `save code: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // First run, at desktop and phone width: found a company, and HQ shows one
  // contract and nothing else; the board shows one tool. Shipping it reveals
  // the coin counter. Screenshots go to SHOTS (default test/ui/shots).
  for (const [name, opts] of [['desktop', VIEWPORTS[0].opts], ['375', { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true }]]) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(base);
    await page.waitForTimeout(400);
    check(await page.isVisible('#founder'), `first run (${name}): asks you to found a company`);
    await page.fill('#fd-company', 'Brightfield Silicon');
    await page.fill('#fd-name', 'Sam');
    await page.click('#fd-options button[aria-label="Glasses: Round"]');
    await page.click('#fd-go');
    await page.waitForTimeout(300); // the dialog saves on its close event
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
    check(saved.company === 'Brightfield Silicon' && saved.founder === 'Sam' && saved.avatar.glasses === 1 && saved.guided === true, `first run (${name}): company, name and avatar are saved (${JSON.stringify(saved)})`);
    check((await page.textContent('#hq-company')) === 'Brightfield Silicon', `first run (${name}): HQ shows the company`);
    await page.waitForTimeout(600);
    const hq = await page.evaluate(() => {
      const shown = (sel) => [...document.querySelectorAll(sel)].some((e) => e.offsetParent !== null);
      return {
        cont: document.querySelector('#continue .c-title').textContent,
        cards: [...document.querySelectorAll('#home .card')].filter((e) => e.offsetParent).length,
        extra: ['#shop-sec', '#money', '#more-nav', '#more-contracts', '#shipped-sec', '#go-sandbox', '#daily-btn'].filter(shown),
      };
    });
    check(hq.cont === 'Signal pass-through' && hq.cards === 0 && hq.extra.length === 0, `first run (${name}): HQ shows one contract and nothing else (${JSON.stringify(hq)})`);
    await page.screenshot({ path: path.join(SHOTS, `first-hq-${name}.png`) });
    await page.click('#continue');
    await page.waitForTimeout(2600); // flyover
    const ws = await page.evaluate(() => ({
      tools: [...document.querySelectorAll('button[data-tool]')].filter((b) => !b.hidden).map((b) => b.dataset.tool).join(),
      bar: ['#share', '#board-btn', '#play', '#view-toggle', '#hud-money'].filter((s) => document.querySelector(s)?.offsetParent),
      w: window.sparkloom.view.w,
      meta: window.sparkloom.app.meta.challenge,
    }));
    check(ws.meta === 'wire' && ws.tools === 'trace' && ws.bar.length === 0 && ws.w > 100, `first run (${name}): contract 1 has one tool and a bare bar (${JSON.stringify(ws)})`);
    await page.waitForSelector('.coach', { timeout: 6000 }).catch(() => {}); // after the level banner
    const guide = await page.evaluate(() => ({ todo: window.sparkloom.view.moments.guide?.todo.length, coach: document.querySelector('.coach')?.textContent }));
    check(guide.todo === 11 && guide.coach === 'Drag from A to Q', `first run (${name}): contract 1 is guided, with a one-time tip (${JSON.stringify(guide)})`);
    await page.screenshot({ path: path.join(SHOTS, `first-contract-${name}.png`) });
    await page.evaluate(() => window.sparkloom.view.skipFly?.());
    for (let x = 1; x <= 11; x++) {
      const [px, py] = await cellPos(page, x, 0);
      await page.mouse.click(px, py);
    }
    await page.waitForTimeout(100);
    const toCheck = await page.evaluate(() => ({ todo: window.sparkloom.view.moments.guide?.todo, pulse: document.querySelector('#ch-check').classList.contains('guide-pulse') }));
    check(!toCheck.todo && toCheck.pulse, `first run (${name}): the guide moves on to Check (${JSON.stringify(toCheck)})`);
    await page.click('#ch-check');
    await page.waitForTimeout(1400);
    const won = await page.evaluate(() => ({ money: document.querySelector('#hud-money b').textContent, shown: !!document.querySelector('#hud-money').offsetParent }));
    check(won.shown && won.money === '160', `first run (${name}): shipping shows the coin counter (${JSON.stringify(won)})`);
    await page.screenshot({ path: path.join(SHOTS, `first-shipped-${name}.png`) });
    await page.click('#home-btn');
    await page.waitForTimeout(600);
    const hq2 = await page.evaluate(() => ({ cont: document.querySelector('#continue .c-title').textContent, shipped: !!document.querySelector('#shipped-sec').offsetParent, shop: !!document.querySelector('#shop-sec').offsetParent }));
    check(hq2.cont === 'Inverter chip' && hq2.shipped && !hq2.shop, `first run (${name}): HQ moves on to contract 2 (${JSON.stringify(hq2)})`);
    await page.click('#continue');
    await page.waitForSelector('.coach', { timeout: 6000 }).catch(() => {});
    const g2 = await page.evaluate(() => ({ step: window.sparkloom.view.moments.guide, pulse: document.querySelector('.guide-pulse')?.dataset.tool, coach: document.querySelector('.coach')?.textContent }));
    check(g2.step && g2.step.tool === 'nand' && g2.pulse === 'nand' && /NAND|Hand/.test(g2.coach || ''), `first run (${name}): contract 2 guides you to NAND (${JSON.stringify({ pulse: g2.pulse, coach: g2.coach })})`);
    await page.screenshot({ path: path.join(SHOTS, `guided-contract2-${name}.png`) });
    await page.click('button[data-tool="nand"]');
    const label = await page.evaluate(() => ({ insp: document.querySelector('#inspector .insp-name')?.textContent, undef: /undefined|NaN/.test(document.body.innerText) }));
    check(label.insp === 'New NAND' && !label.undef, `first run (${name}): picking NAND says "New NAND", and no "undefined" anywhere (${JSON.stringify(label)})`);
    await page.screenshot({ path: path.join(SHOTS, `second-hq-${name}.png`) });
    check(errors.length === 0, `first run (${name}): no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // A veteran's HQ, for the screenshots.
  for (const [name, opts] of [['desktop', VIEWPORTS[0].opts], ['1280×599', { viewport: { width: 1280, height: 599 } }], ['375', { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true }]]) {
    const ctx = await browser.newContext(opts);
    await seedWith(careerJSON({ money: 640, earned: 1800, owned: ['gates', 'bridge', 'die-m'] }))(ctx);
    const page = await ctx.newPage();
    await page.goto(base);
    await page.waitForTimeout(900);
    const cut = await page.evaluate(() => {
      const box = document.querySelector('#home .home-inner, #home > *')?.getBoundingClientRect() || document.getElementById('home').getBoundingClientRect();
      const out = [];
      for (const e of document.querySelectorAll('#home .card, #home .k-title, #home .c-title')) {
        if (!e.offsetParent) continue;
        const r = e.getBoundingClientRect();
        if (innerWidth > 700 && r.right > box.right + 1) out.push(`edge:${e.textContent.slice(0, 20)}`);
        if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible') out.push(`text:${e.textContent.slice(0, 20)}`);
      }
      return { out, undef: /undefined|NaN/.test(document.body.innerText) };
    });
    check(cut.out.length === 0 && !cut.undef, `veteran HQ (${name}): no card or title is cut off, no "undefined" (${JSON.stringify(cut)})`);
    await page.screenshot({ path: path.join(SHOTS, `veteran-hq-${name}.png`), fullPage: true });
    await ctx.close();
  }

  // Offline: after one visit the service worker serves the app and the gallery with no network.
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts);
    const version = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return (await caches.keys()).join(',');
    });
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForTimeout(600);
    const booted = await page.evaluate(() => !!(window.sparkloom && window.sparkloom.engine));
    check(/^sparkloom-[0-9a-f]{10}$/.test(version) && booted, `offline: app reloads with no network (${version})`);
    await page.goto(base + 'gallery.html');
    await page.waitForTimeout(600);
    const cards = await page.evaluate(() => document.querySelectorAll('#gallery > *, .gallery-card, article').length);
    check(cards > 0, `offline: gallery opens with no network (${cards} cards)`);
    await ctx.setOffline(false);
    check(errors.length === 0, 'offline: no console errors');
    await ctx.close();
  }

  // A deploy while the old version is cached: the next visit must get the new
  // files together (stale cached scripts under a new page showed locked items
  // and a frozen coin counter until a second reload).
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload(); // now controlled by the service worker, with a full cache
    await page.waitForTimeout(500);
    DEPLOY['/styles.css'] = '\n:root { --deploy-probe: 2; }\n';
    await page.reload();
    await page.waitForTimeout(500);
    const probe = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--deploy-probe').trim());
    delete DEPLOY['/styles.css'];
    check(probe === '2', `deploy: one reload after a deploy gets the new files, not the cached ones (${JSON.stringify(probe)})`);
    check(errors.length === 0, `deploy: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // An existing save, first load, no reload: everything shown is unlocked,
  // everything unlocked is shown, at HQ, in a contract and in the sandbox.
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts, seedWith(careerJSON({ money: 900, done: { wire: { paid: 100, metrics: {} }, not: { paid: 110, metrics: {} }, and: { paid: 130, metrics: {} }, or: { paid: 150, metrics: {} } } })));
    const gating = (where) => page.evaluate(async (where) => {
      const R = await import('/src/core/reveal.js');
      const C = await import('/src/core/career.js');
      const c = C.sanitize(JSON.parse(localStorage.getItem('sparkloom.career.v1')));
      const s = window.sparkloom;
      const k = s.app.meta.challenge && C.contractById(s.app.meta.challenge);
      const vis = R.visibleTools(c, k ? s.app.starterTypes || [] : []);
      const rev = R.reveals(c);
      const tools = [...document.querySelectorAll('button[data-tool]')].filter((b) => !b.hidden).map((b) => b.dataset.tool).filter((t) => !vis.has(t));
      const shown = [...document.querySelectorAll('[data-reveal]')].filter((e) => !e.hidden && !rev.has(e.dataset.reveal)).map((e) => e.dataset.reveal);
      const missing = [...document.querySelectorAll('[data-reveal]')].filter((e) => e.hidden && rev.has(e.dataset.reveal)).map((e) => e.dataset.reveal);
      const cards = [...document.querySelectorAll('#home [data-buy], #home .k-card')].filter((e) => e.offsetParent && /locked|needs/i.test(e.className)).length;
      return { where, tools, shown, missing, cards };
    }, where);
    const results = [await gating('sandbox')]; // open() lands here when the sandbox is unlocked
    await page.click('#home-btn');
    results.push(await gating('hq'));
    await page.click('#continue');
    await page.waitForTimeout(400);
    results.push(await gating('contract'));
    const bad = results.filter((r) => r.tools.length || r.shown.length || r.missing.length || r.cards);
    check(bad.length === 0, `first load: nothing locked is in view and nothing earned is missing, before any reload (${JSON.stringify(bad)})`);
    check(errors.length === 0, `first load: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Replaying the intro on a save that never bought the gate library: its
  // own parts are there, and each step completes (step 5 once wired, step 6
  // when the lamp lights).
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts, seedWith(careerJSON({ owned: [] })));
    await page.click('#home-btn');
    await page.click('#replay-intro');
    const stepText = () => page.textContent('#tour .tour-step');
    await page.click('#tour .tour-next'); // Start: empty board
    const place = async (tool, cells) => {
      await page.click(`button[data-tool="${tool}"]`);
      for (const [x, y] of cells) {
        const [px, py] = await cellPos(page, x, y);
        await page.mouse.click(px, py);
      }
      await page.waitForTimeout(1000); // the intro polls, then lingers a moment
    };
    await place('switch', [[-2, 0], [0, 2]]);
    await place('and', [[0, 0]]);
    await place('lamp', [[2, 0]]);
    check(/5 of 6/.test(await stepText()), `intro: reaches step 5 without owning gates (${await stepText()})`);
    await place('trace', [[-1, 0], [0, 1], [1, 0]]);
    check(/6 of 6/.test(await stepText()), `intro: step 5 completes once wired (${await stepText()})`);
    await place('hand', [[-2, 0], [0, 2]]);
    await page.waitForTimeout(1500);
    const lit = await page.evaluate(() => window.sparkloom.engine.isLit(2, 0));
    check(lit && /done/.test(await stepText()), `intro: completes when its lamp lights (lit ${lit}, ${await stepText()})`);
    await page.click('#tour .tour-extra'); // Keep building
    const after = await page.evaluate(() => !document.querySelector('button[data-tool="and"]').hidden);
    check(!after, 'intro: the borrowed AND tool goes away again afterwards');
    check(errors.length === 0, `intro: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // 3D framing: a contract's whole die is on screen when it opens, after a
  // quarter turn and after a free orbit, at a short laptop and a small phone.
  for (const [name, opts] of [['1280×600', { viewport: { width: 1280, height: 600 } }], ['375×667', { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true }]]) {
    const { ctx, page, errors } = await open(browser, base, opts, seedWith(careerJSON({ done: { wire: { paid: 100, metrics: {} } } })));
    await page.click('#continue'); // Inverter chip
    await page.waitForTimeout(300);
    await page.evaluate(() => window.sparkloom.view.skipFly?.());
    const framed = () => page.evaluate(() => {
      const v = window.sparkloom.view, d = v.die;
      const pts = [[d.x0, d.y0], [d.x1 + 1, d.y0], [d.x1 + 1, d.y1 + 1], [d.x0, d.y1 + 1]].map(([x, z]) => v.project(x, 0, z));
      return { ok: pts.every(([sx, sy]) => sx >= -1 && sx <= v.w + 1 && sy >= -1 && sy <= v.h + 1), pts: pts.map((p) => p.map(Math.round)), w: v.w, h: v.h };
    });
    let f = await framed();
    check(f.ok, `framing (${name}): the whole die is on screen when the contract opens (${JSON.stringify(f)})`);
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => window.sparkloom.view.snapIso(1)); // what Q does
      await page.waitForTimeout(600);
    }
    f = await framed();
    check(f.ok, `framing (${name}): still on screen after turning the camera (${JSON.stringify(f)})`);
    await page.evaluate(() => {
      const v = window.sparkloom.view;
      v.orbit(0.9, 0.5); // a steep free orbit, then let go
      v.contain();
    });
    f = await framed();
    check(f.ok, `framing (${name}): a free orbit brings the die back in (${JSON.stringify(f)})`);
    const kept = await page.evaluate(() => {
      const v = window.sparkloom.view;
      v.zoomAt(v.w / 2, v.h / 2, 2); // zoom in on purpose
      const z = v.zoom;
      v.orbit(0.3, 0);
      v.contain();
      return Math.abs(v.zoom - z) < 1e-9;
    });
    check(kept, `framing (${name}): a zoom you chose is kept after a turn`);
    await page.evaluate(() => window.sparkloom.play('wire')); // another contract
    await page.waitForTimeout(200);
    const yaw = await page.evaluate(() => (window.sparkloom.view.skipFly?.(), window.sparkloom.view.yaw));
    check(Math.abs(yaw - (await page.evaluate(() => window.sparkloom.view.home.yaw))) < 1e-6, `framing (${name}): the next contract starts from the standard angle (${yaw.toFixed(2)})`);
    check(errors.length === 0, `framing (${name}): no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Views: 3D by default, picking still lands on the right cell after the camera
  // turns, the 2D choice is remembered, and no WebGL2 means the 2D board.
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts);
    check((await page.evaluate(() => document.body.dataset.view)) === '3d', 'views: 3D block world by default');
    await page.click('#board-btn');
    await page.click('text=Clear board');
    await page.keyboard.press('q'); // turn the camera a quarter
    await page.waitForTimeout(500);
    await page.click('button[data-tool="and"]');
    const [px, py] = await cellPos(page, 3, -2);
    await page.mouse.click(px, py);
    const placed = await page.evaluate(() => (window.sparkloom.grid.get(3, -2) || {}).type);
    check(placed === 'and', `views: click places on the picked cell after turning the camera (${placed})`);
    await page.keyboard.press('v');
    check((await page.evaluate(() => document.body.dataset.view)) === '2d', 'views: V switches to the 2D board');
    await page.reload();
    await page.waitForTimeout(400);
    check((await page.evaluate(() => document.body.dataset.view)) === '2d', 'views: the 2D choice is remembered');
    check(errors.length === 0, `views: no console errors ${errors.join(' ')}`);
    await ctx.close();
    const nogl = await browser.newContext(VIEWPORTS[0].opts);
    await nogl.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type === 'webgl2' ? null : get.call(this, type, ...rest);
      };
    });
    const p2 = await nogl.newPage();
    const errs2 = [];
    p2.on('pageerror', (e) => errs2.push(String(e)));
    await p2.goto(base);
    await p2.waitForTimeout(400);
    check((await p2.evaluate(() => document.body.dataset.view)) === '2d' && errs2.length === 0, 'views: without WebGL2 the 2D board is used');
    await nogl.close();
  }

  // 3D campaign polish: a level opens with a banner, goal tags and a flyover
  // that ends on the fitted view; solving it bursts and shows the stars.
  {
    const ctx = await browser.newContext(VIEWPORTS[0].opts);
    const twoDone = seedWith(careerJSON({ done: { wire: { paid: 100, metrics: {} }, not: { paid: 110, metrics: {} } } }));
    await twoDone(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForTimeout(400);
    await page.click('#continue'); // level 3, AND
    await page.waitForTimeout(150);
    const intro = await page.evaluate(() => ({
      banner: document.querySelector('#level-banner .lb-title').textContent,
      flying: !!window.sparkloom.view.fly,
      goals: window.sparkloom.view.moments.goals.length,
    }));
    check(intro.banner === 'Two-key safety interlock' && intro.flying && intro.goals === 1, `polish: level intro banner, flyover and goal tag (${JSON.stringify(intro)})`);
    await page.waitForTimeout(3000);
    const after = await page.evaluate(() => ({ fly: window.sparkloom.view.fly, zoom: window.sparkloom.view.zoom }));
    check(!after.fly, `polish: flyover lands on the board (zoom ${after.zoom.toFixed(2)})`);
    await page.evaluate(() => {
      const { grid, app } = window.sparkloom;
      const T = { type: 'trace' };
      for (let x = 1; x <= 5; x++) grid.set(x, 0, { ...T });
      grid.set(6, 0, { type: 'and', dir: 0 });
      for (let x = 7; x <= 11; x++) grid.set(x, 0, { ...T });
      for (let x = 1; x <= 6; x++) grid.set(x, 4, { ...T });
      for (let y = 1; y <= 3; y++) grid.set(6, y, { ...T });
      app.markDirty();
    });
    await page.click('#ch-check');
    await page.waitForTimeout(100);
    const solved = await page.evaluate(() => ({
      kicker: document.querySelector('#level-banner .lb-kicker').textContent,
      stars: document.querySelector('#level-banner .lb-title').textContent,
      burst: performance.now() - window.sparkloom.view.moments.burstAt < 1000,
      sound: localStorage.getItem('sparkloom.sound.v1'),
    }));
    check(solved.kicker === 'Shipped' && solved.stars === '★★★' && solved.burst, `polish: solve moment with stars (${solved.stars})`);
    check(solved.sound === null, 'polish: sound is off by default');
    await page.click('#home-btn');
    await page.click('#sound-toggle');
    check((await page.evaluate(() => localStorage.getItem('sparkloom.sound.v1'))) === '1', 'polish: the sound toggle turns the chime on');
    check(errors.length === 0, `polish: no console errors ${errors.join(' ')}`);
    await ctx.close();
    // Reduced motion: no flyover.
    const calm = await browser.newContext({ ...VIEWPORTS[0].opts, reducedMotion: 'reduce' });
    await twoDone(calm);
    const p2 = await calm.newPage();
    await p2.goto(base);
    await p2.waitForTimeout(400);
    await p2.click('#continue');
    await p2.waitForTimeout(100);
    check(!(await p2.evaluate(() => window.sparkloom.view.fly)), 'polish: reduced motion skips the flyover');
    await calm.close();
  }

  // Process nodes and IP blocks: save a design, stamp it back in.
  {
    const ctx = await browser.newContext(VIEWPORTS[0].opts);
    await seedWith(careerJSON({ money: 5000, owned: SHOP_ALL.filter((id) => id !== 'node-45') }))(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Inverter pair' : undefined));
    await page.goto(base);
    await page.waitForTimeout(400);
    await page.click('[data-buy="node-45"]');
    const nodes = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')).owned.filter((id) => id.startsWith('node-')));
    check(nodes.join() === 'node-45' && (await page.isVisible('#milestone')), 'node: buying SL-45 moves the fab, with a celebration');
    await page.click('#go-sandbox');
    await page.evaluate(() => {
      const { grid, app } = window.sparkloom;
      grid.clear();
      grid.set(0, 0, { type: 'trace' });
      grid.set(1, 0, { type: 'nand', dir: 0 });
      grid.set(2, 0, { type: 'nand', dir: 0 });
      app.markDirty();
    });
    await page.click('#board-btn');
    await page.click('#save-ip');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')).ip);
    check(saved.length === 1 && saved[0].name === 'Inverter pair' && saved[0].cells.length === 3, 'ip: a board saves as an IP block');
    await page.keyboard.press('Escape');
    await page.click('button[data-tool="ip"]');
    await page.click('#ip-list button.primary');
    const [px, py] = await cellPos(page, 0, 4);
    await page.mouse.click(px, py);
    const stamped = await page.evaluate(() => ['0,4', '1,4', '2,4'].map((k) => (window.sparkloom.grid.cells.get(k) || {}).type).join());
    check(stamped === 'trace,nand,nand', `ip: the block stamps into the board (${stamped})`);
    check(errors.length === 0, `ip: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Memory tier: place a ROM, program it through its prompt, ship the lookup table.
  {
    const ctx = await browser.newContext(VIEWPORTS[0].opts);
    await seedWith(careerJSON({ money: 0, owned: ['rom', 'bus', 'node-45', 'node-16'] }))(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.goto(base);
    await page.waitForTimeout(400);
    await page.evaluate(() => window.sparkloom.play('lut'));
    await page.evaluate(() => window.sparkloom.view.skipFly?.());
    await page.click('button[data-tool="rom"]');
    const [px, py] = await cellPos(page, 7, 0);
    await page.mouse.click(px, py); // place
    await page.waitForTimeout(100);
    await page.mouse.click(px, py); // click it again with the ROM tool: program it
    await page.check('input[name="rom-mode"][value="hex"]');
    await page.fill('#rom-src', '0 3 6 9 C F 2 5 8 B E 1 4 7 A D');
    await page.click('#rom-ok');
    const data = await page.evaluate(() => (window.sparkloom.grid.get(7, 0) || {}).data);
    check(Array.isArray(data) && data[5] === 15 && data[15] === 13, `rom: programmed from the ROM dialog in hex (${data})`);
    await page.click('#ch-check');
    await page.waitForTimeout(200);
    const career = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
    check(!!career.done.lut && career.money > 0, `rom: the lookup table ships ($${career.money})`);
    // the assembler: a program typed as LM-8 assembly
    await page.mouse.click(px, py);
    await page.check('input[name="rom-mode"][value="asm"]');
    await page.fill('#rom-src', 'LDI 3\nloop: OUT\nJZ done\nSUB 1\nJMP loop\ndone: HALT');
    const view = await page.textContent('#rom-view');
    await page.click('#rom-ok');
    const prog = await page.evaluate(() => window.sparkloom.grid.get(7, 0).data.slice(0, 6));
    check(prog.join() === '19,160,149,81,129,133' && /JMP 1/.test(view), `asm: assembles LM-8 and shows the listing (${prog})`);
    check(errors.length === 0, `rom: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // The whole CPU: the reference LM-8 (a test fixture) dropped onto the contract ships.
  {
    const ctx = await browser.newContext(VIEWPORTS[0].opts);
    await seedWith(careerJSON({ money: 0, owned: ['registers', 'alu', 'rom', 'ram', 'bus', 'crossings', 'bridge', 'die-m', 'die-l', 'node-45', 'node-16'] }))(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForTimeout(400);
    await page.evaluate(() => window.sparkloom.play('cpu8'));
    const cells = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/lm8-cpu.json'), 'utf8'));
    await page.evaluate(async (cells) => {
      const { decodeCell } = await import('/src/core/serialize.js');
      const { grid, app, view } = window.sparkloom;
      const prog = grid.get(12, 4).data;
      for (const [x, y, code] of cells) grid.set(x, y, decodeCell(code));
      grid.get(12, 4).data = prog; // keep the customer's cartridge
      app.markDirty();
      view.skipFly?.();
    }, cells);
    const t0 = Date.now();
    await page.click('#ch-check');
    await page.waitForTimeout(300);
    const career = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
    check(!!career.done.cpu8, `cpu: the LM-8 runs the boot test and both hidden programs (checked in ${Date.now() - t0} ms)`);
    // the cartridge opens in the program viewer as LM-8 assembly
    await page.click('button[data-tool="rom"]');
    const [px, py] = await cellPos(page, 12, 4);
    await page.mouse.click(px, py);
    const listing = await page.textContent('#rom-view');
    check(/LDI 3/.test(listing) && /HALT/.test(listing), 'cpu: the cartridge reads back as LM-8 in the program viewer');
    await page.keyboard.press('Escape');
    check(errors.length === 0, `cpu: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // GPU tier: package a lane as a chip, stamp it into all four sockets, ship;
  // then a shader fills the screen.
  {
    const ctx = await browser.newContext(VIEWPORTS[0].opts);
    await seedWith(careerJSON({ money: 0, owned: ['ip', 'chips', 'registers', 'alu', 'rom', 'bus', 'node-45', 'node-16', 'node-7'] }))(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'SIMD lane' : undefined));
    await page.goto(base);
    await page.waitForTimeout(400);
    await page.click('#go-sandbox');
    await page.evaluate(async () => {
      const { GPU_SOLUTION } = await import('/src/core/chapter6.js');
      const { grid, app } = window.sparkloom;
      grid.clear();
      for (const [x, y, c] of GPU_SOLUTION.lanes4[0][2].ip.cells) grid.set(x, y, { ...c });
      app.markDirty();
    });
    await page.click('#board-btn');
    await page.click('#save-ip');
    await page.keyboard.press('Escape');
    await page.click('#home-btn');
    await page.evaluate(() => window.sparkloom.play('lanes4'));
    await page.evaluate(() => window.sparkloom.view.skipFly?.());
    await page.click('button[data-tool="ip"]');
    await page.click('#ip-list button:has-text("Chip")');
    for (let i = 0; i < 4; i++) {
      const [px, py] = await cellPos(page, 12, 4 * i);
      await page.mouse.click(px, py);
    }
    const chips = await page.evaluate(() => [0, 1, 2, 3].filter((i) => (window.sparkloom.grid.get(12, 4 * i) || {}).type === 'chip').length);
    check(chips === 4, `gpu: the lane chip stamps into all four sockets (${chips})`);
    await page.click('#ch-check');
    await page.waitForTimeout(200);
    let career = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
    check(!!career.done.lanes4, 'gpu: four lanes run one instruction across their own data and ship');
    await page.click('#home-btn');
    await page.evaluate(() => window.sparkloom.play('shade-sier'));
    await page.evaluate(async () => {
      const { GPU_SOLUTION } = await import('/src/core/chapter6.js');
      const { grid, app, view } = window.sparkloom;
      for (const [x, y, c] of GPU_SOLUTION.sier) grid.set(x, y, { ...c });
      app.markDirty();
      view.skipFly?.();
    });
    await page.click('#ch-check');
    await page.waitForTimeout(200);
    career = await page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
    check(!!career.done['shade-sier'], 'gpu: the fractal shader fills the screen and ships');
    check(errors.length === 0, `gpu: no console errors ${errors.join(' ')}`);
    await ctx.close();
  }

  // Benchmark: a 200-gate board on a mid-range phone profile (Pixel 7, CPU slowed 4x)
  // holds at least 30fps while it runs, in both views. Views lower their resolution to get there.
  for (const mode of ['3d', '2d']) {
    const { ctx, page, errors } = await open(browser, base, { ...devices['Pixel 7'] });
    await page.evaluate(async (mode) => {
      window.sparkloom.setViewMode(mode);
      const ex = await import('/src/core/examples.js');
      const ser = await import('/src/core/serialize.js');
      const { grid, meta } = ex.stressBoard();
      window.sparkloom.app.loadData(ser.boardToData(grid, meta));
      window.sparkloom.app.setSpeed(20);
    }, mode);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.waitForTimeout(4000); // let the view settle on a resolution
    const fps = await page.evaluate(() => new Promise((done) => {
      let n = 0;
      const t0 = performance.now();
      const f = () => (++n, performance.now() - t0 < 3000 ? requestAnimationFrame(f) : done(n / 3));
      requestAnimationFrame(f);
    }));
    const info = await page.evaluate(() => ({
      playing: window.sparkloom.app.playing,
      view: document.body.dataset.view,
      quality: window.sparkloom.view.quality ?? 1,
      boxes: window.sparkloom.view.n,
    }));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    check(fps >= 30 && info.playing && info.view === mode,
      `perf ${mode}: 200 gates at ${fps.toFixed(1)}fps on Pixel 7 with 4x CPU slowdown (resolution ×${info.quality}${info.boxes ? `, ${info.boxes} blocks in one draw` : ''})`);
    check(errors.length === 0, `perf ${mode}: no console errors`);
    await ctx.close();
  }

  await browser.close();
  server.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
