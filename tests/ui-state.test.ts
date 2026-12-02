import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUniqueLabels, appendQueue, editQueue, validOffset } from '../src/ui-state.js';
import type { LabelItem } from '../src/types.js';

const label = (id: string, trackingCode: string): LabelItem => ({
  id, trackingCode, fileName: 'etiquetas.pdf', pageIndex: 0,
  sourceBytes: new Uint8Array(),
});

test('preserves the first label per code across existing and newly imported labels', () => {
  const first = label('1', 'AA123456789PT');
  const duplicate = label('2', first.trackingCode);
  const second = label('3', 'AB123456789PT');
  const repeatedSecond = label('4', second.trackingCode);
  const queue = [first];

  const { duplicates, limited } = addUniqueLabels(queue, [duplicate, second, repeatedSecond]);

  assert.deepEqual(queue, [first, second]);
  assert.deepEqual(duplicates, [duplicate, repeatedSecond]);
  assert.deepEqual(limited, []);
});

test('shares the file byte quota across labels and preserves the existing queue on rejection', () => {
  const file = new Uint8Array(10);
  const first = { ...label('1', 'A'), sourceBytes: file };
  const second = { ...label('2', 'B'), sourceBytes: file.subarray() };
  const otherFile = { ...label('3', 'C'), sourceBytes: new Uint8Array(1) };
  const third = { ...label('4', 'D'), sourceBytes: file };
  const fourth = { ...label('5', 'E'), sourceBytes: file };
  const queue = [first];

  const { duplicates, limited } = addUniqueLabels(queue, [second, otherFile, third, fourth], { labels: 3, bytes: 10 });

  assert.deepEqual(queue, [first, second, third]);
  assert.deepEqual(duplicates, []);
  assert.deepEqual(limited, [otherFile, fourth]);
});

test('appends new labels after the highest occupied position without filling gaps', () => {
  const first = label('1', 'A');
  const second = label('2', 'B');
  const third = label('3', 'C');
  const previous = { labels: [first, second], positions: [5, 0] };

  const { queue, duplicates } = appendQueue(previous, [first, third], 1);

  assert.deepEqual(queue, { labels: [first, second, third], positions: [5, 0, 6] });
  assert.deepEqual(duplicates, [first]);
  assert.deepEqual(previous, { labels: [first, second], positions: [5, 0] });
});

test('starts import at the chosen position when the queue is empty', () => {
  const first = label('1', 'A');
  const { queue } = appendQueue({ labels: [], positions: [] }, [first], 2);
  assert.deepEqual(queue, { labels: [first], positions: [2] });
});

test('reports incoming labels beyond the last possible slot without changing the existing arrangement', () => {
  const first = label('1', 'A');
  const second = label('2', 'B');
  const previous = { labels: [first], positions: [2999] };

  const { queue, limited } = appendQueue(previous, [second], 0);

  assert.deepEqual(queue, previous);
  assert.deepEqual(limited, [second]);
});

test('removing a label leaves the other labels in their assigned slots', () => {
  const first = label('1', 'A');
  const second = label('2', 'B');
  const third = label('3', 'C');

  const queue = editQueue({ labels: [first, second, third], positions: [3, 0, 5] }, 1, 'remove');

  assert.deepEqual(queue, { labels: [first, third], positions: [3, 5] });
});

test('reordering the queue swaps labels while keeping the occupied slots', () => {
  const first = label('1', 'A');
  const second = label('2', 'B');

  const queue = editQueue({ labels: [first, second], positions: [5, 0] }, 1, 'up');

  assert.deepEqual(queue, { labels: [second, first], positions: [5, 0] });
});

test('permits offsets in range at tenths of a millimeter', () => {
  for (const value of [-2, -0.3, 0, 1.7, 2]) assert.equal(validOffset(value), true);
  for (const value of [-2.1, 0.11, 2.1, NaN, Infinity, '0', null]) {
    assert.equal(validOffset(value), false);
  }
});
