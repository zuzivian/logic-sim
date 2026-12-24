// Shared by the browser tests: a static server for the repo, a Chromium page
// with a seeded save, and real mouse and touch drags aimed at board cells.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(process.env.APP_ROOT || path.join(__dirname, '../..'));
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

const DESKTOP = { viewport: { width: 1280, height: 760 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
};

async function run(body) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, r));
  const browser = await chromium.launch();
  const base = `http://localhost:${server.address().port}/`;
  // career = null opens a brand-new profile.
  const open = async (opts, career) => {
    const ctx = await browser.newContext(opts);
    if (career) {
      await ctx.addInitScript((c) => {
        if (!localStorage.getItem('sparkloom.career.v1')) localStorage.setItem('sparkloom.career.v1', c);
      }, JSON.stringify({ company: 'Test Foundry', founder: 'Robin', money: 0, owned: [], seen: [], guided: false, done: {}, ...career }));
    }
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.goto(base);
    await page.waitForTimeout(400);
    return { ctx, page };
  };
  try {
    await body({ open });
  } catch (e) {
    check(false, `crashed: ${e.stack}`);
  }
  await browser.close();
  server.close();
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
}

const cellPos = (page, x, y) =>
  page.evaluate(([x, y]) => {
    const v = window.sparkloom.view;
    const r = v.canvas.getBoundingClientRect();
    const [sx, sy] = v.cellCenter(x, y);
    return [r.left + sx, r.top + sy];
  }, [x, y]);

// Press on the first cell, visit the others and let go (unless hold). One
// pointer event per cell given, like a very fast drag. Real touches on a
// touch page. `burst` sends the moves without waiting, so the browser merges
// several into one frame, as it does for a real flick.
async function drag(page, cells, { hold = false, touch = false, burst = false } = {}) {
  const pts = [];
  for (const [x, y] of cells) pts.push(await cellPos(page, x, y));
  if (touch) {
    page.cdp ||= await page.context().newCDPSession(page);
    const send = (type, p) => page.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1], id: 1 }] : [] });
    await send('touchStart', pts[0]);
    const moves = pts.slice(1).map((p) => () => send('touchMove', p));
    if (burst) await Promise.all(moves.map((m) => m()));
    else for (const m of moves) await m();
    if (!hold) await send('touchEnd');
    return;
  }
  await page.mouse.move(...pts[0]);
  await page.mouse.down();
  if (burst) await Promise.all(pts.slice(1).map((p) => page.mouse.move(...p)));
  else for (const p of pts.slice(1)) await page.mouse.move(...p);
  if (!hold) await page.mouse.up();
}

module.exports = { run, check, cellPos, drag, DESKTOP, PHONE, SHOTS };
