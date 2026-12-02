import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exceedsDragThreshold, positionAtPointer } from '../src/sheet-drag.js';

const bounds = { left: 20, top: 100, width: 210, height: 297 };

test('resolves slot boundaries to absolute positions on the currently displayed sheet', () => {
  assert.equal(positionAtPointer(bounds, 20, 100, 1), 3);
  assert.equal(positionAtPointer(bounds, 80, 198, 1), 3);
  assert.equal(positionAtPointer(bounds, 80, 199, 1), 4);
  assert.equal(positionAtPointer(bounds, 229.9, 298, 1), 5);
});

test('rejects drops off any edge including directly past the final slot', () => {
  for (const [x, y] of [[19, 110], [230, 110], [30, 99], [30, 397]]) {
    assert.equal(positionAtPointer(bounds, x, y, 0), undefined);
  }
});

test('recognizes a drag only when the pointer has traveled at least six CSS pixels', () => {
  assert.equal(exceedsDragThreshold(3, -4), false);
  assert.equal(exceedsDragThreshold(0, -6), true);
  assert.equal(exceedsDragThreshold(-5, 5), true);
});
