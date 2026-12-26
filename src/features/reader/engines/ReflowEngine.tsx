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
import { computeVisibleTapRatio, flattenToc } from '../readerProgress';
import { buildReflowCss } from '../readerStyles';
import { createTxtFoliateBook, type TxtFoliateBook } from '../txtBookAdapter';
import type { ReaderHandle, ReaderLocation, ReaderSearchHit, TocItem } from '../readerTypes';

interface ReflowEngineProps {
  book: BookItem;
  palette: ThemePalette;
  prefs: ReaderPreferences;
  flowMode: ReaderFlowMode;
  doublePage?: boolean;
  initialLocator: string | null;
  initialPercentage?: number | null;
  tempOverlayColor?: string | null;
  isOledTheme?: boolean;
  annotations: AnnotationItem[];
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded: (toc: TocItem[]) => void;
  onCenterTap: () => void;
  onSideTap: (side: 'left' | 'right') => void;
  onTextSelected?: (selection: TextSelectionInfo | null) => void;
  onAnnotationClick?: (annotation: AnnotationItem) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onDoubleTapZoom?: (dir: 'in' | 'out') => void;
}

const MAX_SINGLE_GET_BYTES = 60 * 1024 * 1024;
const RANGE_CHUNK_BYTES = 4 * 1024 * 1024;

async function fetchRawBookBlob(url: string, knownFileSize: number): Promise<Blob> {
  if (knownFileSize <= 0 || knownFileSize <= MAX_SINGLE_GET_BYTES) {
    const res = await fetch(url);
    if (res.ok) return res.blob();
    if (res.status !== 416) {
      throw new Error(`Falha ao carregar arquivo (${res.status})`);
    }
  }

  // Fallback em chunks HTTP 206 Range para arquivos > 60 MB (limite do protocolo book://)
  const head = await fetch(url, { method: 'HEAD' });
  const totalLen = Number(head.headers.get('content-length') ?? knownFileSize);
  if (!Number.isFinite(totalLen) || totalLen <= 0) {
    throw new Error('Não foi possível determinar o tamanho do arquivo.');
  }

  const parts: BlobPart[] = [];
  for (let start = 0; start < totalLen; start += RANGE_CHUNK_BYTES) {
    const end = Math.min(totalLen - 1, start + RANGE_CHUNK_BYTES - 1);
    const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
    if (!res.ok && res.status !== 206) {
      throw new Error(`Falha ao baixar bloco ${start}-${end} (${res.status})`);
    }
    parts.push(await res.arrayBuffer());
  }
  return new Blob(parts);
}

function mapTocItems(
  items: Array<{ label: string; href: string; subitems?: unknown[] }> = [],
  totalCountRef = { idx: 0 },
  estimatedTotal = 1,
): TocItem[] {
  return items.map((item) => {
    const currentIdx = totalCountRef.idx;
    totalCountRef.idx += 1;
    const subitems = Array.isArray(item.subitems)
      ? mapTocItems(
          item.subitems as Array<{ label: string; href: string; subitems?: unknown[] }>,
          totalCountRef,
          estimatedTotal,
        )
      : undefined;
    return {
      label: item.label,
      href: item.href,
      fraction: estimatedTotal > 0 ? currentIdx / estimatedTotal : null,
      subitems,
    };
  });
}

function countTocNodes(
  items: Array<{ subitems?: unknown[] }> = [],
): number {
  let total = 0;
  for (const item of items) {
    total += 1;
    if (Array.isArray(item.subitems)) {
      total += countTocNodes(item.subitems as Array<{ subitems?: unknown[] }>);
    }
  }
  return total;
}

export const ReflowEngine = forwardRef<ReaderHandle, ReflowEngineProps>(function ReflowEngine(
  {
    book,
    palette,
    prefs,
    flowMode,
    doublePage = false,
    initialLocator,
    initialPercentage = null,
    tempOverlayColor = null,
    isOledTheme = false,
    annotations,
    onLocationChange,
    onTocLoaded,
    onCenterTap,
    onSideTap,
    onTextSelected,
    onAnnotationClick,
    onKeyDown,
    onDoubleTapZoom,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<View | null>(null);
  const txtBookRef = useRef<TxtFoliateBook | null>(null);
  const flatTocRef = useRef<TocItem[]>([]);
  const lastLocRef = useRef<ReaderLocation | null>(null);
  const appliedHighlightsRef = useRef<Set<string>>(new Set());
  const lastSelectionAtRef = useRef(0);
  const lastTouchDragAtRef = useRef(0);
  const lastRelocateAtRef = useRef(0);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const systemReduced = useReducedMotion();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentLocatorKey, setCurrentLocatorKey] = useState('page-1');
  const [inkVisible, setInkVisible] = useState(true);
  const inkRevealTimerRef = useRef<number | null>(null);

  const callbacksRef = useRef({
    onLocationChange,
    onTocLoaded,
    onCenterTap,
    onSideTap,
    onTextSelected,
    onAnnotationClick,
    onKeyDown,
    onDoubleTapZoom,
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
      onKeyDown,
      onDoubleTapZoom,
      annotations,
    };
  });

  const navigateChapter = (delta: -1 | 1) => {
    const view = viewRef.current;
    const flat = flatTocRef.current;
    if (!view || flat.length === 0) return;
    const currentHref = lastLocRef.current?.chapterHref;
    const currentIdx = currentHref ? flat.findIndex((i) => i.href === currentHref) : -1;
    const targetIdx =
      currentIdx >= 0
        ? Math.max(0, Math.min(flat.length - 1, currentIdx + delta))
        : delta > 0
          ? 0
          : flat.length - 1;
    const target = flat[targetIdx];
    if (target?.href) {
      void view.goTo(target.href);
    }
  };

  const beginPageTransition = () => {
    // Oculta imediatamente o desenho da página anterior para nunca vazar na próxima (Item 5).
    setInkVisible(false);
    if (inkRevealTimerRef.current !== null) {
      window.clearTimeout(inkRevealTimerRef.current);
      inkRevealTimerRef.current = null;
    }
    inkRevealTimerRef.current = window.setTimeout(() => {
      setInkVisible(true);
      inkRevealTimerRef.current = null;
    }, 650);
  };

  useImperativeHandle(ref, () => ({
    prev: () => {
      beginPageTransition();
      void viewRef.current?.prev();
    },
    next: () => {
      beginPageTransition();
      void viewRef.current?.next();
    },
    prevChapter: () => {
      beginPageTransition();
      navigateChapter(-1);
    },
    nextChapter: () => {
      beginPageTransition();
      navigateChapter(1);
    },
    goToPage: (page: number) => {
      const view = viewRef.current;
      const total = lastLocRef.current?.totalPages;
      if (!view) return;
      beginPageTransition();
      if (total && total > 1) {
        const clamped = Math.max(1, Math.min(total, page));
        void view.goToFraction((clamped - 1) / (total - 1));
      } else {
        void view.goToFraction(0);
      }
    },
    goToLocator: (locator: string) => {
      const view = viewRef.current;
      if (!view) return;
      beginPageTransition();
      if (locator.startsWith('fraction:')) {
        const frac = Number.parseFloat(locator.slice('fraction:'.length));
        if (Number.isFinite(frac)) {
          void view.goToFraction(Math.max(0, Math.min(1, frac)));
          return;
        }
      }
      void view.goTo(locator);
    },
    goToFraction: (fraction: number) => {
      beginPageTransition();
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
    let loadedBook: { destroy?: () => void } | null = null;

    const view = document.createElement('foliate-view') as View;
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.display = 'block';
    host.innerHTML = '';
    host.appendChild(view);
    viewRef.current = view;

    const handleRelocate = (ev: Event) => {
      const detail = (ev as CustomEvent<FoliateRelocateDetail>).detail;
      const frac = Math.max(0, Math.min(1, detail.fraction ?? 0));
      const pct = frac * 100;
      const sectionMeta = (
        detail as FoliateRelocateDetail & { section?: { current: number; total: number } }
      ).section;
      const sectionFrac =
        sectionMeta && sectionMeta.total > 0
          ? ((sectionMeta.current + 1) / sectionMeta.total) * 100
          : null;
      const loc: ReaderLocation = {
        locatorType: 'cfi',
        locatorValue: detail.cfi ?? `fraction:${frac.toFixed(5)}`,
        chapterTitle: detail.tocItem?.label ?? null,
        chapterHref: detail.tocItem?.href ?? null,
        chapterProgress: sectionFrac,
        currentPage: detail.location?.current !== undefined ? detail.location.current + 1 : null,
        totalPages: detail.location?.total ?? null,
        percentage: pct,
        fallbackFraction: frac,
      };
      lastRelocateAtRef.current = performance.now();
      lastLocRef.current = loc;
      setCurrentLocatorKey(loc.locatorValue || 'page-1');
      if (inkRevealTimerRef.current !== null) {
        window.clearTimeout(inkRevealTimerRef.current);
        inkRevealTimerRef.current = null;
      }
      setInkVisible(true);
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

      // Encaminha atalhos de teclado de dentro do iframe para o handler unificado do leitor.
      doc.addEventListener('keydown', (keyEv: KeyboardEvent) => {
        callbacksRef.current.onKeyDown?.(keyEv);
      });

      // Suprime menu flutuante nativo em touch/Android preservando seleção e alças (Item 8).
      doc.addEventListener('contextmenu', (ctxEv: MouseEvent) => {
        const sel = doc.defaultView?.getSelection()?.toString() ?? '';
        if (sel.trim().length > 0) {
          ctxEv.preventDefault();
        }
      });

      let selChangeTimer: number | null = null;
      doc.addEventListener('selectionchange', () => {
        if (selChangeTimer !== null) window.clearTimeout(selChangeTimer);
        selChangeTimer = window.setTimeout(() => {
          selChangeTimer = null;
          const sel = doc.defaultView?.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
            emitSelection();
          }
        }, 140);
      });

      let touchStartX = 0;
      let touchStartY = 0;
      let touchStartRatio: number | null = null;
      let touchMoved = false;

      doc.addEventListener(
        'touchstart',
        (te: TouchEvent) => {
          const t = te.touches[0];
          if (t) {
            touchStartX = t.clientX;
            touchStartY = t.clientY;
            touchMoved = false;
            const hostRect = hostRef.current?.getBoundingClientRect();
            const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect();
            touchStartRatio = computeVisibleTapRatio(
              t.clientX,
              frameRect?.left ?? 0,
              hostRect?.left ?? 0,
              hostRect?.width || window.innerWidth,
            );
          }
        },
        { passive: true },
      );

      doc.addEventListener(
        'touchmove',
        (te: TouchEvent) => {
          const t = te.touches[0];
          if (t && Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY) > 12) {
            touchMoved = true;
            lastTouchDragAtRef.current = performance.now();
            setInkVisible(false);
          }
        },
        { passive: true },
      );

      doc.addEventListener('mouseup', () => {
        window.setTimeout(emitSelection, 20);
      });

      doc.addEventListener('touchend', (te: TouchEvent) => {
        if (touchMoved) {
          lastTouchDragAtRef.current = performance.now();
          if (inkRevealTimerRef.current !== null) window.clearTimeout(inkRevealTimerRef.current);
          inkRevealTimerRef.current = window.setTimeout(() => setInkVisible(true), 650);
          return;
        }
        window.setTimeout(emitSelection, 60);

        const changed = te.changedTouches[0];
        if (!changed) return;
        const now = performance.now();
        const prevTap = lastTapRef.current;
        if (
          prevTap &&
          now - prevTap.time < 290 &&
          Math.hypot(changed.clientX - prevTap.x, changed.clientY - prevTap.y) < 30
        ) {
          lastTapRef.current = null;
          lastTouchDragAtRef.current = now;
          callbacksRef.current.onDoubleTapZoom?.('in');
        } else {
          lastTapRef.current = { time: now, x: changed.clientX, y: changed.clientY };
        }
      });

      doc.addEventListener('click', (clickEv: MouseEvent) => {
        const target = clickEv.target as HTMLElement | null;
        if (target?.closest('a')) return;
        // Ignora click residual logo após seleção, swipe ou virada de página recém-concluída (Item 9).
        const now = performance.now();
        if (now - lastSelectionAtRef.current < 320) return;
        if (now - lastTouchDragAtRef.current < 380) return;
        if (now - lastRelocateAtRef.current < 420) return;
        const selection = doc.defaultView?.getSelection()?.toString() ?? '';
        if (selection.trim().length > 0) return;

        callbacksRef.current.onTextSelected?.(null);

        // Usa a coordenada capturada antes do deslocamento (Item 9) ou recalcula contra o host visível.
        const hostRect = hostRef.current?.getBoundingClientRect();
        const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect();
        const ratio =
          touchStartRatio !== null
            ? touchStartRatio
            : computeVisibleTapRatio(
                clickEv.clientX,
                frameRect?.left ?? 0,
                hostRect?.left ?? 0,
                hostRect?.width || window.innerWidth,
              );
        touchStartRatio = null;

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
          const blob = await fetchRawBookBlob(buildRawBookUrl(book.id), book.fileSize);
          const file = new File([blob], book.fileName);
          foliateBook = await new MOBI({ unzlib: unzlibSync }).open(file);
        } else if (book.format === 'fb2') {
          const blob = await fetchRawBookBlob(buildRawBookUrl(book.id), book.fileSize);
          foliateBook = await makeFB2(blob);
        } else if (book.format === 'txt') {
          const doc = await tauriApi.readTxtDocument(book.id);
          const adapted = createTxtFoliateBook(book.title, book.author, doc);
          txtBookRef.current = adapted;
          foliateBook = adapted;
        } else {
          throw new Error(`Formato não refluível: ${book.format}`);
        }

        loadedBook = foliateBook as { destroy?: () => void };
        if (cancelled) {
          loadedBook?.destroy?.();
          return;
        }

        await view.open(foliateBook);
        if (cancelled) return;

        view.renderer.setAttribute('flow', flowMode === 'scrolled' ? 'scrolled' : 'paginated');
        view.renderer.setAttribute('max-column-count', doublePage ? '2' : '1');
        if (prefs.pageTurnAnimation && !systemReduced) {
          view.renderer.setAttribute('animated', '');
        } else {
          view.renderer.removeAttribute('animated');
        }
        view.renderer.setStyles?.(buildReflowCss(palette, prefs));

        // Restaura posição com fallback seguro (essencial para MOBI6 quando CFI muda).
        let restored = false;
        if (initialLocator && initialLocator.startsWith('epubcfi(')) {
          try {
            await view.init({ lastLocation: initialLocator });
            restored = true;
          } catch {
            restored = false;
          }
        } else if (initialLocator && initialLocator.startsWith('fraction:')) {
          const frac = Number.parseFloat(initialLocator.slice('fraction:'.length));
          if (Number.isFinite(frac) && frac >= 0 && frac <= 1) {
            try {
              await view.init({ showTextStart: true });
              await view.goToFraction(frac);
              restored = true;
            } catch {
              restored = false;
            }
          }
        }

        if (!restored) {
          await view.init({ showTextStart: true });
          if (initialPercentage && initialPercentage > 0 && initialPercentage <= 100) {
            try {
              await view.goToFraction(Math.min(0.999, initialPercentage / 100));
            } catch {
              // Mantém início seguro
            }
          }
        }

        const rawToc = view.book.toc ?? [];
        const totalToc = Math.max(1, countTocNodes(rawToc));
        const mappedToc = mapTocItems(rawToc, { idx: 0 }, totalToc);
        flatTocRef.current = flattenToc(mappedToc);
        callbacksRef.current.onTocLoaded(mappedToc);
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
      if (inkRevealTimerRef.current !== null) {
        window.clearTimeout(inkRevealTimerRef.current);
        inkRevealTimerRef.current = null;
      }
      view.removeEventListener('relocate', handleRelocate);
      view.removeEventListener('load', handleLoad);
      view.removeEventListener('draw-annotation', handleDrawAnnotation);
      view.removeEventListener('create-overlay', handleCreateOverlay);
      view.removeEventListener('show-annotation', handleShowAnnotation);
      try {
        (view as View & { close?: () => void }).close?.();
      } catch {
        // Ignora erro ao fechar view já desmontada
      }
      try {
        loadedBook?.destroy?.();
      } catch {
        // Ignora erro no destroy
      }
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

  // Atualiza estilos, tema, fluxo, colunas duplas e animação em tempo real sem reabrir o arquivo
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !view.renderer) return;
    view.renderer.setAttribute('flow', flowMode === 'scrolled' ? 'scrolled' : 'paginated');
    view.renderer.setAttribute('max-column-count', doublePage ? '2' : '1');
    if (prefs.pageTurnAnimation && !systemReduced) {
      view.renderer.setAttribute('animated', '');
    } else {
      view.renderer.removeAttribute('animated');
    }
    view.renderer.setStyles?.(buildReflowCss(palette, prefs));
  }, [palette, prefs, flowMode, doublePage, systemReduced]);

  // Re-alinha colunas/zonas de toque após rotação de tela no Android (Item 9).
  useEffect(() => {
    const onOrientation = () => {
      window.setTimeout(() => {
        const view = viewRef.current;
        if (view?.renderer) {
          view.renderer.setStyles?.(buildReflowCss(palette, prefs));
        }
      }, 120);
    };
    window.addEventListener('orientationchange', onOrientation);
    return () => window.removeEventListener('orientationchange', onOrientation);
  }, [palette, prefs]);

  const isLightThemeBg = computeContrastRatio(palette.bg, '#000000') >= 5;

  return (
    <div className="relative h-full w-full" style={{ backgroundColor: palette.bg }}>
      <div ref={hostRef} className="h-full w-full" />
      {tempOverlayColor && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            backgroundColor: tempOverlayColor,
            mixBlendMode: isOledTheme ? 'multiply' : 'normal',
          }}
        />
      )}
      {inkVisible && (
        <PageInkOverlay
          key={currentLocatorKey}
          locatorKey={currentLocatorKey}
          isLightBackground={isLightThemeBg}
          isReflowable
          fontSizePx={prefs.fontSizePx}
        />
      )}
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
