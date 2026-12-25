// Browser checks from a tester's second session: banned parts are off the
// toolbar, a wire marks the pin it will reach, erasing is shown first, a tap
// aimed at a card never lands on the board, and the shipped card tells the truth.
// Part of npm run test:ui
const path = require('node:path');
const { run, check, cellPos, drag, PHONE, SHOTS } = require('./harness.cjs');

const SHORT = { viewport: { width: 1280, height: 599 } };
const ORDER = ['wire', 'not', 'and', 'or', 'latch-build', 'not-without-not', 'half-adder'];
const jobs = (n) => Object.fromEntries(ORDER.slice(0, n).map((id) => [id, { paid: 100, metrics: {} }]));
const TIPS = ['wire', 'gate', 'switch', 'lamp', 'clock', 'shop', 'ip', 'node'].map((k) => `m:${k}`);
const ALL = ['gates', 'xor', 'bridge', 'die-m'];
const part = (body) => body().catch((e) => check(false, `crashed: ${e.message.split('\n')[0]}`));

run(async ({ open }) => {
  await Promise.all([['desktop', SHORT], ['phone', PHONE]].map(async ([name, opts]) => {
    const touch = !!opts.hasTouch;
    const say = (ok, what) => check(ok, `${name}: ${what}`);
    const start = async (career, id) => {
      const o = await open(opts, { seen: TIPS, ...career });
      o.page.setDefaultTimeout(5000);
      await o.page.evaluate((id) => window.sparkloom.play(id), id);
      return o;
    };
    const land = (page) => page.evaluate(() => { document.getElementById('level-banner').hidden = true; window.sparkloom.view.skipFly?.(); });
    const release = (page) => (touch ? page.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) : page.mouse.up());
    const net = (page, id) => page.evaluate((id) => { const e = window.sparkloom.engine; e.ensureBuilt(); return e.portNet.get(id) ?? e.wires.get(id)?.net; }, id);
    const keys = (page) => page.evaluate(() => [...window.sparkloom.grid.cells].filter(([, c]) => c.type !== 'label').map(([k]) => k).sort().join(' '));
    const pixel = (page, x, y) => page.evaluate(([x, y]) => { const v = window.sparkloom.view, [a, b] = v.cellCenter(x, y); return [...v.ctx.getImageData(a * v.dpr, b * v.dpr, 1, 1).data]; }, [x, y]);

    // 1. A part the order bans isn't on the toolbar.
    await part(async () => {
      for (const [id, n, ban] of [['xor-build', 7, 'xor'], ['not-without-not', 5, 'not']]) {
        const { ctx, page } = await start({ done: jobs(n), owned: ALL }, id);
        const shown = (t) => page.isVisible(`button[data-tool="${t}"]`);
        const during = await shown(ban), other = await shown('and');
        await page.evaluate((t) => window.sparkloom.app.setTool(t), ban);
        const byKey = await page.evaluate(() => window.sparkloom.app.tool);
        await page.evaluate(() => window.sparkloom.play('half-adder'));
        say(!during && other && byKey !== ban && (await shown(ban)), `${id} leaves out the ${ban} gate, and it's back for the next order`);
        await ctx.close();
      }
    });

    // 3. The pin is marked before you let go, and it's a free one.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs(2) }, 'and');
      await land(page);
      for (const mode of ['3d', '2d']) {
        await page.evaluate((m) => { const s = window.sparkloom; s.setViewMode(m); for (const [k, c] of [...s.grid.cells]) if (['trace', 'nand'].includes(c.type)) s.grid.remove(...k.split(',').map(Number)); s.grid.set(6, 0, { type: 'nand', dir: 0 }); s.app.markDirty(); s.app.setTool('trace'); }, mode);
        await drag(page, [[0, 0], [6, 0]], { touch });
        await drag(page, [[0, 4], [1, 3], [2, 2], [4, 1], [5, 0], [6, 0]], { touch, hold: true });
        await page.waitForTimeout(80);
        const pin = await page.evaluate(() => { const v = window.sparkloom.view, l = v.stroke.links().find((l) => l.pin && String(l.to) === '6,0'); if (!l) return null; const [a, b] = [v.cellCenter(...l.from), v.cellCenter(...l.to)].reduce((p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); return { from: String(l.from), px: [...v.ctx.getImageData(a * v.dpr, (b - (v.project ? 2 : 0)) * v.dpr, 1, 1).data] }; });
        await page.screenshot({ path: path.join(SHOTS, `aim-pin-${name}-${mode}.png`) });
        await release(page);
        await page.waitForTimeout(60);
        const [a, b, ins] = [await net(page, '0,0:0'), await net(page, '0,4:0') ?? await net(page, '0,4:3'), [await net(page, '6,0:1'), await net(page, '6,0:3')]];
        say(pin && pin.px[1] > 200 && pin.px[0] < 180, `${mode}: the pin it will reach lights up while dragging (${JSON.stringify(pin)})`);
        say(a !== b && !ins.includes(a) && ins.some((n) => n !== undefined), `${mode}: B gets a pin of its own and never touches A's wire (${[a, b, ins]})`);
      }
      await ctx.close();
    });

    // 4. Erase shows what will go, keeps to wires if it starts on one, and undoes in one step.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs(1) }, 'not');
      await land(page);
      await page.evaluate(() => { const s = window.sparkloom; s.app.setTool('nand'); s.app.applyTool('nand', 6, 0, true); s.app.setTool('trace'); });
      await drag(page, [[0, 0], [6, 0]], { touch });
      await drag(page, [[6, 0], [12, 0]], { touch });
      const before = await keys(page), board = () => page.evaluate(() => JSON.stringify(window.sparkloom.app.boardData()));
      const was = await board();
      await page.evaluate(() => window.sparkloom.app.setTool('erase'));
      await drag(page, [[2, 0], [10, 0]], { touch, hold: true });
      await page.waitForTimeout(80);
      const mid = await keys(page), px = await pixel(page, 4, 0);
      await page.screenshot({ path: path.join(SHOTS, `aim-erase-${name}.png`) });
      await release(page);
      await page.waitForTimeout(60);
      const after = await keys(page);
      say(mid === before && px[0] > 180 && px[3] > 40, `an erase drag marks what will go before anything does (${px})`);
      say(after.includes('6,0') && !after.includes('4,0') && !after.includes('8,0'), `started on a wire, it takes the wire and leaves the gate (${after})`);
      await page.evaluate(() => window.sparkloom.app.undo());
      say((await board()) === was, 'one undo brings it all back');
      if (!touch) {
        await drag(page, [[2, 0], [4, 0]], { hold: true });
        await page.keyboard.press('Escape');
        await page.mouse.up();
        say((await board()) === was, 'Escape calls it off');
      }
      await ctx.close();
    });

    // 5. A tap meant for a card that is just going leaves nothing behind.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs(1), guided: true }, 'not');
      await page.evaluate(() => window.sparkloom.app.setTool('trace'));
      const p = await page.evaluate(() => { const r = document.getElementById('level-banner').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      const spot = () => page.evaluate(([x, y]) => { const v = window.sparkloom.view, r = v.canvas.getBoundingClientRect(); return v.cellAt(x - r.left, y - r.top); }, p);
      const n = (await keys(page)).length;
      await page.waitForFunction(() => { const b = document.getElementById('level-banner'); return b.hidden || Number(getComputedStyle(b).opacity) < 0.05 && b.classList.contains('going'); }, null, { polling: 5, timeout: 6000 });
      if (touch) await page.touchscreen.tap(...p);
      else await page.mouse.click(...p);
      await page.waitForTimeout(100);
      say((await keys(page)).length === n, `a tap just as the card fades places nothing at ${await spot()}`);
      await page.evaluate(() => window.sparkloom.play('wire'));
      await page.waitForTimeout(100);
      await page.evaluate(() => window.sparkloom.play('not'));
      await page.waitForTimeout(400);
      const q = await page.evaluate(() => { const r = document.getElementById('level-banner').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      if (touch) await page.touchscreen.tap(...q);
      else {
        await page.mouse.click(...q);
        await page.waitForTimeout(500);
        await page.mouse.move(q[0] + 1, q[1]); // the browser says so itself once the card is gone
      }
      await page.waitForTimeout(100);
      say((await page.evaluate(() => window.sparkloom.view.hover)) === null, 'and no ghost part shows where the card was');
      if (!touch) {
        await page.mouse.move(q[0] + 30, q[1] + 30);
        say(!!(await page.evaluate(() => window.sparkloom.view.hover)), 'until the mouse moves on');
      }
      await ctx.close();
    });

    // 6. The shipped card, HQ and the balance agree.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs(2), money: 50 }, 'and');
      await land(page);
      await page.evaluate(() => { // a working design far too big for any bonus
        const s = window.sparkloom, a = s.app;
        for (const [x, d] of [[5, 0], [7, 0]]) { a.setTool('nand'); a.defaults.dir = d; a.applyTool('nand', x, 0, true); }
        const w = (...p) => { a.setTool('trace'); a.startWire(...p[0]); p.slice(1).forEach((q) => a.wire.move(...q)); a.endStroke(); };
        w([0, 0], [12, 0]); w([0, 4], [5, 4], [5, 0]); w([6, 0], [6, -1], [7, -1]);
        a.setTool('nand');
        for (let i = 0; i < 6; i++) a.applyTool('nand', 2 + i, 6, true);
      });
      await page.click('#ch-check');
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const t = document.querySelector('.lb-title'), c = JSON.parse(localStorage.getItem('sparkloom.career.v1'));
        return { gold: t.querySelectorAll('.star:not(.none)').length, stars: t.textContent, colours: [...t.querySelectorAll('.star')].map((e) => getComputedStyle(e).color), text: document.querySelector('.lb-text').textContent, got: c.money - 50, card: document.querySelector('#challenge .chip.pay').textContent, met: Object.keys(c.done.and.metrics).length };
      });
      await page.screenshot({ path: path.join(SHOTS, `aim-shipped-${name}.png`) });
      say(r.met < 3 && r.gold === r.met && r.stars.split('★').length - 1 === r.met && new Set(r.colours).size === (r.met ? 2 : 1) && !(r.met === 0 && r.colours[0] === 'rgb(255, 181, 71)'), `gold stars on the card are the ones HQ counts (${JSON.stringify(r)})`);
      say(r.text.startsWith(`+$${r.got}`) && r.card === String(r.got), `the card, the pay chip and the balance say the same money (+${r.got})`);
      await ctx.close();
    });

    // 7. Guide squares go once their part is down; the intro card covers no toggle or lamp.
    await part(async () => {
      const { ctx, page } = await start({ done: jobs(3), guided: true }, 'or');
      await land(page);
      await page.evaluate(() => { const a = window.sparkloom.app; a.setTool('nand'); a.defaults.dir = 2; for (const p of [[3, 4], [7, 0], [3, 0]]) a.applyTool('nand', ...p, true); });
      await page.waitForTimeout(80);
      const left = await page.evaluate(() => window.sparkloom.view.moments.guide.tool);
      say(left === 'trace', `each guide square goes when its gate is placed, in any order (${left} next)`);
      await ctx.close();
      const over = [];
      const all = await open(opts, { seen: TIPS, done: jobs(7), owned: ALL });
      for (const id of [...ORDER, 'xor-build']) {
        await all.page.evaluate((id) => window.sparkloom.play(id), id);
        await all.page.waitForTimeout(30);
        const hit = await all.page.evaluate(() => {
          const s = window.sparkloom, b = document.getElementById('level-banner');
          s.view.skipFly?.();
          b.style.animation = 'none';
          const r = b.getBoundingClientRect(), c = s.view.canvas.getBoundingClientRect();
          b.style.animation = '';
          return [...s.grid.cells].filter(([, c]) => c.type === 'switch' || c.type === 'lamp').map(([k]) => k).filter((k) => { const [x, y] = s.view.cellCenter(...k.split(',').map(Number)); return x + c.left > r.left && x + c.left < r.right && y + c.top > r.top && y + c.top < r.bottom; });
        });
        if (hit.length) over.push(`${id}: ${hit}`);
      }
      say(!over.length, `no intro card covers a toggle or lamp ${over.join('; ')}`);
      say(all.page.errors.length === 0, `no console errors ${all.page.errors.join(' ')}`);
      await all.ctx.close();
    });
  }));
});
