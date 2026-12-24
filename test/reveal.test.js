import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCareer, sanitize, deliver, CONTRACTS, SHOP, buy } from '../src/core/career.js';
import { reveals, openContracts, offered, visibleShop, visibleTools, fresh, migrate } from '../src/core/reveal.js';

test('first run: one contract, one tool, nothing else', () => {
  const c = newCareer();
  assert.deepEqual([...reveals(c)], []);
  assert.deepEqual([...visibleTools(c)].filter((t) => t !== 'hand' && t !== 'erase'), ['trace']);
  assert.ok(!visibleTools(c).has('hand') && !visibleTools(c).has('nand'));
  assert.equal(visibleShop(c).length, 0);
  assert.equal(openContracts(c)[0].id, 'wire');
  assert.deepEqual(offered(c).map((k) => k.id), ['wire']);
});

test('features appear as you ship; locked things never do', () => {
  const c = newCareer();
  deliver(c, CONTRACTS[0], { parts: 0, ticks: 1, power: 0 });
  assert.ok(reveals(c).has('money'));
  assert.ok(visibleTools(c).has('nand') && visibleTools(c).has('hand'));
  assert.ok(!reveals(c).has('sandbox') && !reveals(c).has('views'));
  // every contract shown is one you can take; every shop item shown you could buy (given the money)
  for (let n = 0; n < 12; n++) {
    for (const k of openContracts(c)) assert.equal(k.needs.every((id) => c.owned.includes(id)), true, k.id);
    for (const s of visibleShop(c)) assert.ok(!c.owned.includes(s.id) && (!s.requires || c.owned.includes(s.requires)), s.id);
    const k = openContracts(c)[0];
    if (k) deliver(c, k, { parts: 99, ticks: 99, power: 9999 });
    c.money += 5000;
    for (const s of visibleShop(c)) buy(c, s.id);
  }
  assert.ok(reveals(c).has('sandbox') && reveals(c).has('views'));
  // tools are only parts you own
  const owned = new Set(['hand', 'erase', 'trace', 'switch', 'lamp', 'label', 'nand', 'ip', ...SHOP.filter((s) => c.owned.includes(s.id)).flatMap((s) => s.parts || [])]);
  for (const t of visibleTools(c)) assert.ok(owned.has(t), t);
});

test('new things get one "new!" moment', () => {
  const c = newCareer();
  assert.deepEqual(fresh(c), ['t:trace']);
  c.seen.push(...fresh(c));
  deliver(c, CONTRACTS[0], { parts: 0, ticks: 1, power: 0 });
  assert.ok(fresh(c).includes('f:money') && fresh(c).includes('t:nand'));
});

test('old saves: unlocks come from progress, no flood of "new!", no tutorial', () => {
  const old = { company: 'Old Co', founder: 'Kit', money: 900, owned: ['gates', 'bridge', 'die-m', 'xor'], done: { wire: { paid: 160, metrics: {} }, not: { paid: 140, metrics: {} }, and: { paid: 150, metrics: {} }, or: { paid: 150, metrics: {} } } };
  const c = sanitize(JSON.parse(JSON.stringify(old)));
  assert.equal(c.seen, undefined);
  assert.equal(migrate(c), true);
  assert.deepEqual(fresh(c), []);
  assert.equal(c.guided, false);
  assert.ok(reveals(c).has('sandbox') && reveals(c).has('money'));
  assert.ok(visibleTools(c).has('and'), 'owned gates show up');
  assert.equal(migrate(c), false, 'only once');
  // a brand-new save is guided
  assert.equal(sanitize(null).guided, true);
});

test('every mechanic bubble is keyed for migration, and old saves skip them', async () => {
  const { COACH_KEYS } = await import('../src/ui/coach.js');
  const { MOMENT_KEYS } = await import('../src/core/reveal.js');
  assert.deepEqual([...COACH_KEYS].sort(), [...MOMENT_KEYS].sort());
  const { sanitize } = await import('../src/core/career.js');
  const old = sanitize({ company: 'X', founder: 'Y', money: 10, owned: [], done: { wire: { paid: 100, metrics: {} } } });
  migrate(old);
  for (const k of MOMENT_KEYS) assert.ok(old.seen.includes(`m:${k}`), k);
  const fresh = sanitize(null);
  migrate(fresh);
  assert.equal(fresh.seen.some((k) => k.startsWith('m:')), false);
});

test('sandbox: the parts gallery is built only from parts you own', async () => {
  const { gallery } = await import('../src/core/examples.js');
  const { ownedParts } = await import('../src/core/career.js');
  const { Engine } = await import('../src/core/engine.js');
  const types = (g) => new Set([...g.cells.values()].map((c) => c.type));
  for (const owned of [[], ['gates'], ['bridge', 'timing'], SHOP.map((s) => s.id)]) {
    const parts = ownedParts({ owned });
    const { grid } = gallery(parts);
    for (const t of types(grid)) assert.ok(parts.includes(t), `${owned}: shows ${t}`);
    assert.ok(types(grid).has('nand') && grid.cells.size > 5);
    if (owned.includes('gates')) assert.ok(types(grid).has('and') && types(grid).has('or') && types(grid).has('not'));
    new Engine(grid).build(0);
  }
  assert.ok(!types(gallery().grid).has('nand'), 'the full board is unchanged');
});
