import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts,
  concatTransformationMatrix, decodePDFRawStream, popGraphicsState, pushGraphicsState,
} from 'pdf-lib';
import { exportLabels, inspectPdf, makeCalibrationPdf, renderPreview } from '../src/pdf-engine';
import { DEFAULT_SETTINGS, type LabelItem } from '../src/types';

const originalSettings = { ...DEFAULT_SETTINGS, layout: 'original' as const };

async function labelsFixture(...codes: string[]): Promise<LabelItem[]> {
  const source = await PDFDocument.create();
  for (const code of codes) {
    const page = source.addPage([595.28, 841.89]);
    page.drawText(code, { x: 225, y: 680, size: 12 });
    page.drawText('SUPPORT ONLY', { x: 18, y: 465, size: 12 });
  }
  const sourceBytes = await source.save();
  return codes.map((trackingCode, pageIndex) => ({
    id: trackingCode,
    fileName: 'fixture.pdf',
    pageIndex,
    trackingCode,
    sourceBytes,
  }));
}

function contentStreams(pdf: PDFDocument, index: number): string {
  const entries = pdf.getPage(index).node.Contents();
  assert.ok(entries instanceof PDFArray);
  return entries.asArray().map((entry) => {
    const stream = pdf.context.lookup(entry);
    assert.ok(stream instanceof PDFRawStream);
    return Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii');
  }).join('\n');
}

function pageDraws(pdf: PDFDocument, index: number) {
  const draws = contentStreams(pdf, index).matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) cm\s+1 0 0 1 0 0 cm\s+([-\d.]+) 0 0 ([-\d.]+) 0 0 cm\s+1 0 0 1 0 0 cm\s+\/(EmbeddedPdfPage-\d+) Do/g);
  return [...draws].map(([, x, y, scaleX, scaleY, name]) => ({
    x: Number(x), y: Number(y), scaleX: Number(scaleX), scaleY: Number(scaleY), name,
  }));
}

function getEmbeddedForm(pdf: PDFDocument, pageIndex: number, name: string): PDFRawStream {
  const resources = pdf.getPage(pageIndex).node.Resources();
  assert.ok(resources);
  const xObjects = resources.lookup(PDFName.of('XObject'), PDFDict);
  const embeddedForm = xObjects.lookup(PDFName.of(name));
  assert.ok(embeddedForm instanceof PDFRawStream);
  return embeddedForm;
}

function drawnTrackingCodes(pdf: PDFDocument, pageIndex: number): Array<[number, string]> {
  return pageDraws(pdf, pageIndex).map(({ y, name }) => {
    const form = getEmbeddedForm(pdf, pageIndex, name);
    const content = Buffer.from(decodePDFRawStream(form).decode()).toString('ascii');
    const encodedCode = content.match(/<([\dA-F]{26})> Tj/)?.[1];
    assert.ok(encodedCode);
    return [Math.round(y), Buffer.from(encodedCode, 'hex').toString('ascii')];
  });
}

test('reserves the first two slots, then fills the following A4 sheet without a trailing blank', async () => {
  const labels = await labelsFixture('AA000000001PT', 'AA000000002PT', 'AA000000003PT', 'AA000000004PT');
  const result = await exportLabels(labels, { ...originalSettings, startSlot: 2 });
  const pdf = await PDFDocument.load(result);

  assert.equal(pdf.getPageCount(), 2);
  for (const page of pdf.getPages()) {
    assert.ok(Math.abs(page.getWidth() - 595.28) < 0.02);
    assert.ok(Math.abs(page.getHeight() - 841.89) < 0.02);
  }
  assert.deepEqual(pageDraws(pdf, 0).map(({ y }) => Math.round(y)), [9]);
  assert.deepEqual(pageDraws(pdf, 1).map(({ y }) => Math.round(y)), [570, 289, 9]);
});

test('places one original label at the bottom with its source font and identical scale', async () => {
  const source = await PDFDocument.create();
  const sourcePage = source.addPage([595.28, 841.89]);
  sourcePage.drawText('AA000000001PT', { x: 225, y: 680, size: 12, font: await source.embedFont(StandardFonts.Courier) });
  const sourceImage = await source.embedPng('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCrsAAAAASUVORK5CYII=');
  sourcePage.drawImage(sourceImage, { x: 260, y: 735, width: 20, height: 20 });
  const labels = [{
    id: 'AA000000001PT', pageIndex: 0, trackingCode: 'AA000000001PT',
    fileName: 'fixture.pdf', sourceBytes: await source.save(),
  }];
  const consecutive = await PDFDocument.load(await exportLabels(labels, originalSettings));
  const placed = await PDFDocument.load(await exportLabels(labels, originalSettings, undefined, [2]));

  assert.equal(placed.getPageCount(), 1);
  assert.deepEqual(drawnTrackingCodes(placed, 0), [[9, 'AA000000001PT']]);
  const [reference] = pageDraws(consecutive, 0);
  const [draw] = pageDraws(placed, 0);
  assert.equal(draw.x, reference.x);
  assert.equal(draw.scaleX, reference.scaleX);
  assert.equal(draw.scaleY, reference.scaleY);

  const form = getEmbeddedForm(placed, 0, draw.name);
  const resources = form.dict.lookup(PDFName.of('Resources'), PDFDict);
  const fonts = resources.lookup(PDFName.of('Font'), PDFDict);
  const font = fonts.lookup(fonts.keys()[0], PDFDict);
  assert.equal(font.lookup(PDFName.of('BaseFont'), PDFName).decodeText(), 'Courier');
  const sourceXObjects = sourcePage.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
  const formXObjects = resources.lookup(PDFName.of('XObject'), PDFDict);
  assert.ok(sourceXObjects);
  const originalImage = sourceXObjects.lookup(sourceXObjects.keys()[0]);
  const exportedImage = formXObjects.lookup(formXObjects.keys()[0]);
  assert.ok(originalImage instanceof PDFRawStream && exportedImage instanceof PDFRawStream);
  assert.deepEqual(exportedImage.getContents(), originalImage.getContents());
});

test('places two labels in the top and bottom positions with the middle blank', async () => {
  const labels = await labelsFixture('AA000000001PT', 'AA000000002PT');
  const pdf = await PDFDocument.load(await exportLabels(labels, originalSettings, undefined, [0, 2]));

  assert.equal(pdf.getPageCount(), 1);
  assert.deepEqual(drawnTrackingCodes(pdf, 0), [[570, 'AA000000001PT'], [9, 'AA000000002PT']]);
});

test('exports nonconsecutive queue positions once, retaining entirely blank intermediate sheets', async () => {
  const labels = await labelsFixture('AA000000001PT', 'AA000000002PT', 'AA000000003PT', 'AA000000004PT');
  const pdf = await PDFDocument.load(await exportLabels(labels, originalSettings, undefined, [5, 0, 9, 3]));

  assert.equal(pdf.getPageCount(), 4);
  assert.deepEqual(drawnTrackingCodes(pdf, 0), [[570, 'AA000000002PT']]);
  assert.deepEqual(drawnTrackingCodes(pdf, 1).sort(([y1], [y2]) => y2 - y1), [
    [570, 'AA000000004PT'], [9, 'AA000000001PT'],
  ]);
  assert.equal(pdf.getPage(2).node.Contents(), undefined);
  assert.deepEqual(drawnTrackingCodes(pdf, 3), [[570, 'AA000000003PT']]);
});

test('rejects conflicting and out-of-range export positions before reporting progress', async () => {
  const labels = await labelsFixture('AA000000001PT', 'AA000000002PT');
  let processedLabels = 0;
  for (const positions of [[0], [1, 1], [-1, 0], [0, 3000]]) {
    await assert.rejects(exportLabels(labels, DEFAULT_SETTINGS, () => { processedLabels += 1; }, positions), /posiç/i);
  }
  assert.equal(processedLabels, 0);
});

test('rejects preview page indexes outside the placement sheet range', async () => {
  const labels = await labelsFixture('AA000000001PT');
  for (const pageIndex of [-1, 0.5, 2]) {
    await assert.rejects(renderPreview(labels, DEFAULT_SETTINGS, { slotIndices: [5], pageIndex }), /página/i);
  }
});

test('positive right and down offsets keep the same proportional original label crop', async () => {
  const labels = await labelsFixture('AA000000001PT');
  const regular = await PDFDocument.load(await exportLabels(labels, originalSettings));
  const offset = await PDFDocument.load(await exportLabels(labels, {
    ...originalSettings, offsetXmm: 1.25, offsetYmm: 1.5,
  }));
  const [unadjusted] = pageDraws(regular, 0);
  const [adjusted] = pageDraws(offset, 0);

  assert.ok(Math.abs(adjusted.x - unadjusted.x - 3.5433) < 0.001);
  assert.ok(Math.abs(adjusted.y - unadjusted.y + 4.2520) < 0.001);
  assert.ok(Math.abs(unadjusted.scaleX - unadjusted.scaleY) < 0.000001);
  assert.equal(unadjusted.scaleX, adjusted.scaleX);
  const bounds = getEmbeddedForm(regular, 0, unadjusted.name).dict.lookup(PDFName.of('BBox'), PDFArray);
  assert.deepEqual(bounds.asArray().map((point) => Math.round(Number(point.toString()))), [13, 541, 441, 829]);
});

test('default wide output retains native postage and barcode scale and reuses the source fonts', async () => {
  const labels = await labelsFixture('AA000000001PT');
  const pdf = await PDFDocument.load(await exportLabels(labels, DEFAULT_SETTINGS));
  const draws = pageDraws(pdf, 0);

  assert.deepEqual(draws.map(({ scaleX, scaleY }) => (
    [Math.round(scaleX * 100), Math.round(scaleY * 100)]
  )), [[120, 120], [100, 100], [100, 100], [130, 130], [115, 115]]);
  const fontReferences = new Set<string>();
  for (const { name } of draws) {
    const form = getEmbeddedForm(pdf, 0, name);
    const resources = form.dict.lookup(PDFName.of('Resources'), PDFDict);
    const fonts = resources.lookup(PDFName.of('Font'), PDFDict);
    for (const [, reference] of fonts.entries()) fontReferences.add(reference.toString());
  }
  assert.equal(fontReferences.size, 1);
});

test('wide sender and recipient blocks preserve the original address drawing commands', async () => {
  const [label] = await labelsFixture('AA000000001PT');
  const source = await PDFDocument.load(label.sourceBytes);
  source.getPage(0).drawText('REMETENTE EXEMPLO', { x: 24, y: 710, size: 8 });
  source.getPage(0).drawText('ANA TESTE\nRUA DE EXEMPLO 10\n1000-001 LISBOA', {
    x: 220, y: 628, size: 8, lineHeight: 10,
  });
  const sourceBytes = await source.save();
  const originalCommands = contentStreams(await PDFDocument.load(sourceBytes), 0).trim();
  const pdf = await PDFDocument.load(await exportLabels(
    [{ ...label, sourceBytes }], { ...DEFAULT_SETTINGS, layout: 'wide' },
  ));
  const draws = pageDraws(pdf, 0);

  for (const index of [0, 3]) {
    const form = getEmbeddedForm(pdf, 0, draws[index].name);
    const embeddedCommands = Buffer.from(decodePDFRawStream(form).decode()).toString('ascii');
    // Embedding adds graphics-state wrappers; the original text commands stay intact.
    assert.deepEqual(embeddedCommands.match(/BT[\s\S]*?ET/g), originalCommands.match(/BT[\s\S]*?ET/g));
  }
});

test('rejects repeated tracking codes even if the labels have different list identifiers', async () => {
  const [label, repeated] = await labelsFixture('AA000000001PT', 'AA000000001PT');
  await assert.rejects(exportLabels([label, { ...repeated, id: 'different' }], DEFAULT_SETTINGS), /repetid/i);
});

test('rejects invalid printer offsets and empty batches', async () => {
  const labels = await labelsFixture('AA000000001PT');
  await assert.rejects(exportLabels(labels, { ...DEFAULT_SETTINGS, offsetXmm: 2.01 }), /ajuste/i);
  await assert.rejects(exportLabels(labels, { ...DEFAULT_SETTINGS, offsetYmm: Number.NaN }), /ajuste/i);
  await assert.rejects(exportLabels([], DEFAULT_SETTINGS), /etiqueta/i);
});

test('calibration prints a 100 mm rule on one A4 sheet', async () => {
  const pdf = await PDFDocument.load(await makeCalibrationPdf(DEFAULT_SETTINGS));
  assert.equal(pdf.getPageCount(), 1);
  assert.ok(Math.abs(pdf.getPage(0).getHeight() - 841.89) < 0.02);
  const points = [...contentStreams(pdf, 0).matchAll(/([-\d.]+) ([-\d.]+) m\s+([-\d.]+) ([-\d.]+) l/g)];
  assert.ok(points.some(([, x1, y1, x2, y2]) => (
    y1 === y2 && Math.abs(Math.abs(Number(x2) - Number(x1)) - 283.4646) < 0.02
  )));
});

test('reports a readable but unsupported PDF without accepting the tracking code alone', async () => {
  const [label] = await labelsFixture('AA000000001PT');
  const bytes = new Uint8Array(label.sourceBytes);
  const result = await inspectPdf(new File([bytes], 'outro.pdf', { type: 'application/pdf' }));

  assert.deepEqual(result.labels, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /página 1.*modelo/i);
});

test('rejects matching label text set in an ordinary font without postage graphics', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const normalFont = await pdf.embedFont(StandardFonts.Helvetica);
  const ordinaryBarcodeFont = await pdf.embedFont(StandardFonts.Courier);
  for (const [text, x, top] of [
    ['NAO CARECE', 362.9, 77.8],
    ['DE SELO', 362.9, 83.4],
    ['PAGO ONLINE', 362.9, 89],
    ['CASO NAO SEJA ENTREGUE', 44.1, 205.3],
    ['PARA ACOMPANHAR O ENVIO', 16.1, 384.6],
    ['REMETENTE', 20, 135],
    ['DESTINATARIO', 350, 215],
  ] as const) {
    page.drawText(text, { x, y: 841.89 - top, font: normalFont, size: 6 });
  }
  const placeholder = '*AA000000001PT*';
  const horizontalScale = 143.5 / ordinaryBarcodeFont.widthOfTextAtSize(placeholder, 29.9);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(horizontalScale, 0, 0, 1, 217.7, 687.89));
  page.drawText(placeholder, { x: 0, y: 0, size: 29.9, font: ordinaryBarcodeFont });
  page.pushOperators(popGraphicsState());
  const bytes = new Uint8Array(await pdf.save());

  const result = await inspectPdf(new File([bytes], 'texto.pdf'));

  assert.deepEqual(result.labels, []);
  assert.match(result.warnings[0], /página 1.*modelo/i);
});

test('rejects an oversized PDF before processing its pages', async () => {
  const pdf = await PDFDocument.create();
  for (let index = 0; index < 1001; index += 1) pdf.addPage();
  const bytes = new Uint8Array(await pdf.save());
  let processedPages = 0;

  const result = await inspectPdf(new File([bytes], 'demasiadas-paginas.pdf'), () => { processedPages += 1; });

  assert.equal(processedPages, 0);
  assert.deepEqual(result.labels, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /limite de 1.000 páginas/i);
});

test('rejects export when an A4 media box has a different visible crop', async () => {
  const [label] = await labelsFixture('AA000000001PT');
  const pdf = await PDFDocument.load(label.sourceBytes);
  pdf.getPage(0).setCropBox(10, 10, 575, 800);

  const clipped = { ...label, sourceBytes: await pdf.save() };

  await assert.rejects(exportLabels([clipped], DEFAULT_SETTINGS), /página do rótulo/i);
});

test('reports a corrupted PDF without importing it', async () => {
  const result = await inspectPdf(new File(['not a PDF'], 'ilegivel.pdf', { type: 'application/pdf' }));

  assert.deepEqual(result.labels, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /pdf.*(inválido|danificado)/i);
});
