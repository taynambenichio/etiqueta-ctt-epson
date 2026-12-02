import type { LabelItem, SheetSettings } from './types.js';

export const MAX_QUEUE_LABELS = 1000;
export const MAX_QUEUE_MIB = 200;

export function addUniqueLabels(
  queue: LabelItem[],
  incoming: readonly LabelItem[],
  limits = { labels: MAX_QUEUE_LABELS, bytes: MAX_QUEUE_MIB * 1024 * 1024 },
) {
  const knownCodes = new Set(queue.map((label) => label.trackingCode));
  const knownSources = new Set(queue.map((label) => label.sourceBytes.buffer));
  let retainedBytes = 0;
  for (const source of knownSources) retainedBytes += source.byteLength;
  const duplicates: LabelItem[] = [];
  const limited: LabelItem[] = [];

  for (const label of incoming) {
    if (knownCodes.has(label.trackingCode)) {
      duplicates.push(label);
      continue;
    }
    const source = label.sourceBytes.buffer;
    const newBytes = knownSources.has(source) ? 0 : source.byteLength;
    if (queue.length >= limits.labels || retainedBytes + newBytes > limits.bytes) {
      limited.push(label);
      continue;
    }
    queue.push(label);
    knownCodes.add(label.trackingCode);
    knownSources.add(source);
    retainedBytes += newBytes;
  }
  return { duplicates, limited };
}

export function sheetCount(labelCount: number, startSlot: SheetSettings['startSlot']): number {
  return labelCount === 0 ? 0 : Math.ceil((labelCount + startSlot) / 3);
}

export function validOffset(value: unknown): value is number {
  return typeof value === 'number' && value >= -2 && value <= 2 && Number.isInteger(value * 10);
}
