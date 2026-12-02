import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUniqueLabels, sheetCount, validOffset } from '../src/ui-state.js';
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

test('counts remaining slots and returns zero sheets for an empty queue', () => {
  assert.equal(sheetCount(0, 2), 0);
  assert.equal(sheetCount(3, 0), 1);
  assert.equal(sheetCount(2, 1), 1);
  assert.equal(sheetCount(2, 2), 2);
  assert.equal(sheetCount(5, 2), 3);
});

test('permits offsets in range at tenths of a millimeter', () => {
  for (const value of [-2, -0.3, 0, 1.7, 2]) assert.equal(validOffset(value), true);
  for (const value of [-2.1, 0.11, 2.1, NaN, Infinity, '0', null]) {
    assert.equal(validOffset(value), false);
  }
});
