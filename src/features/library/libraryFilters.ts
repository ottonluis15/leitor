import type { LibrarySortBy, SortDir } from '@/types/domain';

export function computeGridColumns(containerWidth: number): number {
  if (containerWidth >= 1280) return 6;
  if (containerWidth >= 1024) return 5;
  if (containerWidth >= 768) return 4;
  if (containerWidth >= 520) return 3;
  return 2;
}

export function defaultSortDirFor(sortBy: LibrarySortBy): SortDir {
  return sortBy === 'title' || sortBy === 'author' ? 'asc' : 'desc';
}
