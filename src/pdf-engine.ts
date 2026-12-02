import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PrintScaling, StandardFonts, rgb, type PDFPage,
} from 'pdf-lib';
import type { PDFPageProxy } from 'pdfjs-dist';
import { POSITIONS_PER_SHEET, positionSheetCount, resolvePositions } from './placement';
import type { ImportResult, LabelItem, ProgressCallback, SheetSettings } from './types';

const pointsPerMm = 72 / 25.4;
const mm = (value: number) => value * pointsPerMm;
const a4Width = mm(210);
const a4Height = mm(297);
const slotHeight = mm(99);
const inset = mm(3);
const trackingPattern = /^[A-Z]{2}[0-9]{9}[A-Z]{2}$/;
const maxSourcePages = 1_000;

interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface WideBlock {
  crop: Crop;
  xMm: number;
  yMm: number;
  scale: number;
}

// Coordinates in the source PDF, measured in points from the top left.
const originalCrop: Crop = { left: 13, top: 13, right: 440.5, bottom: 300.5 };
const postageCrop: Crop = { left: 259, top: 16.5, right: 434, bottom: 109.5 };
const senderCrop: Crop = { left: 19, top: 109.5, right: 211, bottom: 177 };
const barcodeCrop: Crop = { left: 212, top: 109.5, right: 383, bottom: 178 };
const recipientCrop: Crop = { left: 213, top: 183, right: 435, bottom: 292 };
const returnCrop: Crop = { left: 39, top: 197, right: 148, bottom: 256 };

// Destination positions in millimetres from the upper left of each slot.
const wideBlocks: WideBlock[] = [
  { crop: senderCrop, xMm: 14, yMm: 11.5, scale: 1.2 },
  { crop: postageCrop, xMm: 141.5, yMm: 8, scale: 1 },
  { crop: barcodeCrop, xMm: 14, yMm: 40.5, scale: 1 },
  { crop: recipientCrop, xMm: 96, yMm: 42.5, scale: 1.3 },
  { crop: returnCrop, xMm: 14, yMm: 68.5, scale: 1.15 },
];

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let workerUrl: string | undefined;
let pdfJsModule: Promise<PdfJs> | undefined;

export function configureWorker(source: string): void {
  const previousUrl = workerUrl;
  workerUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  if (previousUrl) URL.revokeObjectURL(previousUrl);
}

async function getPdfJs(): Promise<PdfJs> {
  pdfJsModule ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfJs = await pdfJsModule;
  if (workerUrl) pdfJs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfJs;
}

function openPdf(pdfJs: PdfJs, bytes: Uint8Array) {
  return pdfJs.getDocument({
    // PDF.js can transfer its input to the worker. Keep the original for export.
    data: new Uint8Array(bytes),
    useWasm: false,
    useWorkerFetch: false,
    stopAtErrors: true,
    maxImageSize: 24_000_000,
    verbosity: pdfJs.VerbosityLevel.ERRORS,
  });
}

function isSourcePage(width: number, height: number, rotation: number): boolean {
  return Math.abs(width - a4Width) < 1 && Math.abs(height - a4Height) < 1 && rotation === 0;
}

function hasSourcePageBoxes(page: PDFPage): boolean {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  return isSourcePage(media.width, media.height, page.getRotation().angle) &&
    [media.x, media.y, crop.x, crop.y, media.width - crop.width, media.height - crop.height]
      .every((point) => Math.abs(point) < 0.1);
}

function resourceName(dictionary: PDFDict, key: string): string | undefined {
  return dictionary.lookupMaybe(PDFName.of(key), PDFName)?.decodeText();
}

function hasBarcodeFont(resources: PDFDict): boolean {
  const fonts = resources.lookupMaybe(PDFName.of('Font'), PDFDict);
  return fonts?.entries().some(([key]) => {
    const font = fonts.lookupMaybe(key, PDFDict);
    if (!font || resourceName(font, 'Subtype') !== 'Type0' ||
        !/^(?:[A-Z]{6}\+)?CTTcodBar39n$/.test(resourceName(font, 'BaseFont') ?? '')) return false;
    const descendants = font.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
    const fontFace = descendants?.lookup(0);
    if (!(fontFace instanceof PDFDict) || resourceName(fontFace, 'Subtype') !== 'CIDFontType2') return false;

    const descriptor = fontFace.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
    const embedded = descriptor?.lookup(PDFName.of('FontFile2'));
    return embedded instanceof PDFRawStream && embedded.getContentsSize() > 0;
  }) ?? false;
}

function hasPostageGraphics(resources: PDFDict): boolean {
  // Inspect Form and Image dictionaries without decompressing the postage pixels.
  const forms = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!forms) return false;

  const graphics = [
    { formWidth: 94.1, formHeight: 94.1, imageWidth: 2362, imageHeight: 2362 },
    { formWidth: 32.71, formHeight: 22.31, imageWidth: 113, imageHeight: 77 },
  ];
  return graphics.every((graphic) => forms.entries().some(([key]) => {
    const form = forms.lookup(key);
    if (!(form instanceof PDFRawStream) || resourceName(form.dict, 'Subtype') !== 'Form') return false;
    const bounds = form.dict.lookupMaybe(PDFName.of('BBox'), PDFArray);
    if (!bounds || bounds.size() !== 4) return false;
    const [left, bottom, right, top] = [0, 1, 2, 3].map((index) => bounds.lookup(index, PDFNumber).asNumber());
    if (Math.abs(right - left - graphic.formWidth) >= 1 || Math.abs(top - bottom - graphic.formHeight) >= 1) return false;

    const formResources = form.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const images = formResources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    return images?.entries().some(([imageKey]) => {
      const image = images.lookup(imageKey);
      if (!(image instanceof PDFRawStream) || resourceName(image.dict, 'Subtype') !== 'Image' ||
          image.getContentsSize() === 0 || !image.dict.has(PDFName.of('SMask'))) return false;
      return image.dict.lookupMaybe(PDFName.of('Width'), PDFNumber)?.asNumber() === graphic.imageWidth &&
        image.dict.lookupMaybe(PDFName.of('Height'), PDFNumber)?.asNumber() === graphic.imageHeight;
    }) ?? false;
  }));
}

function matchesSourceTemplate(page: PDFPage | undefined): boolean {
  if (!page || !hasSourcePageBoxes(page)) return false;
  const resources = page.node.Resources();
  return Boolean(resources && hasBarcodeFont(resources) && hasPostageGraphics(resources));
}

interface PositionedText {
  text: string;
  x: number;
  baseline: number;
  width: number;
  height: number;
}

const normalize = (text: string): string => text.normalize('NFD')
  .replace(/\p{M}/gu, '')
  .replace(/\s+/g, ' ')
  .toUpperCase();

function textInside(item: PositionedText, crop: Crop): boolean {
  return item.x >= crop.left && item.x + item.width <= crop.right &&
    item.baseline - item.height >= crop.top && item.baseline + item.height * 0.3 <= crop.bottom;
}

async function identifyPage(page: PDFPageProxy): Promise<string | undefined> {
  const [left, bottom, right, top] = page.view;
  if (!isSourcePage(right - left, top - bottom, page.rotate) || page.userUnit !== 1 ||
      Math.abs(left) >= 0.1 || Math.abs(bottom) >= 0.1) return;

  const content = await page.getTextContent();
  const lines: PositionedText[] = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const x: unknown = item.transform[4];
    const y: unknown = item.transform[5];
    if (typeof x !== 'number' || typeof y !== 'number') continue;
    lines.push({ text: item.str.trim(), x, baseline: top - y, width: item.width, height: item.height });
  }

  // Match strings and their positions. The instruction heading below the crop
  // confirms the transport document template without entering the output.
  const anchors = [
    { text: 'NAO CARECE', x: 362.9, baseline: 77.8 },
    { text: 'DE SELO', x: 362.9, baseline: 83.4 },
    { text: 'PAGO ONLINE', x: 362.9, baseline: 89 },
    { text: 'CASO NAO SEJA ENTREGUE', x: 44.1, baseline: 205.3 },
    { text: 'PARA ACOMPANHAR O ENVIO', x: 16.1, baseline: 384.6 },
  ];
  if (!anchors.every((anchor) => lines.some((line) => (
    Math.abs(line.x - anchor.x) < 3 && Math.abs(line.baseline - anchor.baseline) < 3 &&
    normalize(line.text).startsWith(anchor.text)
  )))) return;

  if (!lines.some((line) => textInside(line, senderCrop)) ||
      !lines.some((line) => textInside(line, recipientCrop))) return;
  if (lines.some((line) => (
    line.x < originalCrop.right && line.x + line.width > originalCrop.left &&
    line.baseline - line.height < originalCrop.bottom && line.baseline >= originalCrop.top &&
    !wideBlocks.some(({ crop }) => textInside(line, crop))
  ))) return;

  const trackingCodes = lines
    .filter((line) => textInside(line, barcodeCrop) &&
      Math.abs(line.x - 217.7) < 4 && Math.abs(line.baseline - 154) < 4 &&
      Math.abs(line.width - 143.5) < 6 && Math.abs(line.height - 29.9) < 3)
    .map((line) => line.text.match(/^\*([A-Z]{2}[0-9]{9}[A-Z]{2})\*$/)?.[1])
    .filter((code): code is string => code !== undefined);
  return trackingCodes.length === 1 ? trackingCodes[0] : undefined;
}

async function paintPage(pdfJs: PdfJs, page: PDFPageProxy, pixelWidth: number): Promise<string> {
  const canvas = document.createElement('canvas');
  const viewport = page.getViewport({ scale: pixelWidth / a4Width });
  canvas.width = pixelWidth;
  canvas.height = Math.ceil(viewport.height);
  await page.render({
    canvas, viewport, background: '#ffffff', annotationMode: pdfJs.AnnotationMode.DISABLE,
  }).promise;
  return canvas.toDataURL('image/png');
}

export async function inspectPdf(file: File, onProgress?: ProgressCallback): Promise<ImportResult> {
  const pdfJs = await getPdfJs();
  const labels: LabelItem[] = [];
  const warnings: string[] = [];
  let task: ReturnType<PdfJs['getDocument']> | undefined;

  try {
    const sourceBytes = new Uint8Array(await file.arrayBuffer());
    task = openPdf(pdfJs, sourceBytes);
    const pdf = await task.promise;
    if (await pdf.getPermissions()) {
      return { labels, warnings: [`«${file.name}»: PDF protegido. Use uma cópia sem proteção.`] };
    }
    if (pdf.numPages > maxSourcePages) {
      return { labels, warnings: [`«${file.name}»: excede o limite de ${maxSourcePages.toLocaleString('pt-BR')} páginas por PDF.`] };
    }

    let source: PDFDocument | undefined;
    for (let pageIndex = 0; pageIndex < pdf.numPages; pageIndex += 1) {
      const pageNumber = pageIndex + 1;
      onProgress?.({ current: pageNumber, total: pdf.numPages, message: `A ler a página ${pageNumber} de ${pdf.numPages}…` });
      let page: PDFPageProxy | undefined;
      try {
        page = await pdf.getPage(pageNumber);
        const trackingCode = await identifyPage(page);
        if (trackingCode) source ??= await PDFDocument.load(sourceBytes, { updateMetadata: false });
        if (!trackingCode || !matchesSourceTemplate(source?.getPages()[pageIndex])) {
          warnings.push(`«${file.name}», página ${pageNumber}: o formato não corresponde ao modelo de rótulo CTT suportado.`);
          continue;
        }

        labels.push({ id: trackingCode, fileName: file.name, pageIndex, trackingCode, sourceBytes });
      } catch {
        warnings.push(`«${file.name}», página ${pageNumber}: a página está danificada ou não pôde ser lida.`);
      } finally {
        page?.cleanup();
      }
    }
  } catch (error) {
    const reason = error instanceof pdfJs.PasswordException
      ? 'PDF protegido por palavra-passe. Use uma cópia sem proteção.'
      : 'PDF inválido, danificado ou ilegível.';
    warnings.push(`«${file.name}»: ${reason}`);
  } finally {
    await task?.destroy();
  }
  return { labels, warnings };
}

function validateSettings(settings: SheetSettings): void {
  if (settings.layout !== 'original' && settings.layout !== 'wide') {
    throw new Error('Escolha um formato de etiqueta válido.');
  }
  if (![0, 1, 2].includes(settings.startSlot)) {
    throw new Error('Escolha a primeira posição da folha.');
  }
  if (![settings.offsetXmm, settings.offsetYmm].every((offset) => Number.isFinite(offset) && Math.abs(offset) <= 2)) {
    throw new Error('O ajuste de impressão deve estar entre −2 e +2 mm.');
  }
}

function setPrintProperties(pdf: PDFDocument, title: string): void {
  pdf.setTitle(title);
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
}

function sourceBounds(crop: Crop, height: number) {
  return { left: crop.left, bottom: height - crop.bottom, right: crop.right, top: height - crop.top };
}

async function drawLabel(output: PDFDocument, page: PDFPage, sourcePage: PDFPage, slot: number, settings: SheetSettings) {
  const x = mm(settings.offsetXmm);
  const top = a4Height - slot * slotHeight - mm(settings.offsetYmm);
  const sourceHeight = sourcePage.getHeight();
  if (settings.layout === 'original') {
    const cropped = await output.embedPage(sourcePage, sourceBounds(originalCrop, sourceHeight));
    const scale = Math.min((a4Width - 2 * inset) / cropped.width, (slotHeight - 2 * inset) / cropped.height);
    const { width, height } = cropped.scale(scale);
    page.drawPage(cropped, {
      x: x + (a4Width - width) / 2,
      y: top - (slotHeight + height) / 2,
      width,
      height,
    });
    return;
  }

  const borderWidth = 0.7;
  page.drawRectangle({
    x: x + inset + borderWidth / 2,
    y: top - slotHeight + inset + borderWidth / 2,
    width: a4Width - 2 * inset - borderWidth,
    height: slotHeight - 2 * inset - borderWidth,
    borderWidth,
    borderColor: rgb(0, 0, 0),
  });
  // Embed the crops in one call so the original images and fonts are shared.
  const croppedBlocks = await output.embedPages(
    wideBlocks.map(() => sourcePage),
    wideBlocks.map(({ crop }) => sourceBounds(crop, sourceHeight)),
  );
  for (const [index, block] of wideBlocks.entries()) {
    const cropped = croppedBlocks[index];
    const { width, height } = cropped.scale(block.scale);
    page.drawPage(cropped, { x: x + mm(block.xMm), y: top - mm(block.yMm) - height, width, height });
  }
}

function validateTrackingCodes(labels: Iterable<LabelItem>): void {
  const trackingCodes = new Set<string>();
  for (const label of labels) {
    if (!trackingPattern.test(label.trackingCode)) throw new Error('Foi encontrado um código de envio inválido.');
    if (trackingCodes.has(label.trackingCode)) throw new Error(`O código ${label.trackingCode} está repetido.`);
    trackingCodes.add(label.trackingCode);
  }
}

async function loadLabelPage(label: LabelItem, sources: Map<Uint8Array, PDFDocument>): Promise<PDFPage> {
  let source = sources.get(label.sourceBytes);
  if (!source) {
    try {
      source = await PDFDocument.load(label.sourceBytes, { updateMetadata: false });
    } catch {
      throw new Error(`«${label.fileName}»: o PDF está protegido ou não pode ser exportado.`);
    }
    sources.set(label.sourceBytes, source);
  }

  const sourcePage = source.getPages()[label.pageIndex];
  if (!sourcePage || !hasSourcePageBoxes(sourcePage)) {
    throw new Error(`«${label.fileName}»: a página do rótulo não pode ser exportada.`);
  }
  return sourcePage;
}

export async function exportLabels(
  labels: readonly LabelItem[],
  settings: SheetSettings,
  onProgress?: ProgressCallback,
  slotIndices?: readonly number[],
): Promise<Uint8Array> {
  validateSettings(settings);
  if (labels.length === 0) throw new Error('Adicione pelo menos uma etiqueta.');
  const positions = resolvePositions(labels.length, settings.startSlot, slotIndices);
  validateTrackingCodes(labels);

  const output = await PDFDocument.create();
  setPrintProperties(output, 'Etiquetas de envio');
  const sheetCount = positionSheetCount(positions);
  const pages = Array.from({ length: sheetCount }, () => output.addPage([a4Width, a4Height]));
  const sources = new Map<Uint8Array, PDFDocument>();
  for (const [index, label] of labels.entries()) {
    onProgress?.({ current: index + 1, total: labels.length, message: `A preparar a etiqueta ${index + 1} de ${labels.length}…` });
    const position = positions[index];
    const page = pages[Math.floor(position / POSITIONS_PER_SHEET)];
    const sourcePage = await loadLabelPage(label, sources);
    await drawLabel(output, page, sourcePage, position % POSITIONS_PER_SHEET, settings);
  }
  return output.save();
}

interface PreviewOptions {
  slotIndices?: readonly number[];
  pageIndex?: number;
  pixelWidth?: number;
}

export async function renderPreview(
  labels: readonly LabelItem[],
  settings: SheetSettings,
  { slotIndices, pageIndex = 0, pixelWidth = 1600 }: PreviewOptions = {},
): Promise<string> {
  validateSettings(settings);
  if (labels.length === 0) throw new Error('Adicione pelo menos uma etiqueta.');
  const positions = resolvePositions(labels.length, settings.startSlot, slotIndices);
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= positionSheetCount(positions)) {
    throw new Error('Escolha uma página válida para pré-visualizar.');
  }

  const firstPosition = pageIndex * POSITIONS_PER_SHEET;
  const selected: Array<{ label: LabelItem; slot: number }> = [];
  for (const [index, position] of positions.entries()) {
    const slot = position - firstPosition;
    if (slot >= 0 && slot < POSITIONS_PER_SHEET) selected.push({ label: labels[index], slot });
  }
  validateTrackingCodes(selected.map(({ label }) => label));

  const output = await PDFDocument.create();
  const sheet = output.addPage([a4Width, a4Height]);
  const sources = new Map<Uint8Array, PDFDocument>();
  for (const { label, slot } of selected) {
    await drawLabel(output, sheet, await loadLabelPage(label, sources), slot, settings);
  }

  const bytes = await output.save();
  const pdfJs = await getPdfJs();
  const task = openPdf(pdfJs, bytes);
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const width = Number.isFinite(pixelWidth) ? Math.min(2400, Math.max(320, Math.round(pixelWidth))) : 1600;
    return await paintPage(pdfJs, page, width);
  } finally {
    await task.destroy();
  }
}

export async function makeCalibrationPdf(settings: SheetSettings): Promise<Uint8Array> {
  validateSettings(settings);
  const pdf = await PDFDocument.create();
  setPrintProperties(pdf, 'Calibração das etiquetas A4');
  const page = pdf.addPage([a4Width, a4Height]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.13, 0.16, 0.19);
  const lightInk = rgb(0.54, 0.56, 0.58);
  const text = (value: string, x: number, top: number, size = 10) => {
    page.drawText(value, { x: mm(x), y: a4Height - mm(top), size, font, color: ink });
  };
  page.drawText('Calibração das etiquetas A4', {
    x: mm(15), y: a4Height - mm(17), font: bold, size: 16, color: ink,
  });
  text('Imprima em papel normal, em A4 e a 100% (Tamanho real).', 15, 25);
  text('Meça a linha abaixo. Ela deve ter exatamente 100 mm.', 15, 31);
  const ruleY = a4Height - mm(42);
  page.drawLine({ start: { x: mm(55), y: ruleY }, end: { x: mm(155), y: ruleY }, thickness: 1, color: ink });
  for (const mark of [55, 155]) {
    page.drawLine({
      start: { x: mm(mark), y: ruleY - mm(2) }, end: { x: mm(mark), y: ruleY + mm(2) },
      thickness: 1, color: ink,
    });
  }
  text('100 mm', 99, 50);
  const formatOffset = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1).replace('.', ',')}`;
  text(`Ajuste atual   Horizontal ${formatOffset(settings.offsetXmm)} mm  /  Vertical ${formatOffset(settings.offsetYmm)} mm`, 15, 62);
  text('Compare os limites de cada posição com o picotado da folha de etiquetas.', 15, 69);
  text('Os contornos finos mostram o limite do formato largo com o ajuste atual.', 15, 75);

  for (const guide of [99, 198]) {
    const guideY = a4Height - mm(guide);
    page.drawLine({
      start: { x: mm(10), y: guideY }, end: { x: mm(200), y: guideY },
      dashArray: [5, 3], thickness: 0.7, color: ink,
    });
    text(`${guide} mm desde o topo`, 15, guide + 6, 9);
  }
  for (const slot of [0, 1, 2]) {
    page.drawRectangle({
      x: mm(3 + settings.offsetXmm),
      y: a4Height - mm(99 * (slot + 1) - 3 + settings.offsetYmm),
      width: mm(204),
      height: mm(93),
      borderColor: lightInk,
      borderWidth: 0.5,
    });
  }
  return pdf.save();
}
