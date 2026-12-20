import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { swManifest } from '../scripts/sw-manifest.mjs';

const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('service worker precaches every app file, and nothing missing', () => {
  const list = [...src.match(/const PRECACHE = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const { files } = swManifest();
  assert.deepEqual(list, ['./', ...files], 'precache list is stale: run npm run sw');
});

test('service worker cache version matches the app files', () => {
  const version = src.match(/const VERSION = '([^']+)'/)[1];
  assert.equal(version, swManifest().version, 'files changed since the cache version: run npm run sw');
});
