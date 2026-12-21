// Browser smoke test: layout on desktop and phones, real touch input, and
// share links. Needs Playwright with Chromium (not a project dependency):
//   npm run test:ui
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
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

async function open(browser, base, opts) {
  const ctx = await browser.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(() => localStorage.setItem('sparkloom.tour.v1', '1'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  await page.goto(base);
  await page.waitForTimeout(400);
  if (await page.isVisible('#home')) await page.click('#go-sandbox'); // most checks want the board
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
        overflow: document.documentElement.scrollWidth > innerWidth,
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
    await page.click('.tile >> nth=14');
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
    const steps = Array.from({ length: 8 }, (_, i) => [[b[0] + ((c[0] - b[0]) * i) / 7, b[1]]]);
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
    await page.evaluate(() => { const v = window.sparkloom.view; v.zoom = 1; v.ox = 40; v.oy = 40; });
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
    const value = await page.evaluate(() => window.sparkloom.engine.compAt(13, 3).value);
    await page.click('#share');
    await page.waitForTimeout(300);
    const link = await page.evaluate(() => navigator.clipboard.readText());
    check(/#b=1[A-Za-z0-9_-]+$/.test(link), `share: link made (${link.length} chars)`);
    const other = await open(browser, link, VIEWPORTS[0].opts);
    await other.page.click('#play'); // pause right away
    const v2 = await other.page.evaluate(() => window.sparkloom.engine.compAt(13, 3).value);
    const tps = await other.page.evaluate(() => window.sparkloom.app.tps);
    check(Math.abs(v2 - value) <= 1, `share: counter resumes at ${value} (got ${v2})`);
    check(tps === 7, 'share: tick speed travels with the link');
    await other.ctx.close();
    await ctx.close();
  }

  // Home: progress kept in localStorage drives the stars and the Continue button.
  for (const vp of [VIEWPORTS[0], VIEWPORTS[1]]) {
    const ctx = await browser.newContext(vp.opts);
    await ctx.addInitScript(() => {
      localStorage.setItem('sparkloom.tour.v1', '1');
      localStorage.setItem('sparkloom.campaign.v1', JSON.stringify(['wire', 'not', 'and']));
      localStorage.setItem('sparkloom.best.v1', JSON.stringify({ wire: { parts: 0, ticks: 1 }, not: { parts: 3, ticks: 3 }, and: { parts: 1, ticks: 2 } }));
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForTimeout(400);
    const stars = await page.textContent('#stars');
    check(stars === '6 / 75 ★', `home (${vp.name}): stars from saved progress (${stars})`);
    const cont = await page.textContent('#continue .c-title');
    check(/Level 4/.test(cont), `home (${vp.name}): Continue resumes the next unsolved level (${cont})`);
    const scroll = await page.evaluate(() => {
      const h = document.getElementById('home');
      return h.scrollWidth - h.clientWidth;
    });
    check(scroll <= 0, `home (${vp.name}): no sideways scroll`);
    await page.click('#continue');
    await page.waitForTimeout(200);
    const at = await page.evaluate(() => window.sparkloom.app.meta.challenge);
    check(at === 'or' && (await page.isHidden('#home')), `home (${vp.name}): Continue opens level 4`);
    await page.click('#home-btn');
    check(await page.isVisible('#home'), `home (${vp.name}): the Map button returns to the map`);
    check(errors.length === 0, `home (${vp.name}): no console errors`);
    await ctx.close();
  }

  // First run: the intro goes from an empty board to a working AND gate, then level 1.
  {
    const ctx = await browser.newContext(VIEWPORTS[0].opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForTimeout(400);
    const stepText = () => page.textContent('#tour .tour-step');
    check(await page.isVisible('#home'), 'home: the campaign map is the landing page');
    check(/Start playing/.test(await page.textContent('#continue')), 'home: first visit offers Start playing');
    await page.click('#continue');
    check(!(await page.isHidden('#tour')) && /1 of 6/.test(await stepText()), 'intro: starts from the map');
    const t0 = Date.now();
    await page.click('#tour .tour-next'); // Start: empty board
    check(await page.evaluate(() => window.sparkloom.grid.cells.size === 0), 'intro: starts on an empty board');
    const place = async (tool, cells) => {
      await page.click(`[data-tool="${tool}"]`);
      for (const [x, y] of cells) {
        const [px, py] = await cellPos(page, x, y);
        await page.mouse.click(px, py);
      }
      await page.waitForTimeout(1000); // the intro polls, then lingers a moment
    };
    await place('switch', [[-2, 0], [0, 2]]);
    check(/3 of 6/.test(await stepText()), 'intro: two toggles advance it');
    await place('and', [[0, 0]]);
    await place('lamp', [[2, 0]]);
    check(/5 of 6/.test(await stepText()), 'intro: gate and lamp advance it');
    await place('trace', [[-1, 0], [0, 1], [1, 0]]);
    check(/6 of 6/.test(await stepText()), 'intro: wiring an AND advances it');
    await place('hand', [[-2, 0], [0, 2]]);
    await page.waitForTimeout(1500);
    check(/done/.test(await stepText()), `intro: lamp lights, done in ${((Date.now() - t0) / 1000).toFixed(1)}s of clicking`);
    await page.click('#tour .tour-next'); // Start level 1
    await page.waitForTimeout(200);
    const meta = await page.evaluate(() => window.sparkloom.app.meta.challenge);
    check(meta === 'wire' && (await page.isHidden('#tour')), 'intro: hands off to level 1');
    check(errors.length === 0, 'intro: no console errors');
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

  // Views: 3D by default, picking still lands on the right cell after the camera
  // turns, the 2D choice is remembered, and no WebGL2 means the 2D board.
  {
    const { ctx, page, errors } = await open(browser, base, VIEWPORTS[0].opts);
    check((await page.evaluate(() => document.body.dataset.view)) === '3d', 'views: 3D block world by default');
    await page.click('#board-btn');
    await page.click('text=Clear board');
    await page.keyboard.press('q'); // turn the camera a quarter
    await page.waitForTimeout(500);
    await page.click('[data-tool="and"]');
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
    await ctx.addInitScript(() => localStorage.setItem('sparkloom.tour.v1', '1'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForTimeout(400);
    await page.click('.tile >> nth=2'); // level 3, AND
    await page.waitForTimeout(150);
    const intro = await page.evaluate(() => ({
      banner: document.querySelector('#level-banner .lb-title').textContent,
      flying: !!window.sparkloom.view.fly,
      goals: window.sparkloom.view.moments.goals.length,
    }));
    check(intro.banner === 'Both' && intro.flying && intro.goals === 1, `polish: level intro banner, flyover and goal tag (${JSON.stringify(intro)})`);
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
    check(solved.kicker === 'Solved' && solved.stars === '★★★' && solved.burst, `polish: solve moment with stars (${solved.stars})`);
    check(solved.sound === null, 'polish: sound is off by default');
    await page.click('#home-btn');
    await page.click('#sound-toggle');
    check((await page.evaluate(() => localStorage.getItem('sparkloom.sound.v1'))) === '1', 'polish: the sound toggle turns the chime on');
    check(errors.length === 0, `polish: no console errors ${errors.join(' ')}`);
    await ctx.close();
    // Reduced motion: no flyover.
    const calm = await browser.newContext({ ...VIEWPORTS[0].opts, reducedMotion: 'reduce' });
    await calm.addInitScript(() => localStorage.setItem('sparkloom.tour.v1', '1'));
    const p2 = await calm.newPage();
    await p2.goto(base);
    await p2.waitForTimeout(400);
    await p2.click('.tile >> nth=2');
    await p2.waitForTimeout(100);
    check(!(await p2.evaluate(() => window.sparkloom.view.fly)), 'polish: reduced motion skips the flyover');
    await calm.close();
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
