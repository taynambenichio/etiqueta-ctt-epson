import assert from 'node:assert/strict';
import test from 'node:test';
import { displayFileName } from '../src/file-name';

test('repairs the supplied decomposed transport filename for display', () => {
  assert.equal(displayFileName('RA\u0303\u00b3tulo de Transporte.pdf'), 'Rótulo de Transporte.pdf');
  assert.equal(displayFileName('RÃ³tulo de Transporte 2.pdf'), 'Rótulo de Transporte 2.pdf');
});

test('repairs repeated Windows-1252 decoding without changing the extension', () => {
  assert.equal(displayFileName('RÃƒÂ³tulo de Transporte.PDF'), 'Rótulo de Transporte.PDF');
});

test('keeps already correct Portuguese and other Unicode names intact', () => {
  for (const name of ['JOÃO.pdf', 'Âncora.pdf', 'Preço €25.pdf', 'São João — encomenda 🚚.pdf', '東京.pdf']) {
    assert.equal(displayFileName(name), name);
  }
  assert.equal(displayFileName('Ro\u0301tulo.pdf'), 'Rótulo.pdf');
});

test('preserves unrecoverable names instead of guessing missing letters', () => {
  assert.equal(displayFileName('Relat�rio.pdf'), 'Relat�rio.pdf');
  assert.equal(displayFileName('Ã.pdf'), 'Ã.pdf');
  assert.equal(displayFileName(''), '');
});
