import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offered, visibleShop } from '../src/core/reveal.js';
import {
  CONTRACTS, SHOP, CUSTOMERS, fabCost, nodeLevel, dieRect, makeIP, newCareer, buy, deliver, isOpen, nextUnlock, nextBuy, priceOf, canBuy, ownedParts, exportCode, importCode, sanitize, metricsFor, netPaid,
} from '../src/core/career.js';
import { levelById } from '../src/core/campaign.js';

test('every contract has a customer, a payout and shop needs that exist', () => {
  assert.equal(CONTRACTS.length, 36);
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
// what opens the next locked contract as soon as it can afford it, and picks
// up the optional upgrades when it has comfortable spare cash. `helped` counts
// the times a customer had to chip in.
function play(bonusesPerContract) {
  const c = newCareer();
  const log = [];
  let shipped = 0, helped = 0;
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
    let bought = 0;
    for (;;) {
      const want = nextUnlock(c)?.items || [];
      const optional = SHOP.filter((s) => !c.owned.includes(s.id) && c.money >= s.cost * 1.5);
      const item = [...want, ...(want.length ? [] : optional)].find((s) => canBuy(c, s));
      if (!item) break;
      if (priceOf(c, item) < item.cost) helped++;
      buy(c, item.id);
      log.push({ id: item.id, after: shipped, needed: want.includes(item) });
      bought++;
    }
    if (!next && !bought) break;
  }
  return { log, shipped, helped, money: c.money };
}

test('economy: a player who never earns a bonus still finishes every contract', () => {
  const r = play(0);
  assert.equal(r.shipped, CONTRACTS.length, `stuck with $${r.money} after ${r.shipped}`);
  assert.ok(r.helped <= 3, `customers chipped in ${r.helped} times`);
});

test('economy: a typical player unlocks something every 2–3 contracts', () => {
  const r = play(1);
  assert.equal(r.shipped, CONTRACTS.length);
  assert.equal(r.helped, 0, 'pays its own way');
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

// Players who do anything the screens let them: take any offered contract with
// the worst design that passes (no bonus, highest fab bill) and buy anything on
// show. Only what HQ and the shop offer counts as a move.
function wander(c, rnd, spendthrift) {
  for (let moves = 0; moves < 200; moves++) {
    const jobs = offered(c).map((k) => () => deliver(c, k, { parts: 999, ticks: 999, power: 1e9 }));
    // least useful first: whatever doesn't open a contract, dearest first
    const needed = nextUnlock(c)?.items || [];
    const buys = visibleShop(c).filter((s) => canBuy(c, s)).sort((a, b) => needed.includes(a) - needed.includes(b) || b.cost - a.cost).map((s) => () => buy(c, s.id));
    const left = CONTRACTS.filter((k) => !c.done[k.id]);
    if (!left.length) return null;
    // the one clear next move: a contract, or a purchase you can make right now
    const next = nextBuy(c);
    if (!jobs.length && !(next && canBuy(c, next.item) && visibleShop(c).includes(next.item))) return `no next move after ${CONTRACTS.length - left.length} with $${c.money}, owning ${c.owned}`;
    assert.ok(c.money >= 0);
    const all = [...jobs, ...buys];
    (spendthrift && buys.length ? buys[0] : all[rnd(all.length)])();
  }
  return 'ran out of moves';
}
const dice = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor(seed / 65536));

test('economy: whatever you buy, and however badly you build, there is always a next move', () => {
  for (let s = 1; s <= 400; s++) {
    const roll = dice(s * 7919);
    assert.equal(wander(newCareer(), (n) => roll() % n, s % 4 === 0), null, `seed ${s}`);
  }
});

test('economy: a save that is already broke and stuck can carry on', () => {
  for (let s = 1; s <= 400; s++) {
    const roll = dice(s * 104729);
    const c = newCareer();
    for (const item of SHOP) if (roll() % 3 === 0 && (!item.requires || c.owned.includes(item.requires))) c.owned.push(item.id);
    for (const k of CONTRACTS) if (isOpen(c, k)) c.done[k.id] = { paid: k.base, metrics: {} };
    assert.equal(wander(c, (n) => roll() % n, false), null, `seed ${s}`);
  }
});

test('the first purchase is the gate library, then the guided latch', () => {
  const c = newCareer();
  for (const k of CONTRACTS.slice(0, 4)) deliver(c, k, { parts: 99, ticks: 99, power: 999 });
  assert.equal(nextBuy(c).item.id, 'gates');
  assert.ok(c.money >= 250, `a first-time player can afford it ($${c.money})`);
  buy(c, 'gates');
  assert.deepEqual(offered(c).map((k) => k.id), ['latch-build']);
});

test('the first eight contracts ramp up: each new part gets a small job first', () => {
  const c = newCareer(), path = [];
  while (Object.keys(c.done).length < 8) {
    const buyNext = nextBuy(c);
    if (buyNext) {
      path.push(`+${buyNext.item.id}`);
      buy(c, buyNext.item.id);
      continue;
    }
    const k = offered(c)[0];
    path.push(k.id);
    deliver(c, k, { parts: 99, ticks: 99, power: 999 });
  }
  assert.deepEqual(path, ['wire', 'not', 'and', 'or', '+gates', 'latch-build', '+xor', 'not-without-not', '+bridge', 'half-adder', '+die-m', 'xor-build']);
});

test('a customer chips in only when no contract is left to take, and only for the next part', () => {
  const c = newCareer();
  const gates = SHOP.find((s) => s.id === 'gates'), bench = SHOP.find((s) => s.id === 'bench-pro');
  assert.equal(priceOf(c, gates), 250, 'contracts are open: full price');
  for (const k of CONTRACTS.slice(0, 4)) c.done[k.id] = { paid: 0, metrics: {} };
  c.money = 40;
  assert.equal(priceOf(c, gates), 40);
  assert.equal(priceOf(c, bench), 400);
  c.money = 900;
  assert.equal(priceOf(c, gates), 250, 'you pay when you can');
});

test('what a contract shows as paid is what reached the balance, fab cost and all', () => {
  const c = newCareer();
  const k = CONTRACTS[1];
  const { paid, fab } = deliver(c, k, { parts: 3, ticks: 99, power: 999 });
  assert.ok(fab > 0);
  assert.equal(netPaid(c.done[k.id]), paid);
  assert.equal(netPaid(sanitize(JSON.parse(JSON.stringify(c))).done[k.id]), paid, 'after a reload');
  deliver(c, k, { parts: 0, ticks: 0, power: 0 }); // the bonuses later
  assert.equal(netPaid(c.done[k.id]), c.money);
  assert.equal(netPaid({ paid: 100, metrics: {} }), 100, 'older saves');
});

test('every level that bans parts says which', () => {
  assert.deepEqual(levelById('xor-build').check.forbid, ['xor']);
  assert.deepEqual(levelById('not-without-not').check.forbid, ['not']);
  for (const k of CONTRACTS) for (const t of k.level.check.forbid || []) {
    const g = k.level.build();
    g.set(90, 90, { type: t, dir: 0 });
    assert.ok(k.level.check(g).details.some((d) => !d.ok && /allow|There is a/.test(d.text)), `${k.id} really bans ${t}`);
  }
});
