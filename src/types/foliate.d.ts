declare module '@foliate/epub.js' {
  export interface EpubLoader {
    loadText(name: string): Promise<string | null>;
    loadBlob(name: string, type?: string): Promise<Blob | null>;
    getSize(name: string): number;
    sha1?: (data: Uint8Array) => Promise<Uint8Array>;
  }

  export interface EpubTocItem {
    label: string;
    href: string;
    subitems?: EpubTocItem[] | null;
  }

  export interface EpubSection {
    id: string;
    href?: string;
    load: () => Promise<string>;
    unload: () => void;
    createDocument: () => Promise<Document>;
    size: number;
    linear?: string;
    cfi?: string;
  }

  export interface EpubMetadata {
    title?: string | Record<string, string>;
    author?: string | Array<{ name?: string | Record<string, string> }>;
    language?: string | string[];
    description?: string;
  }

  export class EPUB {
    constructor(loader: EpubLoader);
    init(): Promise<this>;
    metadata: EpubMetadata;
    toc?: EpubTocItem[];
    sections: EpubSection[];
    dir?: 'ltr' | 'rtl';
    rendition?: { layout?: string };
    resolveHref(href: string): { index: number; anchor: (doc: Document) => Range | Element | null } | null;
    splitTOCHref(href: string): [string, string | null];
    getTOCFragment(doc: Document, id: string): Element | null;
    destroy(): void;
  }
}

declare module '@foliate/epubcfi.js' {
  export function fromRange(range: Range): string;
  export function toRange(doc: Document, cfi: string): Range | null;
  export function parse(cfi: string): unknown;
}

declare module '@foliate/fb2.js' {
  export function makeFB2(blob: Blob): Promise<unknown>;
}

declare module '@foliate/mobi.js' {
  export class MOBI {
    constructor(options: { unzlib: (data: Uint8Array) => Uint8Array });
    open(file: Blob | File): Promise<unknown>;
  }
}

declare module '@foliate/vendor/fflate.js' {
  export function unzlibSync(data: Uint8Array): Uint8Array;
}

declare module '@foliate/overlayer.js' {
  export class Overlayer {
    static highlight(rects: DOMRectList | DOMRect[], options?: { color?: string }): SVGGElement;
    static underline(
      rects: DOMRectList | DOMRect[],
      options?: { color?: string; width?: number },
    ): SVGGElement;
  }
}

declare module '@foliate/progress.js' {
  export interface FoliateSectionLike {
    size: number;
    linear?: string;
  }

  export class SectionProgress {
    sizes: number[];
    sizeTotal: number;
    sectionFractions: number[];
    constructor(sections: FoliateSectionLike[], sizePerLoc: number, sizePerTimeUnit: number);
    getProgress(
      index: number,
      fractionInSection: number,
      pageFraction?: number,
    ): {
      fraction: number;
      section: { current: number; total: number };
      location: { current: number; next: number; total: number };
      time: { section: number; total: number };
    };
    getSection(fraction: number): [number, number];
  }

  export class TOCProgress {
    init(args: {
      toc: Array<{ label: string; href: string; subitems?: unknown[] }>;
      ids: string[];
      splitHref: (href: string) => [string, string?] | string[];
      getFragment: (doc: Document, id: string) => Element | null;
    }): Promise<void>;
    getProgress(index: number, range: Range | null): { label: string; href: string } | null | undefined;
  }
}

declare module '@foliate/view.js' {
  export interface FoliateRelocateDetail {
    fraction?: number;
    sectionFraction?: number;
    sectionPages?: { current: number; total: number } | null;
    sectionIndex?: number;
    section?: { current: number; total: number };
    cfi?: string;
    tocItem?: { label?: string; href?: string };
    pageItem?: { label?: string };
    location?: { current?: number; next?: number; total?: number };
    range?: Range;
  }

  export interface FoliateSearchResult {
    progress?: number;
    label?: string;
    subitems?: Array<{ cfi: string; excerpt: { pre: string; match: string; post: string } }>;
  }

  export interface FoliateRenderer extends HTMLElement {
    setStyles?: (css: string | [string, string]) => void;
    getContents?: () => Array<{ doc: Document; index: number }>;
  }

  export class View extends HTMLElement {
    book: {
      toc?: Array<{ label: string; href: string; subitems?: unknown[] }>;
      dir?: string;
      sections?: Array<{ id: string }>;
    };
    renderer: FoliateRenderer;
    isFixedLayout: boolean;
    open(book: unknown): Promise<void>;
    init(options?: { lastLocation?: string; showTextStart?: boolean }): Promise<void>;
    resolveNavigation?: (target: string | number) => {
      index: number;
      anchor?: (doc: Document) => Range | Element | null;
    } | null;
    getSectionFractions?: () => number[];
    goTo(target: string | number | { index: number }): Promise<void>;
    goToFraction(frac: number): Promise<void>;
    next(distance?: number): Promise<void>;
    prev(distance?: number): Promise<void>;
    getCFI(index: number, range?: Range): string;
    addAnnotation(annotation: { value: string; color?: string; note?: string }, remove?: boolean): Promise<unknown>;
    deleteAnnotation(annotation: { value: string }): Promise<unknown>;
    search(opts: { query: string }): AsyncGenerator<FoliateSearchResult | 'done', void, unknown>;
    clearSearch(): void;
  }
}
