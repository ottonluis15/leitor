import { computeContrastRatio, meetsWcagAA, BUILTIN_THEMES, buildCustomTheme } from './themes';

describe('temas e contraste WCAG AA', () => {
  it('todos os 4 temas integrados atendem WCAG AA para texto normal, muted e destaque', () => {
    for (const palette of Object.values(BUILTIN_THEMES)) {
      expect(meetsWcagAA(palette.text, palette.bg), `${palette.id} text/bg`).toBe(true);
      expect(meetsWcagAA(palette.textMuted, palette.bg), `${palette.id} muted/bg`).toBe(true);
      expect(meetsWcagAA(palette.accentText, palette.bg), `${palette.id} accentText/bg`).toBe(true);
      expect(
        meetsWcagAA(palette.onAccent, palette.accentSolid),
        `${palette.id} onAccent/accentSolid`,
      ).toBe(true);
      // Componente gráfico de destaque deve passar >= 3:1
      expect(
        computeContrastRatio(palette.accent, palette.bg),
        `${palette.id} accent UI >= 3:1`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('constrói tema personalizado calculando cor de texto sobre o destaque', () => {
    const custom = buildCustomTheme({
      bg: '#102030',
      text: '#F2F4F8',
      accent: '#E07A5F',
    });
    expect(custom.id).toBe('custom');
    expect(computeContrastRatio(custom.onAccent, custom.accentSolid)).toBeGreaterThanOrEqual(4.5);
  });

  it('reprova combinação com contraste insuficiente', () => {
    expect(meetsWcagAA('#CCCCCC', '#FFFFFF')).toBe(false);
    expect(computeContrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
  });
});
