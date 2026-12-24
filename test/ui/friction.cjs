// Browser checks for the small things that got in a tester's way: taps that
// dismiss do only that, Rotate turns what you see it turn, parts look like what
// they are, tall blocks can be aimed at, and a company can start over.
// Part of npm run test:ui
const path = require('node:path');
const { run, check, cellPos, drag, PHONE, SHOTS } = require('./harness.cjs');

const SHORT = { viewport: { width: 1280, height: 600 } };
const jobs = (...ids) => Object.fromEntries(ids.map((id) => [id, { paid: 100, metrics: {} }]));
const SIX = jobs('wire', 'not', 'and', 'or', 'latch-build', 'not-without-not');
const TIPS = ['wire', 'gate', 'switch', 'lamp', 'clock', 'shop', 'ip', 'node'].map((k) => `m:${k}`);
const part = (body) => body().catch((e) => check(false, `crashed: ${e.message.split('\n')[0]}`));

run(async ({ open }) => {
  await Promise.all([['desktop', SHORT], ['phone', PHONE]].map(async ([name, opts]) => {
    const touch = !!opts.hasTouch;
    const say = (ok, what) => check(ok, `${name}: ${what}`);
    const tap = (page, p) => (touch ? page.touchscreen.tap(...p) : page.mouse.click(...p));
    const start = async (career, id) => {
      const o = await open(opts, { seen: TIPS, ...career });
      await o.page.evaluate((id) => {
        window.sparkloom.play(id);
        document.getElementById('level-banner').hidden = true;
      }, id);
      return o;
    };
    const land = (page) => page.evaluate(() => { window.sparkloom.view.skipFly?.(); });
    const cell = (page, k) => page.evaluate((k) => window.sparkloom.grid.cells.get(k), k);
    const count = (page) => page.evaluate(() => window.sparkloom.grid.cells.size);
    // a screen point at height h over a spot on the board
    const over = (page, x, h, y) => page.evaluate(([x, h, y]) => {
      const v = window.sparkloom.view, r = v.canvas.getBoundingClientRect(), p = v.project(x, h, y);
      return [r.left + p[0], r.top + p[1]];
    }, [x, h, y]);

    // 1. A tap that dismisses something does only that.
    await part(async () => {
      const intro = await start({ done: jobs('wire') }, 'not');
      let { page } = intro;
      await page.evaluate(() => window.sparkloom.app.setTool('trace'));
      const n = await count(page);
      const spot = await page.evaluate(() => [innerWidth / 2, innerHeight * 0.6]);
      if (await page.evaluate(() => !!window.sparkloom.view.fly)) {
        await tap(page, spot);
        await page.waitForTimeout(150);
        say((await count(page)) === n && !(await page.evaluate(() => window.sparkloom.view.fly)), 'a tap that ends the opening flight places nothing');
      } else say(false, 'the opening flight was over before the tap');
      await intro.ctx.close();
      const tip = await start({ done: jobs('wire'), seen: TIPS.filter((t) => t !== 'm:gate') }, 'not');
      ({ page } = tip);
      await land(page);
      await page.evaluate(() => window.sparkloom.app.setTool('trace'));
      await page.waitForSelector('.coach', { timeout: 8000 });
      const p = await cellPos(page, 9, 2);
      await tap(page, p);
      await page.waitForTimeout(150);
      say((await count(page)) === n && !(await page.$('.coach')), 'a tap on the board that closes a tip places nothing');
      await tap(page, p);
      await page.waitForTimeout(150);
      say((await cell(page, '9,2'))?.type === 'trace', 'and the next tap places');
      const guided = await start({ guided: true, done: {}, seen: TIPS.filter((t) => t !== 'm:wire') }, 'wire');
      await land(guided.page);
      await guided.page.waitForSelector('.coach', { timeout: 8000 });
      await tap(guided.page, await cellPos(guided.page, 1, 0));
      await guided.page.waitForTimeout(150);
      say((await cell(guided.page, '1,0'))?.type === 'trace', 'a tap on the cell the guide points at still counts');
      await guided.ctx.close();
      await page.click('#ch-more');
      await page.evaluate(() => window.sparkloom.app.undo());
      say(await page.evaluate(() => !document.getElementById('challenge').classList.contains('collapsed') && !document.querySelector('.ch-moretext').hidden), 'undo leaves the contract card open');
      await tip.ctx.close();
    });

    // 2. Rotate turns the part just placed, and says which way the next one faces.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs('wire') }, 'and');
      await land(page);
      const aim = () => page.evaluate(() => {
        const v = window.sparkloom.view, a = v.cellCenter(0, 0), turn = (el) => parseFloat(getComputedStyle(el).getPropertyValue('--aim'));
        const b = document.querySelector('button[data-tool="nand"] .aim');
        const screen = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y]) => { const c = v.cellCenter(x, y); return Math.round((Math.atan2(c[1] - a[1], c[0] - a[0]) * 180) / Math.PI); });
        return { shown: !!b?.offsetParent, button: b && screen.indexOf(turn(b)), bar: screen.indexOf(turn(document.getElementById('insp-aim') || document.body)) };
      });
      await page.click('button[data-tool="nand"]');
      await page.waitForTimeout(80);
      let a = await aim();
      say(a.shown && a.button === 0 && a.bar === 0, `the tool shows which way the next gate faces (${JSON.stringify(a)})`);
      await drag(page, [[5, 0]], { touch });
      await page.click('#rotate');
      await page.waitForTimeout(80);
      a = await aim();
      await drag(page, [[8, 0]], { touch });
      const dirs = [(await cell(page, '5,0')).dir, (await cell(page, '8,0')).dir];
      say(String(dirs) === '1,0' && a.button === 0 && a.bar === 1, `Rotate turns the gate just placed, and not the next one (${dirs}, ${JSON.stringify(a)})`);
      await page.click('button[data-tool="nand"]');
      await page.click('#rotate');
      await page.waitForTimeout(80);
      a = await aim();
      await drag(page, [[6, 3]], { touch });
      say(a.button === 1 && (await cell(page, '6,3')).dir === 1, 'picking the tool again turns the next one, and it lands as shown');
      if (!touch) {
        await page.mouse.move(...(await cellPos(page, 10, 3)));
        await page.keyboard.press('r');
        say((await cell(page, '6,3')).dir === 1 && (await page.evaluate(() => window.sparkloom.app.defaults.dir)) === 2, 'R with a ghost under the pointer turns the ghost');
      }
      await ctx.close();
    });

    // 3. A toggle fills its cell; a NOT gate has an output arrow and an input socket.
    await part(async () => {
      const { ctx, page } = await start({ done: SIX, owned: ['gates'] }, 'and');
      await land(page);
      for (const mode of ['3d', '2d']) {
        const r = await page.evaluate((mode) => {
          const s = window.sparkloom, v0 = s.setViewMode(mode), v = s.view;
          s.grid.clear();
          s.grid.set(0, 0, { type: 'switch', on: false });
          for (const [x, y] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) s.grid.set(x, y, { type: 'trace' });
          s.grid.set(5, 0, { type: 'not', dir: 0 });
          s.engine.build(0);
          Object.assign(v, { hover: null, moments: null, die: null });
          v.fit({ minX: 0, maxX: 5, minY: 0, maxY: 0 }, 1);
          v.render(performance.now(), 200);
          const at = (x, y, h) => {
            const [a, b] = v.project ? v.project(x, h, y) : [x * v.cs + v.ox, y * v.cs + v.oy];
            const g = v.gl, c = g ? v.glCanvas : v.canvas, k = c.width / v.w, px = new Uint8Array(4);
            if (!g) return [...v.ctx.getImageData(a * k, b * k, 1, 1).data].slice(0, 3);
            g.readPixels(a * k, c.height - b * k, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
            return [...px].slice(0, 3);
          };
          const mint = ([r, g, b]) => g > r * 1.25 && g > b;
          // the rim, near the corners, where no wire reaches (and, in 3D, the slider hides nothing)
          const rim = v.gl ? [[0.25, 0.945], [0.75, 0.945], [0.945, 0.75]] : [[0.06, 0.25], [0.25, 0.94], [0.94, 0.75]];
          const o = v.ctx.getImageData(...(v.project ? v.project(5.92, 0.58, 0.44) : [5.84 * v.cs + v.ox, 0.4 * v.cs + v.oy]).map((n) => n * v.dpr), 1, 1).data;
          return { rim: rim.map(([x, y]) => at(x, y, 0.22)), ok: rim.every(([x, y]) => mint(at(x, y, 0.22))), arrow: [...o] };
        }, mode);
        say(r.ok, `${mode}: a wired toggle keeps its mint rim all round (${r.rim.join(' / ')})`);
        say(r.arrow[0] > 180 && r.arrow[3] > 180, `${mode}: an arrow marks a gate's output side (${r.arrow})`);
      }
      await ctx.close();
    });

    // 4. The order's own parts survive a wide erase, and a look-alike example isn't on offer.
    await part(async () => {
      const { ctx, page } = await start({ done: SIX, owned: ['gates', 'xor', 'bridge'] }, 'half-adder');
      await land(page);
      const n = await count(page);
      await page.evaluate(() => window.sparkloom.app.setTool('erase'));
      for (let y = -1; y < 8; y++) await drag(page, [[-3, y], [6, y]], { touch });
      say((await count(page)) === n, 'a wide erase leaves every part of the order');
      const examples = () => page.evaluate(() => {
        document.getElementById('board-btn').click();
        const l = [...document.querySelectorAll('#examples button')].filter((b) => !b.hidden).map((b) => b.dataset.example);
        document.getElementById('board-dialog').close();
        return l;
      });
      say(!(await examples()).includes('half-adder'), 'a finished Half adder is not offered while that contract is open');
      await ctx.close();
      const later = await start({ done: { ...SIX, ...jobs('half-adder') }, owned: ['gates', 'xor', 'bridge'] }, 'half-adder');
      const l = await later.page.evaluate(() => { document.getElementById('board-btn').click(); return [...document.querySelectorAll('#examples button')].filter((b) => !b.hidden).map((b) => b.dataset.example); });
      say(l.includes('half-adder'), 'and it is once you have shipped one');
      await later.ctx.close();
    });

    // 5. Just left of a gate on the back row of the die is still on the die.
    await part(async () => {
      const { ctx, page } = await start({ done: SIX, owned: ['gates', 'xor', 'bridge'] }, 'half-adder');
      await land(page);
      const [x, y] = await page.evaluate(() => { const { app, grid } = window.sparkloom, d = app.die; grid.set(2, d.y0, { type: 'and', dir: 0 }); app.markDirty(); app.setTool('bridge'); return [2, d.y0]; });
      await page.evaluate(([x, y]) => { const v = window.sparkloom.view, c = v.cellCenter(x, y); v.ox += v.w / 2 - c[0]; v.oy += v.h * 0.6 - c[1]; }, [x, y]);
      await page.waitForTimeout(80);
      await tap(page, await over(page, x - 0.06, 0.5, y + 0.4));
      await page.waitForTimeout(100);
      const r = await page.evaluate(() => ({ at: [...window.sparkloom.grid.cells].filter(([, c]) => c.type === 'bridge').map(([k]) => k).join(' '), toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent }));
      say(r.at === `${x - 1},${y}` && !r.toast, `a bridge goes just left of a gate at the edge of the die (${JSON.stringify(r)})`);
      await ctx.close();
    });

    // 6. A wire dragged to the top of the lamp's block reaches the lamp.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs('and') }, 'wire');
      await land(page);
      await page.evaluate(() => { const s = window.sparkloom; s.app.setTool('trace'); s.app.interact(0, 0); });
      const from = await over(page, 0.5, 0.05, 0.5), to = await over(page, 12.5, 0.66, 0.5);
      const steps = Array.from({ length: 24 }, (_, i) => from.map((v, k) => v + ((to[k] - v) * (i + 1)) / 24));
      if (touch) {
        const cdp = await page.context().newCDPSession(page);
        const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1], id: 1 }] : [] });
        await send('touchStart', from);
        for (const p of steps) await send('touchMove', p);
        await send('touchEnd');
      } else {
        await page.mouse.move(...from);
        await page.mouse.down();
        for (const p of steps) await page.mouse.move(...p);
        await page.mouse.up();
      }
      await page.waitForTimeout(900);
      const r = await page.evaluate(() => { const s = window.sparkloom, c = s.engine.comps.get('12,0'); return { lit: c.lit, glow: s.view.lampGlow(c, performance.now(), 200), net: s.engine.isLit(12, 0) }; });
      say(r.lit === 1 && r.glow === 1, `a live wire dragged to the lamp you see lights it (${JSON.stringify(r)})`);
      await page.screenshot({ path: path.join(SHOTS, `friction-lamp-${name}.png`) });
      const hidden = await page.evaluate(() => { // blocks on every side never hide a cell's middle
        const { view: v, grid } = window.sparkloom, bad = [];
        for (const type of ['nand', 'lamp', 'switch', 'source', 'display', 'const']) {
          for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) if (x !== 1 || y !== 1) grid.set(4 + x, 1 + y, { type, dir: 0 }); else grid.remove(4 + x, 1 + y);
          if (v.pick(...v.cellCenter(5, 2))) bad.push(type);
        }
        return bad;
      });
      say(!hidden.length, `a cell with blocks all round can still be pressed ${hidden}`);
      await ctx.close();
    });

    // 7. Start over: asked for twice, save code first.
    await part(async () => {
      const { ctx, page } = await open(opts, { seen: TIPS, money: 340, done: SIX, owned: ['gates', 'xor'] });
      await page.evaluate(() => localStorage.setItem('sparkloom.best.v1', '{"wire":{"parts":0}}'));
      page.setDefaultTimeout(4000);
      await page.click('#edit-founder');
      const save = () => page.evaluate(() => JSON.parse(localStorage.getItem('sparkloom.career.v1')));
      await page.click('#fd-reset');
      const code = await page.inputValue('#fd-code');
      say(/^SLC1\./.test(code) && (await save()).money === 340 && (await page.isVisible('#fd-copy')) && !(await page.isVisible('#fd-go')), 'Start over first shows the save code, and erases nothing');
      await page.screenshot({ path: path.join(SHOTS, `friction-startover-${name}.png`) });
      await page.click('#fd-keep');
      say((await save()).company === 'Test Foundry' && (await page.isVisible('#fd-go')), 'Keep my company goes back');
      await page.click('#fd-reset');
      await page.click('#fd-wipe');
      await page.waitForTimeout(100);
      const c = await save();
      say(!c.company && !c.money && !Object.keys(c.done).length && !c.owned.length && c.guided && !(await page.evaluate(() => localStorage.getItem('sparkloom.best.v1'))), 'erasing leaves a brand-new company');
      say((await page.textContent('#fd-title')) === 'Found your chip company' && !(await page.isVisible('#fd-reset')), 'and asks you to found one');
      await page.fill('#fd-company', 'Second Try');
      await page.fill('#fd-name', 'Sam');
      await page.click('#fd-go');
      await page.waitForTimeout(150);
      say((await page.textContent('#continue .c-title')) === 'Signal pass-through' && (await save()).company === 'Second Try', 'then starts at the first contract');
      await page.reload();
      await page.waitForTimeout(300);
      say((await page.textContent('#hq-company')) === 'Second Try', 'and stays that way after a reload');
      const back = await page.evaluate(async (code) => (await import('./src/core/career.js')).importCode(code), code);
      say(back.money === 340 && back.company === 'Test Foundry', 'the save code still brings the old one back');
      say(page.errors.length === 0, `no console errors ${page.errors.join(' ')}`);
      await ctx.close();
    });
  }));
});
