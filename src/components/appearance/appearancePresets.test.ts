import { describe, expect, it } from 'vitest';
import {
  applyAppearancePresetToSettings,
  createAppearancePreset,
  deleteAppearancePresetFromList,
  renameAppearancePresetInList,
} from './appearancePresets';
import type { AppSettings } from '@/types/domain';

const baseSettings: AppSettings = {
  onboardingCompleted: true,
  themeId: 'custom',
  customTheme: { bg: '#101418', text: '#E8EDF2', accent: '#D97757' },
  locale: 'pt-BR',
  libraryViewMode: 'grid',
  sidebarCollapsed: false,
  readerPrefs: {
    flowMode: 'paginated',
    pageTurnAnimation: true,
    fontFamily: 'literata',
    fontSizePx: 20,
    fontWeight: 400,
    lineHeight: 1.75,
    marginSize: 'large',
    textAlign: 'justify',
    defaultMangaRtl: true,
    brightness: 1,
    useSystemBrightness: true,
    lightTemperature: 0,
    pagesLoadedAtOnce: 3,
  },
  savedAppearances: [],
  activeAppearanceId: null,
};

describe('appearancePresets', () => {
  it('cria, aplica, renomeia e exclui aparências salvas validando duplicados', () => {
    const { preset, nextList } = createAppearancePreset(baseSettings, 'Noite Fria', 1000);
    expect(preset.name).toBe('Noite Fria');
    expect(nextList).toHaveLength(1);

    const withPreset: AppSettings = {
      ...baseSettings,
      themeId: 'light',
      savedAppearances: nextList,
    };
    expect(() => createAppearancePreset(withPreset, 'noite fria', 2000)).toThrow(/Já existe/);

    const patch = applyAppearancePresetToSettings(withPreset, preset.id);
    expect(patch?.themeId).toBe('custom');
    expect(patch?.customTheme?.bg).toBe('#101418');
    expect(patch?.readerPrefs?.fontSizePx).toBe(20);
    expect(patch?.activeAppearanceId).toBe(preset.id);

    const renamed = renameAppearancePresetInList(nextList, preset.id, 'Modo Escuro Suave');
    expect(renamed[0]?.name).toBe('Modo Escuro Suave');

    const { nextList: afterDel, nextActiveId } = deleteAppearancePresetFromList(
      renamed,
      preset.id,
      preset.id,
    );
    expect(afterDel).toHaveLength(0);
    expect(nextActiveId).toBeNull();
  });
});
