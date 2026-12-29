import { describe, expect, it } from 'vitest';
import {
  buildDoublePageSpreads,
  computeLoadedPageWindow,
  findSpreadIndexForPage,
  isLandscapeDimension,
  orderSpreadPages,
} from '../spreadLayout';

describe('spreadLayout (Itens 4 e 6)', () => {
  it('detecta páginas horizontais corretamente', () => {
    expect(isLandscapeDimension(1600, 1000)).toBe(true);
    expect(isLandscapeDimension(1000, 1400)).toBe(false);
    expect(isLandscapeDimension(1000, 1000)).toBe(false);
  });

  it('isola páginas horizontais sem desalinhar os pares seguintes', () => {
    // 0:V, 1:V, 2:V, 3:H, 4:V, 5:V, 6:V
    const landscape = new Set([3]);
    const spreads = buildDoublePageSpreads(7, (p) => landscape.has(p), 0);
    expect(spreads).toEqual([
      { pages: [0, 1], isLandscapeSolo: false },
      { pages: [2], isLandscapeSolo: false },
      { pages: [3], isLandscapeSolo: true },
      { pages: [4, 5], isLandscapeSolo: false },
      { pages: [6], isLandscapeSolo: false },
    ]);
    expect(findSpreadIndexForPage(spreads, 3)).toBe(2);
    expect(findSpreadIndexForPage(spreads, 5)).toBe(3);
  });

  it('suporta páginas 1-based (PDF) e ordenação RTL (mangá)', () => {
    const landscape = new Set([1, 4]);
    const spreads = buildDoublePageSpreads(6, (p) => landscape.has(p), 1);
    expect(spreads).toEqual([
      { pages: [1], isLandscapeSolo: true },
      { pages: [2, 3], isLandscapeSolo: false },
      { pages: [4], isLandscapeSolo: true },
      { pages: [5, 6], isLandscapeSolo: false },
    ]);
    expect(orderSpreadPages([2, 3], false)).toEqual([2, 3]);
    expect(orderSpreadPages([2, 3], true)).toEqual([3, 2]);
  });

  it('garante par completo em página dupla mesmo com limite 1 e respeita orçamento 1..5', () => {
    const spreads = buildDoublePageSpreads(10, () => false, 0);
    const w1 = computeLoadedPageWindow({
      activePages: [2, 3],
      allSpreads: spreads,
      activeSpreadIndex: 1,
      totalPages: 10,
      baseIndex: 0,
      limit: 1,
    });
    expect(w1.ordered).toEqual([2, 3]);

    const w4 = computeLoadedPageWindow({
      activePages: [2, 3],
      allSpreads: spreads,
      activeSpreadIndex: 1,
      totalPages: 10,
      baseIndex: 0,
      limit: 4,
    });
    // Spread atual [2, 3] + próximo spread completo [4, 5]
    expect(w4.ordered).toEqual([2, 3, 4, 5]);

    const single3 = computeLoadedPageWindow({
      activePages: [5],
      totalPages: 10,
      baseIndex: 0,
      limit: 3,
    });
    // Atual (5) + próxima (6) + anterior (4)
    expect(single3.ordered).toEqual([5, 6, 4]);
  });
});
