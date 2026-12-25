export interface TocItem {
  label: string;
  href: string;
  pageNumber?: number | null;
  fraction?: number | null;
  subitems?: TocItem[];
}

export interface ReaderSearchHit {
  id: string;
  label: string;
  excerpt: string;
  locator: string;
}

export interface ReaderLocation {
  locatorType: 'cfi' | 'pdf_page' | 'comic_page' | 'txt_offset';
  locatorValue: string;
  chapterTitle: string | null;
  chapterHref?: string | null;
  chapterProgress?: number | null;
  currentPage: number | null;
  totalPages: number | null;
  percentage: number;
  fallbackFraction?: number | null;
}

export interface ReaderHandle {
  prev: () => void;
  next: () => void;
  prevChapter?: () => void;
  nextChapter?: () => void;
  goToPage?: (page: number) => void;
  goToLocator: (locator: string) => void;
  goToFraction: (fraction: number) => void;
  getPageThumbnail?: (pageNumber: number) => Promise<string | null>;
  search?: (query: string) => Promise<ReaderSearchHit[]>;
  clearSearch?: () => void;
}
