import { DEFAULT_SETTINGS, type SheetSettings } from './types.js';
import { validOffset } from './ui-state.js';

export const SETTINGS_KEY = 'folha-ctt.settings.v2';
const legacySettingsKey = 'folha-ctt.settings.v1';

function parseSettings(value: string | null): Record<string, unknown> | undefined {
  if (!value) return;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // A corrupt saved value must not prevent printing or legacy recovery.
  }
}

export function restoreSettings(storage?: Pick<Storage, 'getItem'>): SheetSettings {
  try {
    const source = storage ?? localStorage;
    const current = parseSettings(source.getItem(SETTINGS_KEY));
    const stored = current ?? parseSettings(source.getItem(legacySettingsKey));
    if (stored) {
      return {
        // The v1 app saved its old default automatically. Migrate it once to wide.
        layout: current?.layout === 'original' ? 'original' : DEFAULT_SETTINGS.layout,
        startSlot: stored.startSlot === 1 || stored.startSlot === 2 ? stored.startSlot : DEFAULT_SETTINGS.startSlot,
        offsetXmm: validOffset(stored.offsetXmm) ? stored.offsetXmm : DEFAULT_SETTINGS.offsetXmm,
        offsetYmm: validOffset(stored.offsetYmm) ? stored.offsetYmm : DEFAULT_SETTINGS.offsetYmm,
      };
    }
  } catch {
    // Storage can be unavailable in private or restricted browser sessions.
  }
  return { ...DEFAULT_SETTINGS };
}
