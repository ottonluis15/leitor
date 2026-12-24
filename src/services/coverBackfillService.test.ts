import { describe, expect, it } from 'vitest';
import { buildCoverUrl } from './bookProtocol';
import {
  computeCoverRenderScale,
  selectPdfCoverCandidates,
} from './coverBackfillService';
import type { BookItem } from '@/types/domain';

function makeBook(overrides: Partial<BookItem>): BookItem {
  return {
    id: 'b1',
    title: 'Teste',
    author: null,
    series: null,
    seriesIndex: null,
    publisher: null,
    language: null,
    description: null,
    isbn: null,
    publishedYear: null,
    format: 'pdf',
    mediaType: 'book',
    layoutType: 'fixed',
    fileName: 'teste.pdf',
    fileSize: 1024,
    fileStatus: 'available',
    sourceUri: '/teste.pdf',
    isInternalCopy: false,
    coverHash: null,
    coverRatio: null,
    pageCount: null,
    isFavorite: false,
    readStatus: 'unread',
    progressPct: 0,
    addedAt: 1,
    lastOpenedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

describe('buildCoverUrl', () => {
  it('inclui parâmetro de versão quando coverHash está presente', () => {
    expect(buildCoverUrl('abc', 'thumb', 'windows', 'deadbeef')).toBe(
      'http://book.localhost/cover/abc/thumb?v=deadbeef',
    );
    expect(buildCoverUrl('abc', 'detail', 'linux', null)).toBe(
      'book://localhost/cover/abc/detail',
    );
  });
});

describe('coverBackfillService helpers', () => {
  it('calcula escala proporcional para altura-alvo sem extrapolar largura', () => {
    expect(computeCoverRenderScale(600, 900, 720)).toBeCloseTo(0.8, 3);
    // Página muito larga é limitada por maxWidth = 1.4 * 720 = 1008
    expect(computeCoverRenderScale(1200, 600, 720)).toBeCloseTo(0.84, 3);
  });

  it('filtra apenas PDFs disponíveis sem capa e não tentados', () => {
    const books = [
      makeBook({ id: 'pdf-ok' }),
      makeBook({ id: 'pdf-with-cover', coverHash: 'aaa' }),
      makeBook({ id: 'pdf-missing', fileStatus: 'missing' }),
      makeBook({ id: 'pdf-tried' }),
      makeBook({ id: 'epub-no-cover', format: 'epub' }),
    ];
    const selected = selectPdfCoverCandidates(books, new Set(['pdf-tried']));
    expect(selected.map((b) => b.id)).toEqual(['pdf-ok']);
  });
});
