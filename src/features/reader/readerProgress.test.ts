import { describe, expect, it } from 'vitest';
import {
  computePagePercentage,
  computeTargetPageWidth,
  findCenteredPageNumber,
  formatPageProgressLabel,
  pageFromFraction,
} from './readerProgress';

describe('readerProgress', () => {
  it('computes consistent percentage and fraction conversion', () => {
    expect(computePagePercentage(1, 10)).toBe(10);
    expect(computePagePercentage(10, 10)).toBe(100);
    expect(computePagePercentage(15, 10)).toBe(100);
    expect(computePagePercentage(0, 10)).toBe(10);
    expect(computePagePercentage(1, 0)).toBe(0);

    expect(pageFromFraction(0, 10)).toBe(1);
    expect(pageFromFraction(0.5, 10)).toBe(5);
    expect(pageFromFraction(1, 10)).toBe(10);
    expect(pageFromFraction(1.5, 10)).toBe(10);
    expect(pageFromFraction(0.3, 0)).toBe(1);
  });

  it('formats consistent page progress label', () => {
    expect(formatPageProgressLabel(null)).toBe('0%');
    expect(
      formatPageProgressLabel({ currentPage: 12, totalPages: 110, percentage: 10.9 }),
    ).toBe('Página 12 de 110 · 11%');
    expect(
      formatPageProgressLabel({ currentPage: null, totalPages: null, percentage: 42.4 }),
    ).toBe('42%');
  });

  it('finds the centered page in continuous scroll including gaps', () => {
    const pages = [
      { page: 1, top: 0, height: 800 },
      { page: 2, top: 820, height: 800 },
      { page: 3, top: 1640, height: 800 },
    ];
    // Centro em 400 -> dentro da página 1
    expect(findCenteredPageNumber(0, 800, pages)).toBe(1);
    // Centro em 1100 -> dentro da página 2
    expect(findCenteredPageNumber(700, 800, pages)).toBe(2);
    // Centro em 810 -> no gap entre página 1 e 2 (400 vs 1220 -> mais próxima é 1)
    expect(findCenteredPageNumber(410, 800, pages)).toBe(1);
    // Centro em 1630 -> no gap entre 2 e 3 (1220 vs 2040 -> empate, mantém primeira = 2)
    expect(findCenteredPageNumber(1230, 800, pages)).toBe(2);
  });

  it('computes target page width (~670px desktop, full width mobile)', () => {
    expect(computeTargetPageWidth(1920, false)).toBe(670);
    expect(computeTargetPageWidth(1280, false)).toBe(670);
    expect(computeTargetPageWidth(390, true)).toBe(390);
    expect(computeTargetPageWidth(500, false)).toBe(500);
  });
});
