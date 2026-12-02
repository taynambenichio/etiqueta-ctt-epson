export type LayoutMode = 'original' | 'wide';

export interface LabelItem {
  id: string;
  fileName: string;
  pageIndex: number;
  trackingCode: string;
  sourceBytes: Uint8Array;
}

export interface ImportResult {
  labels: LabelItem[];
  warnings: string[];
}

export interface SheetSettings {
  layout: LayoutMode;
  startSlot: 0 | 1 | 2;
  offsetXmm: number;
  offsetYmm: number;
}

export interface ProgressInfo {
  current: number;
  total: number;
  message: string;
}

export type ProgressCallback = (progress: ProgressInfo) => void;

export const DEFAULT_SETTINGS: SheetSettings = {
  layout: 'original', startSlot: 0, offsetXmm: 0, offsetYmm: 0,
};
