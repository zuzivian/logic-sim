// Browser checks for drawing wires: nothing is replaced, no gaps, a live
// preview with join cues, exact undo. Part of npm run test:ui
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

      // joining a neighbour on the way past
      await setup(page, [[0, 0, { type: 'switch' }], ...[3, 4, 5].map((x) => [x, 1, { type: 'trace' }])]);
      await drag(page, [[0, 0], [8, 0]], { touch, hold: true });
      await page.waitForTimeout(80);
      const cue = await page.evaluate(() => window.sparkloom.view.stroke?.links().filter((l) => !l.ok).length);
      check(cue === 3, `${at}: the preview flags the wire it would join (${cue})`);
      await page.screenshot({ path: path.join(SHOTS, `wire-join-${name}-${view}.png`) });
      if (touch) await page.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else {
        await page.keyboard.press('Escape');
        await page.mouse.move(...(await cellPos(page, 8, 3)));
        await page.mouse.up();
        check((await cells(page)).split('trace').length - 1 === 3, `${at}: Escape drops the drag`);
      }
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
