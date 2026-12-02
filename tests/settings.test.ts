import assert from 'node:assert/strict';
import test from 'node:test';
import { restoreSettings } from '../src/settings';

const storage = (values: Record<string, string>) => ({ getItem: (key: string) => values[key] ?? null });

test('starts a new browser session with the wide format and neutral alignment', () => {
  assert.deepEqual(restoreSettings(storage({})), {
    layout: 'wide', startSlot: 0, offsetXmm: 0, offsetYmm: 0,
  });
});

test('migrates the former default to wide without losing calibrated offsets or first position', () => {
  assert.deepEqual(restoreSettings(storage({
    'folha-ctt.settings.v1': JSON.stringify({ layout: 'original', startSlot: 2, offsetXmm: 0.4, offsetYmm: -1.2 }),
  })), { layout: 'wide', startSlot: 2, offsetXmm: 0.4, offsetYmm: -1.2 });
});

test('remembers an explicit original format chosen in the new interface', () => {
  assert.deepEqual(restoreSettings(storage({
    'folha-ctt.settings.v1': JSON.stringify({ layout: 'wide', startSlot: 2 }),
    'folha-ctt.settings.v2': JSON.stringify({ layout: 'original', startSlot: 1, offsetXmm: -0.5, offsetYmm: 1 }),
  })), { layout: 'original', startSlot: 1, offsetXmm: -0.5, offsetYmm: 1 });
});

test('recovers legacy alignment when the current settings are unreadable', () => {
  assert.deepEqual(restoreSettings(storage({
    'folha-ctt.settings.v2': '{broken',
    'folha-ctt.settings.v1': JSON.stringify({ startSlot: 1, offsetXmm: 0.2, offsetYmm: 0.3 }),
  })), { layout: 'wide', startSlot: 1, offsetXmm: 0.2, offsetYmm: 0.3 });
});

test('rejects invalid stored alignment values while keeping a valid format choice', () => {
  assert.deepEqual(restoreSettings(storage({
    'folha-ctt.settings.v2': JSON.stringify({ layout: 'original', startSlot: '2', offsetXmm: 20, offsetYmm: 0.01 }),
  })), { layout: 'original', startSlot: 0, offsetXmm: 0, offsetYmm: 0 });
});

test('uses usable defaults when browser storage is blocked', () => {
  assert.deepEqual(restoreSettings({ getItem() { throw new Error('Storage blocked'); } }), {
    layout: 'wide', startSlot: 0, offsetXmm: 0, offsetYmm: 0,
  });
});
