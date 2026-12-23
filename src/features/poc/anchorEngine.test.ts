import {
  hasLayoutDiverged,
  normalizePoint,
  projectPoint,
  resolveQuoteAnchor,
} from './anchorEngine';

describe('anchorEngine', () => {
  it('recupera grifo exato usando prefixo e sufixo mesmo quando CFI/offset falha', () => {
    const text = 'O vento passou. O silêncio voltou depressa. Mais tarde, o silêncio voltou de novo.';
    const resolved = resolveQuoteAnchor(
      text,
      {
        primaryCfi: 'epubcfi(/invalid)',
        quoteExact: 'o silêncio voltou',
        quotePrefix: 'Mais tarde, ',
        quoteSuffix: ' de novo.',
      },
      999,
    );

    expect(resolved).not.toBeNull();
    expect(resolved?.method).toBe('quote_with_context');
    expect(text.slice(resolved?.start, resolved?.end)).toBe('o silêncio voltou');
    expect(resolved?.start).toBeGreaterThan(45);
  });

  it('usa o offset primário quando corresponde ao trecho esperado', () => {
    const text = 'Era uma manhã tranquila em Lisboa.';
    const resolved = resolveQuoteAnchor(
      text,
      {
        primaryCfi: 'epubcfi(/6/2!/4/2/1:8,/4/2/1:23)',
        quoteExact: 'manhã tranquila',
        quotePrefix: 'Era uma ',
        quoteSuffix: ' em Lisboa.',
      },
      8,
    );
    expect(resolved).toEqual({ start: 8, end: 23, method: 'cfi_offset' });
  });

  it('normaliza e projeta pontos de desenho entre tamanhos de tela diferentes', () => {
    const norm = normalizePoint(250, 150, { left: 100, top: 50, width: 300, height: 400 });
    expect(norm.x).toBeCloseTo(0.5, 4);
    expect(norm.y).toBeCloseTo(0.25, 4);

    const projected = projectPoint(norm, 600, 800);
    expect(projected.x).toBeCloseTo(300, 4);
    expect(projected.y).toBeCloseTo(200, 4);
  });

  it('detecta divergência de layout acima de 25% para desenhos ancorados em EPUB refluível', () => {
    const origin = { containerWidth: 500, containerHeight: 300, fontSizePx: 18 };
    expect(hasLayoutDiverged({ containerWidth: 520, containerHeight: 300, fontSizePx: 19 }, origin)).toBe(false);
    expect(hasLayoutDiverged({ containerWidth: 500, containerHeight: 300, fontSizePx: 26 }, origin)).toBe(true);
    expect(hasLayoutDiverged({ containerWidth: 280, containerHeight: 420, fontSizePx: 18 }, origin)).toBe(true);
  });
});
