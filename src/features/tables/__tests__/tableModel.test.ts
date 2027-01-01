import { describe, expect, it } from 'vitest';
import {
  DEFAULT_READING_FIELDS,
  filterReadingRows,
  getContrastTextColor,
  moveFieldByOffset,
  reorderFields,
  sortReadingRows,
  type ParsedReadingTableRow,
  type ReadingFieldDefinition,
} from '../tableModel';
import { computeAutoScrollVelocity, resolveDropColumnIndex } from '../columnDragMath';

const SAMPLE_FIELDS: ReadingFieldDefinition[] = [
  ...DEFAULT_READING_FIELDS,
  { id: 'vol', name: 'Volume', type: 'number' },
  { id: 'done', name: 'Comprado', type: 'checkbox' },
  { id: 'date', name: 'Data', type: 'date' },
];

const SAMPLE_ROWS: ParsedReadingTableRow[] = [
  {
    id: 'r1',
    tableId: 't1',
    bookId: null,
    rowOrder: 0,
    values: { title: 'Vagabond', status: 'reading', media_type: 'manga', notes: 'Samurai', vol: 12, done: true, date: '2026-10-01' },
    editedFields: [],
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'r2',
    tableId: 't1',
    bookId: null,
    rowOrder: 1,
    values: { title: 'Duna', status: 'finished', media_type: 'book', notes: 'Ficção', vol: 2, done: false, date: '2026-08-15' },
    editedFields: [],
    createdAt: 2,
    updatedAt: 2,
  },
  {
    id: 'r3',
    tableId: 't1',
    bookId: null,
    rowOrder: 2,
    values: { title: 'Batman Ano Um', status: 'want', media_type: 'comic', notes: '', vol: '', done: false, date: '' },
    editedFields: [],
    createdAt: 3,
    updatedAt: 3,
  },
];

describe('tableModel (Tabelas de leitura v0.6.0)', () => {
  it('filtra por busca textual (incluindo rótulo de select) e por filtros de seleção', () => {
    expect(filterReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, 'mangá', {})).toHaveLength(1);
    expect(filterReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, 'samurai', {})[0]?.id).toBe('r1');
    expect(
      filterReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, '', { status: 'finished' })[0]?.id,
    ).toBe('r2');
    expect(
      filterReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, '', { media_type: 'comic' })[0]?.id,
    ).toBe('r3');
  });

  it('ordena texto, número, data e checkbox mantendo vazios no final', () => {
    const byNumAsc = sortReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, {
      fieldId: 'vol',
      direction: 'asc',
    });
    expect(byNumAsc.map((r) => r.id)).toEqual(['r2', 'r1', 'r3']);

    const byTitleAsc = sortReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, {
      fieldId: 'title',
      direction: 'asc',
    });
    expect(byTitleAsc.map((r) => r.id)).toEqual(['r3', 'r2', 'r1']);

    const byDateAsc = sortReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, {
      fieldId: 'date',
      direction: 'asc',
    });
    expect(byDateAsc.map((r) => r.id)).toEqual(['r2', 'r1', 'r3']);

    const byDoneDesc = sortReadingRows(SAMPLE_ROWS, SAMPLE_FIELDS, {
      fieldId: 'done',
      direction: 'desc',
    });
    expect(byDoneDesc[0]?.id).toBe('r1');
  });

  it('reordena colunas via arraste e por deslocamento esquerda/direita', () => {
    const ids = reorderFields(DEFAULT_READING_FIELDS, 'notes', 'status').map((f) => f.id);
    expect(ids).toEqual(['title', 'notes', 'status', 'media_type']);

    const shifted = moveFieldByOffset(DEFAULT_READING_FIELDS, 'media_type', -1).map((f) => f.id);
    expect(shifted).toEqual(['title', 'media_type', 'status', 'notes']);
  });

  it('seleciona cor de texto contrastante sobre opções coloridas', () => {
    expect(getContrastTextColor('#000000')).toBe('#FFFFFF');
    expect(getContrastTextColor('#FFFFFF')).toBe('#141414');
    expect(getContrastTextColor('#FACC15')).toBe('#141414');
  });

  it('resolve coluna de destino e velocidade de auto-scroll no arraste de campos', () => {
    const cols = [
      { id: 'title', left: 48, width: 200 },
      { id: 'status', left: 248, width: 150 },
      { id: 'media_type', left: 398, width: 150 },
      { id: 'notes', left: 548, width: 220 },
    ];
    expect(resolveDropColumnIndex(100, cols)).toBe('title');
    expect(resolveDropColumnIndex(260, cols)).toBe('status');
    expect(resolveDropColumnIndex(450, cols)).toBe('media_type');
    expect(resolveDropColumnIndex(900, cols)).toBe('notes');
    expect(resolveDropColumnIndex(100, [])).toBeNull();

    expect(computeAutoScrollVelocity(200, 0, 500)).toBe(0);
    expect(computeAutoScrollVelocity(10, 0, 500, 56, 14)).toBeLessThan(0);
    expect(computeAutoScrollVelocity(490, 0, 500, 56, 14)).toBeGreaterThan(0);
    expect(computeAutoScrollVelocity(0, 0, 500, 56, 14)).toBe(-14);
    expect(computeAutoScrollVelocity(500, 0, 500, 56, 14)).toBe(14);
  });
});
