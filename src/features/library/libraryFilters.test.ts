import { computeGridColumns, defaultSortDirFor } from './libraryFilters';

describe('libraryFilters', () => {
  it('calcula colunas responsivas para a grade virtualizada', () => {
    expect(computeGridColumns(360)).toBe(2);
    expect(computeGridColumns(560)).toBe(3);
    expect(computeGridColumns(800)).toBe(4);
    expect(computeGridColumns(1100)).toBe(5);
  });

  it('escolhe direção padrão intuitiva por critério de ordenação', () => {
    expect(defaultSortDirFor('title')).toBe('asc');
    expect(defaultSortDirFor('author')).toBe('asc');
    expect(defaultSortDirFor('recent')).toBe('desc');
    expect(defaultSortDirFor('added')).toBe('desc');
    expect(defaultSortDirFor('progress')).toBe('desc');
  });
});
