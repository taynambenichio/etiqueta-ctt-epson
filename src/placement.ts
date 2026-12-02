import type { SheetSettings } from './types';

export const POSITIONS_PER_SHEET = 3;
export const MAX_SHEET_POSITIONS = 3000;

const invalidPositions = 'As posições das etiquetas são inválidas.';

function isSheetPosition(position: number): boolean {
  return Number.isInteger(position) && position >= 0 && position < MAX_SHEET_POSITIONS;
}

function lastOccupiedPosition(positions: readonly number[]): number {
  if (positions.length > MAX_SHEET_POSITIONS) throw new Error(invalidPositions);
  const occupied = new Set<number>();
  let latest = -1;
  for (const position of positions) {
    if (!isSheetPosition(position) || occupied.has(position)) throw new Error(invalidPositions);
    occupied.add(position);
    latest = Math.max(latest, position);
  }
  return latest;
}

function validateStartSlot(startSlot: SheetSettings['startSlot']): void {
  if (startSlot !== 0 && startSlot !== 1 && startSlot !== 2) throw new Error(invalidPositions);
}

function consecutivePositions(start: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 0 || start + count > MAX_SHEET_POSITIONS) {
    throw new Error(invalidPositions);
  }
  return Array.from({ length: count }, (_, index) => start + index);
}

export function resolvePositions(
  labelCount: number,
  startSlot: SheetSettings['startSlot'],
  slotIndices?: readonly number[],
): number[] {
  validateStartSlot(startSlot);
  if (!slotIndices) return consecutivePositions(startSlot, labelCount);
  if (slotIndices.length !== labelCount) throw new Error(invalidPositions);
  lastOccupiedPosition(slotIndices);
  return [...slotIndices];
}

export function positionSheetCount(positions: readonly number[]): number {
  return Math.floor(lastOccupiedPosition(positions) / POSITIONS_PER_SHEET) + 1;
}

export function moveToPosition(positions: readonly number[], labelIndex: number, targetPosition: number): number[] {
  lastOccupiedPosition(positions);
  if (!Number.isInteger(labelIndex) || labelIndex < 0 || labelIndex >= positions.length) {
    throw new Error('Escolha uma etiqueta para mover.');
  }
  if (!isSheetPosition(targetPosition)) throw new Error(invalidPositions);

  const targetIndex = positions.indexOf(targetPosition);
  const next = [...positions];
  if (targetIndex !== -1) next[targetIndex] = next[labelIndex];
  next[labelIndex] = targetPosition;
  return next;
}

export function appendPositions(
  currentPositions: readonly number[],
  addedCount: number,
  startSlot: SheetSettings['startSlot'],
): number[] {
  validateStartSlot(startSlot);
  const last = lastOccupiedPosition(currentPositions);
  const start = last < 0 ? startSlot : last + 1;
  return [...currentPositions, ...consecutivePositions(start, addedCount)];
}
