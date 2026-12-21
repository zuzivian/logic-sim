import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRACTS, SHOP, CUSTOMERS, fabCost, nodeLevel, dieRect, makeIP, newCareer, buy, deliver, isOpen, missing, canBuy, ownedParts, exportCode, importCode, sanitize, metricsFor,
} from '../src/core/career.js';

test('every contract has a customer, a payout and shop needs that exist', () => {
  assert.equal(CONTRACTS.length, 33);
  for (const c of CONTRACTS) {
    assert.ok(CUSTOMERS[c.customer], c.id);
    assert.ok(c.base > 0 && c.bonus > 0, c.id);
    for (const n of c.needs) assert.ok(SHOP.some((s) => s.id === n), `${c.id}: ${n}`);
  }
  // the first contracts are open to a brand-new company (NAND only)
  const fresh = newCareer();
  assert.ok(CONTRACTS.slice(0, 4).every((c) => isOpen(fresh, c)));
  assert.deepEqual(ownedParts(fresh), ['trace', 'switch', 'lamp', 'label', 'nand']);
});

test('deliver pays the base once and each bonus once', () => {
  const c = newCareer();
  const k = CONTRACTS.find((x) => x.id === 'full-adder'); // area 4, latency 1, power 12
  let r = deliver(c, k, { parts: 9, ticks: 3, power: 40 });
  assert.equal(r.fab, Math.min(9 * 8, Math.round(k.base / 4)), 'the first run is fabricated at $8 a block on SL-90, capped at a quarter of the fee');
  assert.equal(r.paid, k.base - r.fab);
  r = deliver(c, k, { parts: 9, ticks: 3, power: 40 });
  assert.equal(r.paid, 0, 'shipping the same design again pays nothing');
  r = deliver(c, k, { parts: 4, ticks: 1, power: 40 });
  assert.equal(r.paid, 2 * k.bonus);
  r = deliver(c, k, { parts: 9, ticks: 1, power: 12 });
  assert.equal(r.paid, k.bonus, 'only the newly met power bonus');
  assert.equal(c.money, k.base + 3 * k.bonus - Math.min(72, Math.round(k.base / 4)));
  assert.deepEqual(metricsFor(k, { parts: 4, ticks: 1, power: 12 }), { area: true, latency: true, power: true });
});

test('shop: costs money, needs prerequisites, no double buys', () => {
  const c = newCareer();
  assert.equal(buy(c, 'gates'), false);
  c.money = 10000;
  assert.equal(canBuy(c, SHOP.find((s) => s.id === 'die-l')), false, 'large die needs the medium one');
  assert.equal(buy(c, 'gates'), true);
  assert.equal(buy(c, 'gates'), false);
  assert.ok(ownedParts(c).includes('and'));
  assert.equal(c.money, 10000 - SHOP.find((s) => s.id === 'gates').cost);
});

test('save codes round-trip and reject junk', () => {
  const c = newCareer();
  c.company = 'Brightfield Silicon';
  c.founder = 'Ada';
  c.money = 777;
  c.owned = ['gates'];
  deliver(c, CONTRACTS[0], { parts: 0, ticks: 1, power: 0 });
  const back = importCode(exportCode(c));
  assert.deepEqual(back, c);
  assert.throws(() => importCode('hello'));
  const odd = sanitize({ money: -5, owned: ['gates', 'warp-drive'], avatar: { hair: 99 }, done: { nope: {} } });
  assert.equal(odd.money, 0);
  assert.deepEqual(odd.owned, ['gates']);
  assert.equal(odd.avatar.hair, 0);
  assert.deepEqual(odd.done, {});
});

// A simulated player: always ships the lowest-numbered open contract, buys
// what the next locked contract needs as soon as it can afford it, and picks
// up the optional upgrades when it has comfortable spare cash.
function play(bonusesPerContract) {
  const c = newCareer();
  const log = [];
  let shipped = 0;
  for (let guard = 0; guard < 200; guard++) {
    const next = CONTRACTS.find((k) => !c.done[k.id] && isOpen(c, k));
    if (next) {
      const met = Math.min(bonusesPerContract, Object.keys(next.targets).length);
      // a typical design is about twice par in blocks; fab comes off the first payment
      const fab = Math.min(fabCost(c, next.targets.area * 2), Math.round(next.base / 4));
      c.done[next.id] = { paid: next.base + met * next.bonus, metrics: {} };
      c.money += next.base + met * next.bonus - fab;
      shipped++;
    }
    const locked = CONTRACTS.find((k) => !c.done[k.id] && !isOpen(c, k));
    let bought = true;
    while (bought) {
      bought = false;
      const want = locked ? missing(c, locked).map((id) => SHOP.find((s) => s.id === id)) : [];
      const optional = SHOP.filter((s) => !want.includes(s) && !c.owned.includes(s.id) && c.money >= s.cost * 1.5);
      for (const item of [...want, ...(want.length ? [] : optional)]) {
        if (buy(c, item.id)) {
          log.push({ id: item.id, after: shipped, needed: want.includes(item) });
          bought = true;
          break;
        }
      }
    }
    if (!next && !locked) break;
    if (!next && locked && !missing(c, locked).some((id) => canBuy(c, SHOP.find((s) => s.id === id)))) {
      return { stuck: locked.id, log, shipped, money: c.money };
    }
  }
  return { log, shipped, money: c.money };
}

test('economy: a player who never earns a bonus still finishes every contract', () => {
  const r = play(0);
  assert.equal(r.stuck, undefined, `stuck on ${r.stuck} with $${r.money} after ${r.shipped}`);
  assert.equal(r.shipped, CONTRACTS.length);
});

test('economy: a typical player unlocks something every 2–3 contracts', () => {
  const r = play(1);
  assert.equal(r.shipped, CONTRACTS.length);
  const times = r.log.map((p) => p.after);
  const gaps = times.map((t, i) => t - (times[i - 1] ?? 0));
  if (process.env.SHOWECON) console.log(r.log, gaps);
  // the first purchase comes within 3 contracts, and no dry spell is longer than 3
  assert.ok(times[0] <= 3, `first unlock after ${times[0]}`);
  for (let i = 0; i < gaps.length; i++) if (times[i] < CONTRACTS.length) assert.ok(gaps[i] <= 3, `gap of ${gaps[i]} before ${r.log[i].id}`);
  // and the shop isn't emptied in a rush: at least 7 purchases spread over the run
  assert.ok(r.log.length >= 7 && times.at(-1) >= 12, `purchases at ${times}`);
});

test('process nodes: cheaper fab, more room per die, chapter 2 customers', () => {
  const c = newCareer();
  assert.equal(nodeLevel(c), 0);
  assert.equal(fabCost(c, 10), 80);
  c.owned.push('node-45');
  assert.equal(nodeLevel(c), 1);
  assert.equal(fabCost(c, 10), 40);
  const b = { minX: 0, maxX: 9, minY: 0, maxY: 5 };
  const small = dieRect(b, 0, 0), shrunk = dieRect(b, 0, 1);
  assert.ok(shrunk.x1 - shrunk.x0 > small.x1 - small.x0, 'a finer node fits more on the same die');
  assert.ok(CONTRACTS.filter((k) => k.level.chapter === 2).every((k) => k.needs.includes('node-45')));
});

test('IP blocks: saved relative to their corner, without the customer IO', () => {
  const cells = new Map([['5,5', { type: 'switch' }], ['6,5', { type: 'trace' }], ['7,5', { type: 'nand', dir: 0 }], ['7,6', { type: 'label', text: 'x' }]]);
  const ip = makeIP('Inverter', { cells }, (c) => c.type);
  assert.deepEqual(ip.cells, [[0, 0, 'trace'], [1, 0, 'nand']]);
  assert.equal(makeIP('empty', { cells: new Map([['0,0', { type: 'lamp' }]]) }, (c) => c.type), null);
});
