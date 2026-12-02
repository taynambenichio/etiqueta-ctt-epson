import assert from 'node:assert/strict';
import test from 'node:test';
import { appendPositions, moveToPosition, positionSheetCount, resolvePositions } from '../src/placement';

test('resolves consecutive positions when no explicit placement is supplied', () => {
  assert.deepEqual(resolvePositions(4, 2), [2, 3, 4, 5]);
  assert.deepEqual(resolvePositions(0, 1), []);
});

test('keeps explicit positions aligned with the label queue across sheets', () => {
  const positions = [5, 0, 7];
  const resolved = resolvePositions(3, 2, positions);

  assert.deepEqual(resolved, [5, 0, 7]);
  assert.notEqual(resolved, positions);
  assert.equal(positionSheetCount(resolved), 3);
  assert.equal(positionSheetCount([]), 0);
});

test('rejects invalid explicit placements and placements beyond 3000 slots', () => {
  for (const positions of [[0], [1, 1], [-1, 0], [0.5, 0], [0, 3000], [NaN, 0], new Array<number>(2)]) {
    assert.throws(() => resolvePositions(2, 0, positions), /posiç/i);
  }
  assert.throws(() => resolvePositions(2999, 2), /posiç/i);
  assert.deepEqual(resolvePositions(1, 0, [2999]), [2999]);
  assert.equal(positionSheetCount([2999]), 1000);
});

test('moving an item leaves its old position available and swaps with an occupied target', () => {
  const positions = [0, 2, 5];

  assert.deepEqual(moveToPosition(positions, 0, 1), [1, 2, 5]);
  assert.deepEqual(moveToPosition(positions, 2, 0), [5, 2, 0]);
  assert.deepEqual(moveToPosition(positions, 1, 2), [0, 2, 5]);
  assert.deepEqual(positions, [0, 2, 5]);
});

test('rejects a move with a missing label or invalid destination', () => {
  assert.throws(() => moveToPosition([0, 2], 2, 1), /etiqueta/i);
  assert.throws(() => moveToPosition([0, 2], 0, 3000), /posiç/i);
});

test('appends new labels after the largest occupied position and preserves intentional gaps', () => {
  assert.deepEqual(appendPositions([5, 0, 3], 2, 0), [5, 0, 3, 6, 7]);
  assert.deepEqual(appendPositions([], 2, 2), [2, 3]);
  assert.deepEqual(appendPositions([2, 0], 0, 1), [2, 0]);
  assert.throws(() => appendPositions([2999], 1, 0), /posiç/i);
});
