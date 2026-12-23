export interface TocItem {
  label: string;
  href: string;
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
  currentPage: number | null;
  totalPages: number | null;
  percentage: number;
}

export interface ReaderHandle {
  prev: () => void;
  next: () => void;
  goToLocator: (locator: string) => void;
  goToFraction: (fraction: number) => void;
  search?: (query: string) => Promise<ReaderSearchHit[]>;
  clearSearch?: () => void;
}
