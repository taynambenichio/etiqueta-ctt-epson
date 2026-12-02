import { appendPositions, MAX_SHEET_POSITIONS } from './placement.js';
import type { LabelItem, SheetSettings } from './types.js';

export const MAX_QUEUE_LABELS = 1000;
export const MAX_QUEUE_MIB = 200;

export type QueueAction = 'up' | 'down' | 'remove';

export interface LabelQueue {
  labels: readonly LabelItem[];
  positions: readonly number[];
}

export const EMPTY_QUEUE: LabelQueue = { labels: [], positions: [] };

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

export function appendQueue(queue: LabelQueue, incoming: readonly LabelItem[], startSlot: SheetSettings['startSlot']) {
  const labels = [...queue.labels];
  const firstFreePosition = queue.positions.length === 0 ? startSlot : Math.max(...queue.positions) + 1;
  const labelLimit = Math.min(MAX_QUEUE_LABELS, labels.length + MAX_SHEET_POSITIONS - firstFreePosition);
  const { duplicates, limited } = addUniqueLabels(labels, incoming, {
    labels: labelLimit, bytes: MAX_QUEUE_MIB * 1024 * 1024,
  });
  const additions = labels.length - queue.labels.length;
  const nextQueue = additions > 0 ? { labels, positions: appendPositions(queue.positions, additions, startSlot) } : queue;
  return { queue: nextQueue, duplicates, limited };
}

export function editQueue(queue: LabelQueue, index: number, action: QueueAction): LabelQueue {
  const destination = action === 'remove' ? index : index + (action === 'up' ? -1 : 1);
  if (index < 0 || index >= queue.labels.length || destination < 0 || destination >= queue.labels.length) return queue;
  const labels = [...queue.labels];
  const [label] = labels.splice(index, 1);
  if (action === 'remove') {
    return { labels, positions: queue.positions.filter((_, positionIndex) => positionIndex !== index) };
  }
  labels.splice(destination, 0, label);
  return { labels, positions: queue.positions };
}

export function validOffset(value: unknown): value is number {
  return typeof value === 'number' && value >= -2 && value <= 2 && Number.isInteger(value * 10);
}
