import { POSITIONS_PER_SHEET } from './placement.js';

type SheetBounds = { left: number; top: number; width: number; height: number };

export function exceedsDragThreshold(deltaX: number, deltaY: number): boolean {
  return Math.hypot(deltaX, deltaY) >= 6;
}

export function positionAtPointer(bounds: SheetBounds, clientX: number, clientY: number, pageIndex: number): number | undefined {
  const x = clientX - bounds.left;
  const y = clientY - bounds.top;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return;
  return pageIndex * POSITIONS_PER_SHEET + Math.floor(y / (bounds.height / POSITIONS_PER_SHEET));
}
