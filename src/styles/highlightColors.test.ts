import { getHighlightColor, HIGHLIGHT_COLORS } from './highlightColors';

describe('highlightColors', () => {
  it('expõe 5 cores de grifo distintas com fallback seguro', () => {
    expect(HIGHLIGHT_COLORS).toHaveLength(5);
    expect(getHighlightColor('sage').id).toBe('sage');
    expect(getHighlightColor('desconhecida').id).toBe('amber');
  });
});
