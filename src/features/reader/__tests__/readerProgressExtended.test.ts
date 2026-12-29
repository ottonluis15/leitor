import { describe, expect, it } from 'vitest';
import {
  computeChapterProgressByPage,
  computeComicImageDimensions,
  computePdfContinuousWidth,
  computeReflowChapterProgress,
  computeTargetPageWidth,
  computeTocItemEndPage,
  formatPdfContinuousLocator,
  parsePdfLocator,
} from '../readerProgress';
import type { TocItem } from '../readerTypes';

describe('readerProgress extended (Itens 4, 7, 12, 13, 14)', () => {
  it('calcula dimensões de HQ corretamente para Largura, Altura e Original', () => {
    const stage = { width: 1200, height: 800 };
    const natural = { width: 1800, height: 2700 };

    // Largura: ocupa toda a largura do stage com proporção mantida
    const fitW = computeComicImageDimensions('width', stage, natural, 1, false);
    expect(fitW.width).toBe(1200);
    expect(fitW.height).toBe(1800);

    // Largura em página dupla: metade da largura (descontando gap de 4px)
    const fitWDouble = computeComicImageDimensions('width', stage, natural, 1, true);
    expect(fitWDouble.width).toBe(598);

    // Altura: página inteira cabe na altura útil (796px) sem cortar
    const fitH = computeComicImageDimensions('height', stage, natural, 1, false);
    expect(fitH.height).toBe(796);
    expect(fitH.width).toBeCloseTo(531, 0);

    // Original: tamanho natural real × zoom (sem limitar à tela!)
    const orig = computeComicImageDimensions('original', stage, natural, 1, false);
    expect(orig.width).toBe(1800);
    expect(orig.height).toBe(2700);

    const origZoom = computeComicImageDimensions('original', stage, natural, 1.5, false);
    expect(origZoom.width).toBe(2700);
    expect(origZoom.height).toBe(4050);
  });

  it('expande página para largura total em paisagem touch (Item 7)', () => {
    expect(computeTargetPageWidth(1920, false)).toBe(670);
    expect(computeTargetPageWidth(1280, false, { isTouchLandscape: true })).toBe(1280);
    expect(computeTargetPageWidth(844, false, { isTouchLandscape: true })).toBe(844);
  });

  it('calcula largura de PDF no modo Vertical (rolagem) para Largura, Altura e Original', () => {
    const stage = { width: 1000, height: 800 };
    const ratio = 0.707;
    const widthPt = 600;

    expect(computePdfContinuousWidth('width', stage, widthPt, ratio, 1)).toBe(1000);
    expect(computePdfContinuousWidth('width', stage, widthPt, ratio, 1.5)).toBe(1500);
    // Altura: (800 - 8) * 0.707 = 560 px
    expect(computePdfContinuousWidth('height', stage, widthPt, ratio, 1)).toBe(
      Math.round(792 * ratio),
    );
    // Original: 600pt * (96/72) = 800 px
    expect(computePdfContinuousWidth('original', stage, widthPt, ratio, 1)).toBe(800);
    expect(computePdfContinuousWidth('original', stage, widthPt, ratio, 1.25)).toBe(1000);
  });

  it('serializa e lê locator contínuo de PDF com offset vertical exato (Item 12)', () => {
    expect(formatPdfContinuousLocator(12, 0)).toBe('12');
    expect(formatPdfContinuousLocator(12, 0.354)).toBe('12@0.354');
    expect(parsePdfLocator('12')).toEqual({ page: 12, ratio: 0 });
    expect(parsePdfLocator('12@0.354')).toEqual({ page: 12, ratio: 0.354 });
    expect(parsePdfLocator(null)).toEqual({ page: 1, ratio: 0 });
  });

  it('calcula capítulo ativo, progresso do capítulo e vizinhos (Itens 13 e 14)', () => {
    const toc: TocItem[] = [
      { label: 'Cap 1', href: '1', pageNumber: 1 },
      {
        label: 'Cap 2',
        href: '11',
        pageNumber: 11,
        subitems: [{ label: 'Cap 2.1', href: '16', pageNumber: 16 }],
      },
      { label: 'Cap 3', href: '21', pageNumber: 21 },
    ];

    const res = computeChapterProgressByPage(toc, 13, 30);
    expect(res.item?.label).toBe('Cap 2');
    expect(res.prev?.label).toBe('Cap 1');
    expect(res.next?.label).toBe('Cap 2.1');
    // Cap 2 vai de 11..15 (5 páginas); na pág 13 está na 3ª -> 60%
    expect(res.progress).toBe(60);

    // Nó pai respeita hierarquia (Cap 2 vai até 20, sem truncar em Cap 2.1)
    expect(computeTocItemEndPage(toc, toc[1]!, 30, false)).toBe(20);

    // Modo contínuo com intraPageRatio
    const cont = computeChapterProgressByPage(toc, 11, 30, 0.5);
    expect(cont.progress).toBe(10); // (0 + 0.5) / 5 = 10%
  });

  it('calcula porcentagem real dentro do capítulo para refluíveis (EPUB, MOBI6, multi-seção)', () => {
    // MOBI6: múltiplos capítulos dentro da mesma seção (0.2..0.6)
    expect(
      computeReflowChapterProgress({
        bookFraction: 0.4,
        chapterStartFraction: 0.2,
        chapterEndFraction: 0.6,
      }),
    ).toBe(50);

    // Capítulo multi-seção (seções 1..2 de 4, pesos 0, 0.2, 0.5, 0.8, 1.0)
    expect(
      computeReflowChapterProgress({
        bookFraction: 0.5,
        chapterStartSection: 1,
        chapterEndSection: 2,
        sectionFractions: [0, 0.2, 0.5, 0.8, 1.0],
      }),
    ).toBe(50);

    // 1 capítulo = 1 seção (página 3 de 10 -> 30%)
    expect(
      computeReflowChapterProgress({
        bookFraction: 0.5,
        sectionPages: { current: 3, total: 10 },
      }),
    ).toBe(30);
  });
});
