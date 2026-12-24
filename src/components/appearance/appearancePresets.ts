import type { AppSettings, SavedAppearancePreset } from '@/types/domain';

export function createAppearancePreset(
  settings: AppSettings,
  rawName: string,
  now = Date.now(),
): { preset: SavedAppearancePreset; nextList: SavedAppearancePreset[] } {
  const name = rawName.trim();
  if (!name) {
    throw new Error('Dê um nome para salvar esta aparência.');
  }
  const existing = settings.savedAppearances ?? [];
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`Já existe uma aparência chamada "${name}".`);
  }
  const preset: SavedAppearancePreset = {
    id: `preset-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    themeId: settings.themeId,
    customTheme: { ...settings.customTheme },
    readerPrefs: { ...settings.readerPrefs },
    createdAt: now,
  };
  return { preset, nextList: [...existing, preset] };
}

export function applyAppearancePresetToSettings(
  settings: AppSettings,
  presetId: string,
): Partial<AppSettings> | null {
  const found = (settings.savedAppearances ?? []).find((p) => p.id === presetId);
  if (!found) return null;
  return {
    themeId: found.themeId,
    customTheme: { ...found.customTheme },
    readerPrefs: { ...found.readerPrefs },
    activeAppearanceId: found.id,
  };
}

export function renameAppearancePresetInList(
  list: SavedAppearancePreset[],
  presetId: string,
  rawName: string,
): SavedAppearancePreset[] {
  const name = rawName.trim();
  if (!name) {
    throw new Error('O nome da aparência não pode ficar vazio.');
  }
  if (list.some((p) => p.id !== presetId && p.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`Já existe uma aparência chamada "${name}".`);
  }
  return list.map((p) => (p.id === presetId ? { ...p, name } : p));
}

export function deleteAppearancePresetFromList(
  list: SavedAppearancePreset[],
  activeId: string | null | undefined,
  presetId: string,
): { nextList: SavedAppearancePreset[]; nextActiveId: string | null } {
  return {
    nextList: list.filter((p) => p.id !== presetId),
    nextActiveId: activeId === presetId ? null : (activeId ?? null),
  };
}
