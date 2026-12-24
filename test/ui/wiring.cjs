// Browser checks for drawing wires: nothing is replaced, no gaps, a live
// preview, wires that join only where they were drawn, exact undo. Part of npm run test:ui
const path = require('node:path');
const { run, check, cellPos, drag, DESKTOP, PHONE, SHOTS } = require('./harness.cjs');

const DONE = Object.fromEntries(['wire', 'not', 'and', 'or', 'latch-build'].map((id) => [id, { paid: 100, metrics: {} }]));
const cells = (page) => page.evaluate(() => [...window.sparkloom.grid.cells].filter(([, c]) => c.type !== 'label').map(([k, c]) => `${k}:${c.type}`).sort().join(' '));
const setup = (page, list, tool = 'trace') =>
  page.evaluate(([list, tool]) => {
    const { grid, app } = window.sparkloom;
    grid.clear();
    for (const [x, y, c] of list) grid.set(x, y, c);
    app.markDirty();
    app.fit();
    app.setTool(tool);
  }, [list, tool]);

run(async ({ open }) => {
  for (const [name, opts] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    const touch = !!opts.hasTouch;
    const { ctx, page } = await open(opts, { done: DONE });
    await page.click('#go-sandbox');
    for (const view of ['3d', '2d']) {
      const at = `${name} ${view}`;
      await page.evaluate((v) => window.sparkloom.setViewMode(v), view);
      const parts = [[0, 0, { type: 'switch', on: true }], [5, 0, { type: 'nand', dir: 0 }], [10, 0, { type: 'lamp' }], [0, 5, { type: 'switch', on: false }], [10, 5, { type: 'lamp' }]];
      await setup(page, parts);
      const before = await page.evaluate(() => JSON.stringify(window.sparkloom.app.boardData()));
      await drag(page, [[0, 0], [10, 0]], { touch, hold: true });
      await page.waitForTimeout(80);
      const mid = await cells(page);
      check(!mid.includes('trace') && (await page.evaluate(() => window.sparkloom.view.stroke?.added().length)) === 8, `${at}: the wire is previewed, not laid, while dragging`);
      await page.screenshot({ path: path.join(SHOTS, `wire-preview-${name}-${view}.png`) });
      if (touch) await page.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await page.mouse.up();
      await page.waitForTimeout(60);
      const laid = await cells(page);
      check(['0,0:switch', '5,0:nand', '10,0:lamp'].every((c) => laid.includes(c)) && laid.split('trace').length - 1 === 8, `${at}: a drag over a toggle, a gate and a lamp keeps them all (${laid})`);
      await page.evaluate(() => window.sparkloom.app.undo());
      check((await page.evaluate(() => JSON.stringify(window.sparkloom.app.boardData()))) === before, `${at}: one undo restores the board exactly`);

      await drag(page, [[1, 5], [2, 5], [4, 5], [4, 3], [4, 2], [6, 2], [9, 2], [9, 4], [9, 5]], { touch, burst: true });
      await page.waitForTimeout(60);
      const gapless = await page.evaluate(() => {
        const { engine } = window.sparkloom;
        engine.ensureBuilt();
        return engine.wires.get('1,5')?.net === engine.wires.get('9,5')?.net && ['4,5', '4,2', '9,2'].every((k) => engine.wires.has(k));
      });
      check(gapless, `${at}: a flick round three corners reaches every corner, with no gap`);

      // running right beside another wire
      await setup(page, [[0, 0, { type: 'switch' }], ...[3, 4, 5].map((x) => [x, 1, { type: 'trace' }])]);
      await drag(page, [[0, 0], [8, 0]], { touch, hold: true });
      await page.waitForTimeout(80);
      const cue = await page.evaluate(() => window.sparkloom.view.stroke?.links().map((l) => String(l.to)).join(' '));
      check(cue === '0,0', `${at}: the preview rings only the toggle it starts on, not the wire beside it (${cue})`);
      await page.screenshot({ path: path.join(SHOTS, `wire-join-${name}-${view}.png`) });
      if (touch) await page.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else {
        await page.keyboard.press('Escape');
        await page.mouse.move(...(await cellPos(page, 8, 3)));
        await page.mouse.up();
        check((await cells(page)).split('trace').length - 1 === 3, `${at}: Escape drops the drag`);
      }
      // drawn side by side, then joined on purpose
      const net = (k) => page.evaluate((k) => { const e = window.sparkloom.engine; e.ensureBuilt(); return e.wires.get(k)?.net; }, k);
      await setup(page, [[0, 0, { type: 'switch', on: true }], [0, 1, { type: 'switch' }], [0, 2, { type: 'switch', on: true }], [9, 1, { type: 'lamp' }], [9, 4, { type: 'lamp' }]]);
      for (const y of [0, 1, 2]) await drag(page, [[0, y], [8, y]], { touch });
      await page.waitForTimeout(700);
      const lanes = [await net('4,0'), await net('4,1'), await net('4,2')];
      check(new Set(lanes).size === 3 && !lanes.includes(undefined), `${at}: three wires side by side stay three wires (${lanes})`);
      await page.screenshot({ path: path.join(SHOTS, `wire-lanes-${name}-${view}.png`) });
      const gap = await page.evaluate(() => { // the wire's colour is broken between two lanes, all the way along
        const { view } = window.sparkloom;
        view.render(performance.now(), 420);
        const [a, b] = [view.cellCenter(4, 0), view.cellCenter(4, 1)];
        const gl = view.gl, c = gl ? view.glCanvas : view.canvas, k = c.width / view.w;
        const lum = (t) => {
          const x = Math.round((a[0] + (b[0] - a[0]) * t) * k), y = Math.round((a[1] + (b[1] - a[1]) * t) * k);
          if (!gl) return Math.max(...view.ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
          const px = new Uint8Array(4);
          gl.readPixels(x, c.height - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          return Math.max(...px.slice(0, 3));
        };
        return { wire: lum(0), between: Math.min(...[0.4, 0.5, 0.6].map(lum)) };
      });
      check(gap.between < 60 && gap.wire > 150, `${at}: there is a gap to see between them (${JSON.stringify(gap)})`);
      await drag(page, [[4, 1], [4, 2]], { touch });
      await page.waitForTimeout(60);
      check((await net('4,1')) === (await net('4,2')) && (await net('4,0')) !== (await net('4,1')), `${at}: dragging from one onto the other joins those two`);
      await page.evaluate(() => window.sparkloom.app.undo());
      check((await net('4,1')) !== (await net('4,2')), `${at}: and undo parts them`);
      // a part goes down once per press, even if the finger slides
      await setup(page, []);
      await page.evaluate(() => window.sparkloom.app.setTool('nand'));
      await drag(page, [[0, 0], [1, 0], [2, 0]], { touch });
      await page.waitForTimeout(60);
      check((await cells(page)).split('nand').length - 1 === 1, `${at}: sliding while placing a gate places one gate`);
    }
    check(page.errors.length === 0, `${name}: no console errors ${page.errors.join(' ')}`);
    await ctx.close();
  }
});
