import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { EPUB } from '@foliate/epub.js';
import { makeFB2 } from '@foliate/fb2.js';
import { MOBI } from '@foliate/mobi.js';
import { unzlibSync } from '@foliate/vendor/fflate.js';
import { Overlayer } from '@foliate/overlayer.js';
import '@foliate/view.js';
import type { FoliateRelocateDetail, View } from '@foliate/view.js';
import { AlertCircle } from 'lucide-react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { buildEpubEntryUrl, buildRawBookUrl } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { getHighlightColor } from '@/styles/highlightColors';
import { computeContrastRatio, type ThemePalette } from '@/styles/themes';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import type { AnnotationItem, BookItem, ReaderFlowMode, ReaderPreferences } from '@/types/domain';
import type { TextSelectionInfo } from '@/components/annotations/HighlightPopover';
import { buildReflowCss } from '../readerStyles';
import { createTxtFoliateBook, type TxtFoliateBook } from '../txtBookAdapter';
import type { ReaderHandle, ReaderLocation, ReaderSearchHit, TocItem } from '../readerTypes';

interface ReflowEngineProps {
  book: BookItem;
  palette: ThemePalette;
  prefs: ReaderPreferences;
  flowMode: ReaderFlowMode;
  initialLocator: string | null;
  annotations: AnnotationItem[];
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded: (toc: TocItem[]) => void;
  onCenterTap: () => void;
  onSideTap: (side: 'left' | 'right') => void;
  onTextSelected?: (selection: TextSelectionInfo | null) => void;
  onAnnotationClick?: (annotation: AnnotationItem) => void;
}

function mapTocItems(items: Array<{ label: string; href: string; subitems?: unknown[] }> = []): TocItem[] {
  return items.map((item) => ({
    label: item.label,
    href: item.href,
    subitems: Array.isArray(item.subitems)
      ? mapTocItems(item.subitems as Array<{ label: string; href: string; subitems?: unknown[] }>)
      : undefined,
  }));
}

export const ReflowEngine = forwardRef<ReaderHandle, ReflowEngineProps>(function ReflowEngine(
  {
    book,
    palette,
    prefs,
    flowMode,
    initialLocator,
    annotations,
    onLocationChange,
    onTocLoaded,
    onCenterTap,
    onSideTap,
    onTextSelected,
    onAnnotationClick,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<View | null>(null);
  const txtBookRef = useRef<TxtFoliateBook | null>(null);
  const lastLocRef = useRef<ReaderLocation | null>(null);
  const appliedHighlightsRef = useRef<Set<string>>(new Set());
  const lastSelectionAtRef = useRef(0);
  const systemReduced = useReducedMotion();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentLocatorKey, setCurrentLocatorKey] = useState('page-1');

  const callbacksRef = useRef({
    onLocationChange,
    onTocLoaded,
    onCenterTap,
    onSideTap,
    onTextSelected,
    onAnnotationClick,
    annotations,
  });
  useEffect(() => {
    callbacksRef.current = {
      onLocationChange,
      onTocLoaded,
      onCenterTap,
      onSideTap,
      onTextSelected,
      onAnnotationClick,
      annotations,
    };
  });

  useImperativeHandle(ref, () => ({
    prev: () => {
      void viewRef.current?.prev();
    },
    next: () => {
      void viewRef.current?.next();
    },
    goToLocator: (locator: string) => {
      void viewRef.current?.goTo(locator);
    },
    goToFraction: (fraction: number) => {
      void viewRef.current?.goToFraction(Math.max(0, Math.min(1, fraction)));
    },
    search: async (query: string): Promise<ReaderSearchHit[]> => {
      const view = viewRef.current;
      if (!view) return [];
      const hits: ReaderSearchHit[] = [];
      let counter = 0;
      for await (const res of view.search({ query })) {
        if (res === 'done') break;
        if (res.subitems) {
          for (const sub of res.subitems) {
            counter += 1;
            hits.push({
              id: `${sub.cfi}-${counter}`,
              label: res.label || 'Resultado',
              excerpt: `${sub.excerpt.pre}${sub.excerpt.match}${sub.excerpt.post}`,
              locator: sub.cfi,
            });
            if (hits.length >= 100) return hits;
          }
        }
      }
      return hits;
    },
    clearSearch: () => {
      viewRef.current?.clearSearch();
    },
  }));

  // Monta e abre o livro no <foliate-view>
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;

    const view = document.createElement('foliate-view') as View;
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.display = 'block';
    host.innerHTML = '';
    host.appendChild(view);
    viewRef.current = view;

    const handleRelocate = (ev: Event) => {
      const detail = (ev as CustomEvent<FoliateRelocateDetail>).detail;
      const pct = Math.max(0, Math.min(100, (detail.fraction ?? 0) * 100));
      const loc: ReaderLocation = {
        locatorType: 'cfi',
        locatorValue: detail.cfi ?? String(detail.fraction ?? 0),
        chapterTitle: detail.tocItem?.label ?? null,
        currentPage: detail.location?.current !== undefined ? detail.location.current + 1 : null,
        totalPages: detail.location?.total ?? null,
        percentage: pct,
      };
      lastLocRef.current = loc;
      setCurrentLocatorKey(loc.locatorValue || 'page-1');
      callbacksRef.current.onLocationChange(loc);
    };

    const handleDrawAnnotation = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          draw: (func: typeof Overlayer.highlight, opts?: { color?: string }) => void;
          annotation: { value: string; color?: string };
        }>
      ).detail;
      const token = getHighlightColor(detail.annotation.color ?? 'amber');
      detail.draw(Overlayer.highlight, { color: token.soft });
    };

    const handleCreateOverlay = () => {
      for (const ann of callbacksRef.current.annotations) {
        if ((ann.kind === 'highlight' || ann.kind === 'note') && ann.locatorType === 'cfi') {
          void view.addAnnotation({ value: ann.locatorValue, color: ann.color });
        }
      }
    };

    const handleShowAnnotation = (ev: Event) => {
      const detail = (ev as CustomEvent<{ value: string }>).detail;
      const match = callbacksRef.current.annotations.find((a) => a.locatorValue === detail.value);
      if (match) callbacksRef.current.onAnnotationClick?.(match);
    };

    const handleLoad = (ev: Event) => {
      const { doc, index } = (ev as CustomEvent<{ doc: Document; index: number }>).detail ?? {};
      if (!doc) return;

      const emitSelection = () => {
        const sel = doc.defaultView?.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const quoteExact = sel.toString().trim();
        if (!quoteExact) return;

        const range = sel.getRangeAt(0);
        let cfi: string;
        try {
          cfi = view.getCFI(index, range) || '';
        } catch {
          cfi = '';
        }
        const rect = range.getBoundingClientRect();
        const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect();
        const left = (frameRect?.left ?? 0) + rect.left;
        const top = (frameRect?.top ?? 0) + rect.top;
        const right = (frameRect?.left ?? 0) + rect.right;
        const bottom = (frameRect?.top ?? 0) + rect.bottom;
        const x = left + rect.width / 2;
        const y = top;

        // Contexto antes/depois (TextQuoteSelector)
        const containerText = range.commonAncestorContainer.textContent ?? '';
        const foundIdx = containerText.indexOf(quoteExact);
        const quotePrefix = foundIdx > 0 ? containerText.slice(Math.max(0, foundIdx - 32), foundIdx) : '';
        const quoteSuffix =
          foundIdx >= 0
            ? containerText.slice(foundIdx + quoteExact.length, foundIdx + quoteExact.length + 32)
            : '';

        if (!cfi) {
          cfi = `quote:${index}:${Math.max(0, foundIdx)}`;
        }

        lastSelectionAtRef.current = performance.now();
        callbacksRef.current.onTextSelected?.({
          locatorType: 'cfi',
          locatorValue: cfi,
          quoteExact,
          quotePrefix,
          quoteSuffix,
          chapterTitle: lastLocRef.current?.chapterTitle ?? null,
          pageNumber: lastLocRef.current?.currentPage ?? null,
          percentage: lastLocRef.current?.percentage ?? null,
          x,
          y,
          selectionRect: { left, top, right, bottom },
        });
      };

      doc.addEventListener('mouseup', () => {
        window.setTimeout(emitSelection, 20);
      });
      doc.addEventListener('touchend', () => {
        window.setTimeout(emitSelection, 60);
      });

      doc.addEventListener('click', (clickEv: MouseEvent) => {
        const target = clickEv.target as HTMLElement | null;
        if (target?.closest('a')) return;
        // Ignora click residual logo após soltar o mouse/dedo em uma seleção.
        if (performance.now() - lastSelectionAtRef.current < 320) return;
        const selection = doc.defaultView?.getSelection()?.toString() ?? '';
        if (selection.trim().length > 0) return;

        callbacksRef.current.onTextSelected?.(null);
        const w = doc.defaultView?.innerWidth || window.innerWidth;
        const ratio = clickEv.clientX / Math.max(w, 1);
        if (ratio < 0.25) callbacksRef.current.onSideTap('left');
        else if (ratio > 0.75) callbacksRef.current.onSideTap('right');
        else callbacksRef.current.onCenterTap();
      });
    };

    view.addEventListener('relocate', handleRelocate);
    view.addEventListener('load', handleLoad);
    view.addEventListener('draw-annotation', handleDrawAnnotation);
    view.addEventListener('create-overlay', handleCreateOverlay);
    view.addEventListener('show-annotation', handleShowAnnotation);

    const openBook = async () => {
      setLoading(true);
      setError(null);
      try {
        let foliateBook: unknown;

        if (book.format === 'epub') {
          const loader = {
            loadText: async (entryName: string): Promise<string | null> => {
              const res = await fetch(buildEpubEntryUrl(book.id, entryName));
              return res.ok ? res.text() : null;
            },
            loadBlob: async (entryName: string, type?: string): Promise<Blob | null> => {
              const res = await fetch(buildEpubEntryUrl(book.id, entryName));
              if (!res.ok) return null;
              const buf = await res.arrayBuffer();
              return new Blob([buf], { type: type ?? res.headers.get('content-type') ?? undefined });
            },
            getSize: () => 0,
          };
          foliateBook = await new EPUB(loader).init();
        } else if (book.format === 'mobi' || book.format === 'azw3') {
          const res = await fetch(buildRawBookUrl(book.id));
          if (!res.ok) throw new Error(`Falha ao carregar ${book.format.toUpperCase()} (${res.status})`);
          const blob = await res.blob();
          const file = new File([blob], book.fileName);
          foliateBook = await new MOBI({ unzlib: unzlibSync }).open(file);
        } else if (book.format === 'fb2') {
          const res = await fetch(buildRawBookUrl(book.id));
          if (!res.ok) throw new Error(`Falha ao carregar FB2 (${res.status})`);
          const blob = await res.blob();
          foliateBook = await makeFB2(blob);
        } else if (book.format === 'txt') {
          const doc = await tauriApi.readTxtDocument(book.id);
          const adapted = createTxtFoliateBook(book.title, book.author, doc);
          txtBookRef.current = adapted;
          foliateBook = adapted;
        } else {
          throw new Error(`Formato não refluível: ${book.format}`);
        }

        if (cancelled) return;
        await view.open(foliateBook);
        if (cancelled) return;

        // Aplica modo e animação antes de posicionar
        view.renderer.setAttribute('flow', flowMode === 'scrolled' ? 'scrolled' : 'paginated');
        if (prefs.pageTurnAnimation && !systemReduced) {
          view.renderer.setAttribute('animated', '');
        } else {
          view.renderer.removeAttribute('animated');
        }
        view.renderer.setStyles?.(buildReflowCss(palette, prefs));

        if (initialLocator && initialLocator.startsWith('epubcfi(')) {
          await view.init({ lastLocation: initialLocator });
        } else {
          await view.init({ showTextStart: true });
        }

        callbacksRef.current.onTocLoaded(mapTocItems(view.book.toc));
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    };

    void openBook();

    return () => {
      cancelled = true;
      view.removeEventListener('relocate', handleRelocate);
      view.removeEventListener('load', handleLoad);
      view.removeEventListener('draw-annotation', handleDrawAnnotation);
      view.removeEventListener('create-overlay', handleCreateOverlay);
      view.removeEventListener('show-annotation', handleShowAnnotation);
      txtBookRef.current?.destroy();
      txtBookRef.current = null;
      viewRef.current = null;
      host.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.format]);

  // Sincroniza grifos criados/removidos com o Overlayer do foliate-js
  useEffect(() => {
    const view = viewRef.current;
    if (!view || loading) return;

    const currentCfis = new Set(
      annotations
        .filter((a) => (a.kind === 'highlight' || a.kind === 'note') && a.locatorType === 'cfi')
        .map((a) => `${a.locatorValue}::${a.color}`),
    );

    for (const prevKey of appliedHighlightsRef.current) {
      if (!currentCfis.has(prevKey)) {
        const cfi = prevKey.split('::')[0]!;
        void view.deleteAnnotation({ value: cfi });
        appliedHighlightsRef.current.delete(prevKey);
      }
    }

    for (const ann of annotations) {
      if ((ann.kind === 'highlight' || ann.kind === 'note') && ann.locatorType === 'cfi') {
        const key = `${ann.locatorValue}::${ann.color}`;
        if (!appliedHighlightsRef.current.has(key)) {
          appliedHighlightsRef.current.add(key);
          void view.addAnnotation({ value: ann.locatorValue, color: ann.color });
        }
      }
    }
  }, [annotations, loading]);

  // Atualiza estilos, tema, fluxo e animação em tempo real sem reabrir o arquivo
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !view.renderer) return;
    view.renderer.setAttribute('flow', flowMode === 'scrolled' ? 'scrolled' : 'paginated');
    if (prefs.pageTurnAnimation && !systemReduced) {
      view.renderer.setAttribute('animated', '');
    } else {
      view.renderer.removeAttribute('animated');
    }
    view.renderer.setStyles?.(buildReflowCss(palette, prefs));
  }, [palette, prefs, flowMode, systemReduced]);

  const isLightThemeBg = computeContrastRatio(palette.bg, '#000000') >= 5;

  return (
    <div className="relative h-full w-full" style={{ backgroundColor: palette.bg }}>
      <div ref={hostRef} className="h-full w-full" />
      <PageInkOverlay
        locatorKey={currentLocatorKey}
        isLightBackground={isLightThemeBg}
        isReflowable
        fontSizePx={prefs.fontSizePx}
      />
      {loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-bg/90 text-sm text-text-muted">
          Abrindo {book.format.toUpperCase()}...
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
          <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
          <p className="max-w-md text-sm text-danger">{error}</p>
        </div>
      )}
    </div>
  );
});
