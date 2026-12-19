import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGallery, GALLERY_ITEMS } from '../src/core/gallery.js';
import { unpackBoard, dataToBoard } from '../src/core/serialize.js';
import { Engine } from '../src/core/engine.js';

const file = JSON.parse(readFileSync(new URL('../gallery.json', import.meta.url), 'utf8'));

test('gallery.json is up to date with src/core/gallery.js (run npm run gallery)', async () => {
  assert.deepEqual(file, await buildGallery());
});

test('the gallery has a handful of unique, described circuits', () => {
  assert.ok(file.items.length >= 5 && file.items.length <= 12);
  assert.equal(new Set(file.items.map((i) => i.id)).size, file.items.length);
  for (const it of file.items) {
    assert.ok(it.title && it.blurb && it.tags.length, it.id);
    assert.match(it.link, /^#b=1[A-Za-z0-9_-]+$/);
    assert.ok(it.link.length < 4000, `${it.id} link is ${it.link.length} chars`);
  }
  assert.equal(file.items.length, GALLERY_ITEMS.length);
});

test('every gallery link opens as a working board', async () => {
  for (const it of file.items) {
    const { grid, meta } = dataToBoard(await unpackBoard(it.link.slice(3)));
    assert.equal(grid.cells.size, it.cells, it.id);
    assert.equal(meta.title, it.title);
    const e = new Engine(grid);
    e.build(0);
    for (let t = 0; t < 40; t++) e.tick();
  }
});

test('the blinkers really blink at four different speeds', async () => {
  const it = file.items.find((i) => i.id === 'blinkers');
  const { grid } = dataToBoard(await unpackBoard(it.link.slice(3)));
  const e = new Engine(grid);
  e.build(0);
  const changes = [0, 0, 0, 0];
  let last = [0, 0, 0, 0];
  for (let t = 0; t < 64; t++) {
    e.tick();
    const now = [0, 2, 4, 6].map((y) => (e.isLit(6, y) ? 1 : 0));
    now.forEach((v, i) => v !== last[i] && changes[i]++);
    last = now;
  }
  assert.ok(changes[0] > changes[1] && changes[1] > changes[2] && changes[2] > changes[3], changes.join(','));
});
