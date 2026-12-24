// Browser checks for HQ and the cards over the board: taps on a card stay on
// the card, HQ is solid with one coin counter, there is always a next move,
// the sandbox shows only owned parts, and a lit lamp glows.
// Part of npm run test:ui
const path = require('node:path');
const { run, check, cellPos, DESKTOP, PHONE, SHOTS } = require('./harness.cjs');

const shippedJobs = (...ids) => Object.fromEntries(ids.map((id) => [id, { paid: 100, metrics: {} }]));
const FOUR = shippedJobs('wire', 'not', 'and', 'or');
// One failing part doesn't stop the others.
const part = (body) => body().catch((e) => check(false, `crashed: ${e.message.split('\n')[0]}`));
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));

run(async ({ open }) => {
  for (const [name, opts] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    const tap = (page, x, y) => (opts.hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));

    // Tapping a card or tip over the board puts it away and does nothing else.
    for (const sel of ['#level-banner', '.coach', '#toast', '#milestone']) {
      const { ctx, page } = await open(opts, { guided: true, seen: ['f:money'] });
      await page.click('#continue');
      if (sel === '.coach') await page.waitForSelector(sel, { timeout: 8000 });
      const spot = await page.evaluate((sel) => {
        const s = window.sparkloom;
        s.view.skipFly?.();
        const el = document.querySelector(sel);
        if (sel === '#toast' || sel === '#milestone') {
          document.getElementById('level-banner').hidden = true;
          el.append('Hello there');
          el.hidden = false;
        }
        const r = el.getBoundingClientRect(), b = s.view.canvas.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        // slide the board so an empty cell of the die is right under the card
        const [cx, cy] = s.view.cellCenter(5, 2);
        s.view.ox += x - b.left - cx;
        s.view.oy += y - b.top - cy;
        s.app.setTool('trace');
        return { x, y, cell: s.view.cellAt(x - b.left, y - b.top) };
      }, sel);
      const size = () => page.evaluate(() => window.sparkloom.grid.cells.size);
      const before = await size();
      await tap(page, spot.x, spot.y);
      await page.waitForTimeout(450);
      const gone = await page.evaluate((sel) => !document.querySelector(sel)?.offsetParent && !document.querySelector(`${sel}:not([hidden])`), sel);
      check(String(spot.cell) === '5,2' && (await size()) === before && gone, `${name}: tapping ${sel} closes it and leaves the board alone (${(await size()) - before} placed, gone ${gone})`);
      await ctx.close();
    }

    // HQ is solid from its first frame, with one coin counter.
    await part(async () => {
      const { ctx, page } = await open(opts, { money: 120, done: FOUR });
      await page.evaluate(() => window.sparkloom.play('and'));
      await page.waitForTimeout(200);
      const hq = await page.evaluate(() => {
        document.getElementById('home-btn').click();
        document.getAnimations().forEach((a) => a.pause());
        const vis = (e) => e.checkVisibility({ visibilityProperty: true });
        const home = getComputedStyle(document.getElementById('home'));
        return {
          opacity: home.opacity,
          bg: home.backgroundColor,
          behind: ['.bar', '#board', '#board3d', '#challenge'].filter((s) => vis(document.querySelector(s))),
          money: ['#money', '#hud-money'].filter((s) => vis(document.querySelector(s))),
        };
      });
      check(hq.opacity === '1' && /^rgb\(/.test(hq.bg) && !hq.behind.length, `${name}: nothing shows through HQ, even while it opens (${JSON.stringify(hq)})`);
      check(hq.money.join() === '#money', `${name}: HQ shows the money once`);
      await ctx.close();
    });

    // After four contracts, broke: the big button is a purchase you can make,
    // and it leads straight to the next contract.
    await part(async () => {
      const { ctx, page } = await open(opts, { money: 40, done: FOUR });
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(SHOTS, `hq-next-buy-${name}.png`) });
      const ask = await page.textContent('#continue');
      const others = await page.evaluate(() => [...document.querySelectorAll('#shop [data-buy]')].filter((b) => b.offsetParent).length);
      check(others === 0, `${name}: nothing you can't afford competes with it (${others})`);
      await page.click('#continue');
      await page.waitForTimeout(300);
      const c = await saved(page);
      const next = await page.evaluate(() => ({ id: document.querySelector('#continue .c-demo').dataset.demo, title: document.querySelector('#continue .c-title').textContent }));
      check(c.owned.join() === 'gates' && c.money === 0 && next.id === 'latch-build', `${name}: with $40 and no contract left, one tap gets the next part and opens a contract ("${ask.trim().replace(/\s+/g, ' ')}" → ${JSON.stringify(next)})`);
      await page.click('#continue', { timeout: 3000 });
      check((await page.evaluate(() => window.sparkloom.app.meta.challenge)) === 'latch-build', `${name}: and the next tap starts it`);
      await ctx.close();
    });

    // The sandbox opens on parts you own, and lists only examples you can build.
    await part(async () => {
      const { ctx, page } = await open(opts, { done: FOUR, owned: ['gates'] });
      await page.click('#go-sandbox');
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(SHOTS, `sandbox-${name}.png`) });
      const types = await page.evaluate(() => [...new Set([...window.sparkloom.grid.cells.values()].map((c) => c.type))].sort().join());
      check(types === 'and,label,lamp,nand,not,or,switch,trace', `${name}: the sandbox gallery shows only owned parts (${types})`);
      await page.click('#board-btn');
      const examples = await page.evaluate(() => [...document.querySelectorAll('#examples button')].filter((b) => b.offsetParent).map((b) => b.textContent).join());
      check(examples === 'Parts gallery', `${name}: examples with locked parts are hidden (${examples})`);
      await ctx.close();
    });

    // AND with both inputs on: the lamp throws light well past its own body.
    await part(async () => {
      const { ctx, page } = await open(opts, { done: shippedJobs('wire', 'not'), seen: ['m:lamp'] });
      await page.evaluate(() => window.sparkloom.play('and'));
      for (const view of ['3d', '2d']) {
        const glow = await page.evaluate(async (mode) => {
          const s = window.sparkloom;
          const { GUIDES, applyGuide } = await import('/src/core/guide.js');
          s.setViewMode(mode);
          s.view.skipFly?.();
          s.view.moments.tagsUntil = 0;
          applyGuide(GUIDES.and, s.grid);
          s.app.markDirty();
          const light = async (on) => {
            for (const y of [0, 4]) s.grid.get(0, y).on = on;
            await new Promise((r) => setTimeout(r, 1500));
            const [x, y] = mode === '3d' ? s.view.project(12.5, 0.5, 0.5) : s.view.cellCenter(12, 0);
            const g = s.view.canvas.getContext('2d'), d = s.view.dpr;
            // straight up and down, away from the trace
            return [-0.72, 0.72].map((k) => {
              const p = g.getImageData(Math.round(x * d), Math.round((y + k * s.view.cs) * d), 1, 1).data;
              return (p[0] * p[3]) / 255;
            }).reduce((a, b) => a + b) / 2;
          };
          const off = await light(false);
          const on = await light(true);
          return { on, off, lit: s.engine.isLit(12, 0) };
        }, view);
        check(glow.lit && glow.on - glow.off > 60, `${name} ${view}: with A and B on, the lamp glows (${Math.round(glow.off)} → ${Math.round(glow.on)})`);
      }
      check(page.errors.length === 0, `${name}: no console errors ${page.errors.join(' ')}`);
      await ctx.close();
    });
  }
});
