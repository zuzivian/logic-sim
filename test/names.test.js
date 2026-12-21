import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PART_NAMES, partName, missingNames } from '../src/core/names.js';
import { TYPES } from '../src/core/engine.js';

test('every part type has a display name (no "New undefined")', () => {
  assert.deepEqual(missingNames(), []);
  for (const t of Object.keys(TYPES)) {
    assert.ok(partName(t) && !/undefined/.test(`New ${partName(t)}`), t);
  }
  assert.equal(partName('nand'), 'NAND');
  assert.equal(PART_NAMES.reg, 'Register');
});

test('unknown types still get a readable name', () => {
  assert.equal(partName('widget'), 'Widget');
  assert.equal(partName(undefined), 'Part');
});
