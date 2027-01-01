import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';
import { AlertCircle } from 'lucide-react';
import { useViewportZoomPan } from '@/hooks/useViewportZoomPan';
import { buildComicPageUrl, buildComicThumbUrl } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import type { BookItem, ComicFitMode, ComicMetadata, ReaderFlowMode } from '@/types/domain';
import type { DoublePageTurnPayload } from '../CurvedPageTurn';
import {
  computeComicImageDimensions,
  computePagePercentage,
  findCenteredPageNumber,
  pageFromFraction,
  type PageLayoutBox,
} from '../readerProgress';
import {
  buildDoublePageSpreads,
  computeLoadedPageWindow,
  findSpreadIndexForPage,
  isLandscapeDimension,
  orderSpreadPages,
} from '../spreadLayout';
import type { ReaderHandle, ReaderLocation, TocItem } from '../readerTypes';

interface ComicEngineProps {
  book: BookItem;
  flowMode: ReaderFlowMode;
  pageTurnAnimation: boolean;
  rtl: boolean;
  doublePage: boolean;
  fitMode: ComicFitMode;
  zoom: number;
  pagesLoadedAtOnce?: number;
  initialLocator: string | null;
  disableTapZones?: boolean;
  tempOverlayColor?: string | null;
  isOledTheme?: boolean;
  onZoomChange?: (zoom: number) => void;
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded?: (toc: TocItem[]) => void;
  onThumbnailsLoaded: (thumbs: Array<{ index: number; label: string; src: string }>) => void;
  onCenterTap?: () => void;
  onSideTap?: (side: 'left' | 'right') => void;
}

interface DecodedPageInfo {
  width: number;
  height: number;
  url: string;
}

function recordPerf(patch: { openMs?: number; renderMs?: number; cachedPages?: number }): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as {
    __LEITOR_PERF__?: { openMs?: number; renderMs?: number; cachedPages?: number };
  };
  w.__LEITOR_PERF__ = { ...(w.__LEITOR_PERF__ ?? {}), ...patch };
}

export const ComicEngine = forwardRef<ReaderHandle, ComicEngineProps>(function ComicEngine(
  {
    book,
    flowMode,
    pageTurnAnimation,
    rtl,
    doublePage,
    fitMode,
    zoom,
    pagesLoadedAtOnce = 3,
    initialLocator,
    disableTapZones = false,
    tempOverlayColor = null,
    isOledTheme = false,
    onZoomChange,
    onLocationChange,
    onTocLoaded,
    onThumbnailsLoaded,
    onCenterTap,
    onSideTap,
  },
  ref,
) {
  const [meta, setMeta] = useState<ComicMetadata | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [displayedPages, setDisplayedPages] = useState<number[]>([0]);
  const [prevPages, setPrevPages] = useState<number[] | null>(null);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [stageSize, setStageSize] = useState({ width: 960, height: 720 });
  const [naturalSizes, setNaturalSizes] = useState<Record<number, { width: number; height: number }>>({});
  const [preparingTurn, setPreparingTurn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrolledContentRef = useRef<HTMLDivElement | null>(null);
  const paginatedScrollRef = useRef<HTMLDivElement | null>(null);
  const paginatedContentRef = useRef<HTMLDivElement | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLElement>>(new Map());
  const scrollRafRef = useRef<number | null>(null);
  const pageIdxRef = useRef(0);
  const displayedPagesRef = useRef<number[]>([0]);
  const naturalSizesRef = useRef<Record<number, { width: number; height: number }>>({});
  const decodedCacheRef = useRef<Map<number, DecodedPageInfo>>(new Map());
  const navEpochRef = useRef(0);
  const slowTimerRef = useRef<number | null>(null);
  const lastTouchHandledAtRef = useRef(0);

  const activeScrollRef = flowMode === 'scrolled' ? scrollContainerRef : paginatedScrollRef;
  const activeContentRef = flowMode === 'scrolled' ? scrolledContentRef : paginatedContentRef;

  const handleTapAtClientX = useCallback(
    (clientX: number) => {
      if (disableTapZones) return;
      const el = activeScrollRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = (clientX - rect.left) / Math.max(rect.width, 1);
      // Com zoom ativo, tocar nas laterais não vira página acidentalmente; apenas centro alterna HUD.
      if (zoom > 1.02) {
        if (ratio >= 0.25 && ratio <= 0.75) onCenterTap?.();
        return;
      }
      if (ratio < 0.25) onSideTap?.('left');
      else if (ratio > 0.75) onSideTap?.('right');
      else onCenterTap?.();
    },
    [activeScrollRef, disableTapZones, zoom, onCenterTap, onSideTap],
  );

  const {
    attachContainer,
    isZoomed,
    isDragging,
    shouldSuppressClick,
    gestureHandlers,
  } = useViewportZoomPan({
    containerRef: activeScrollRef,
    contentRef: activeContentRef,
    zoom,
    minZoom: 0.5,
    maxZoom: 4,
    doubleTapZoom: 2,
    drawMode: disableTapZones,
    paginatedMode: flowMode === 'paginated',
    gpuCameraMode: true,
    onSingleTap: (x) => {
      lastTouchHandledAtRef.current = performance.now();
      handleTapAtClientX(x);
    },
    onZoomChange,
  });

  useEffect(() => {
    pageIdxRef.current = pageIdx;
    displayedPagesRef.current = displayedPages;
  }, [pageIdx, displayedPages]);

  useEffect(() => {
    naturalSizesRef.current = naturalSizes;
  }, [naturalSizes]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = meta?.pageCount ?? 0;

  const chapterItems = useMemo(() => meta?.chapters ?? [], [meta?.chapters]);
  const chapterItemsRef = useRef(chapterItems);
  useEffect(() => {
    chapterItemsRef.current = chapterItems;
  }, [chapterItems]);

  const emitLocation = useCallback(
    (idx: number, count: number) => {
      if (count <= 0) return;
      const currentPage = idx + 1;
      const chapters = chapterItemsRef.current;
      let activeChapter: { title: string; startPage: number; pageCount: number } | null = null;
      for (const ch of chapters) {
        if (idx >= ch.startPage) activeChapter = ch;
        else break;
      }
      const chapterProgress = activeChapter
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round(((idx - activeChapter.startPage + 1) / Math.max(1, activeChapter.pageCount)) * 100),
            ),
          )
        : null;
      onLocationChange({
        locatorType: 'comic_page',
        locatorValue: String(idx),
        chapterTitle: activeChapter?.title ?? null,
        chapterHref: activeChapter ? String(activeChapter.startPage) : null,
        chapterProgress,
        currentPage,
        totalPages: count,
        percentage: computePagePercentage(currentPage, count),
      });
    },
    [onLocationChange],
  );

  const isLandscapePage = useCallback((idx: number): boolean => {
    const sz = naturalSizesRef.current[idx];
    return sz ? isLandscapeDimension(sz.width, sz.height) : false;
  }, []);

  const preloadAndDecode = useCallback(
    async (idx: number): Promise<DecodedPageInfo | null> => {
      if (idx < 0 || idx >= total) return null;
      const existing = decodedCacheRef.current.get(idx);
      if (existing) return existing;

      const url = buildComicPageUrl(book.id, idx);
      return new Promise<DecodedPageInfo | null>((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        const finalize = () => {
          const width = img.naturalWidth;
          const height = img.naturalHeight;
          if (width <= 0 || height <= 0) {
            resolve(null);
            return;
          }
          const info: DecodedPageInfo = { width, height, url };
          decodedCacheRef.current.set(idx, info);
          naturalSizesRef.current = {
            ...naturalSizesRef.current,
            [idx]: { width, height },
          };
          setNaturalSizes((prev) => {
            const cur = prev[idx];
            if (cur && cur.width === width && cur.height === height) return prev;
            return { ...prev, [idx]: { width, height } };
          });
          resolve(info);
        };
        img.onload = () => {
          if (typeof img.decode === 'function') {
            void img.decode().then(finalize, finalize);
          } else {
            finalize();
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      });
    },
    [book.id, total],
  );

  const spreads = useMemo(() => {
    if (total <= 0) return [];
    if (!doublePage || flowMode !== 'paginated') {
      return Array.from({ length: total }, (_, idx) => ({
        pages: [idx],
        isLandscapeSolo: false,
      }));
    }
    return buildDoublePageSpreads(
      total,
      (p) => {
        const sz = naturalSizes[p];
        return sz ? isLandscapeDimension(sz.width, sz.height) : false;
      },
      0,
    );
  }, [total, doublePage, flowMode, naturalSizes]);

  const scrollToContinuousIndex = useCallback((idx: number) => {
    const node = pageNodesRef.current.get(idx);
    if (node) {
      node.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, []);

  /**
   * Commit-quando-pronto (Itens 3 e 6): mantém o spread atual visível na tela
   * enquanto decodifica e mede TODAS as páginas de destino (garantindo que
   * páginas horizontais fiquem sozinhas e pares não pisquem vazios/deslocados).
   */
  const commitSpreadForTarget = useCallback(
    async (targetIdx: number, dirHint?: 'next' | 'prev') => {
      if (total <= 0) return;
      const clamped = Math.max(0, Math.min(total - 1, targetIdx));
      const dir: 'next' | 'prev' =
        dirHint ?? (clamped >= pageIdxRef.current ? 'next' : 'prev');

      if (flowMode === 'scrolled') {
        setPageIdx(clamped);
        pageIdxRef.current = clamped;
        emitLocation(clamped, total);
        scrollToContinuousIndex(clamped);
        return;
      }

      const epoch = ++navEpochRef.current;
      const renderStart = performance.now();
      if (slowTimerRef.current !== null) window.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = window.setTimeout(() => {
        if (navEpochRef.current === epoch) setPreparingTurn(true);
      }, 240);

      try {
        // 1. Pré-carrega a página âncora para conhecer sua orientação real.
        await preloadAndDecode(clamped);
        if (navEpochRef.current !== epoch) return;

        let targetPages: number[] = [clamped];
        if (doublePage) {
          const anchorIsLandscape = isLandscapePage(clamped);
          if (!anchorIsLandscape) {
            // Se avançando para frente, tenta parear com a próxima; se voltando, com a vizinha alinhada.
            const pairCandidate = dir === 'prev' ? clamped - 1 : clamped + 1;
            if (pairCandidate >= 0 && pairCandidate < total) {
              await preloadAndDecode(pairCandidate);
              if (navEpochRef.current !== epoch) return;
            }
            const nextSpreads = buildDoublePageSpreads(total, isLandscapePage, 0);
            const spIdx = findSpreadIndexForPage(nextSpreads, clamped);
            targetPages = nextSpreads[spIdx]?.pages ?? [clamped];
            for (const p of targetPages) {
              await preloadAndDecode(p);
              if (navEpochRef.current !== epoch) return;
            }
          }
        }

        const primary = targetPages[0] ?? clamped;
        setPrevPages(displayedPagesRef.current);
        setDirection(dir);
        setDisplayedPages(targetPages);
        displayedPagesRef.current = targetPages;
        setPageIdx(primary);
        pageIdxRef.current = primary;
        emitLocation(primary, total);
        recordPerf({
          renderMs: Math.round(performance.now() - renderStart),
          cachedPages: decodedCacheRef.current.size,
        });
        if (paginatedScrollRef.current) {
          paginatedScrollRef.current.scrollTop = 0;
          paginatedScrollRef.current.scrollLeft = 0;
        }
      } finally {
        if (slowTimerRef.current !== null) {
          window.clearTimeout(slowTimerRef.current);
          slowTimerRef.current = null;
        }
        if (navEpochRef.current === epoch) {
          setPreparingTurn(false);
        }
      }
    },
    [total, flowMode, doublePage, preloadAndDecode, isLandscapePage, emitLocation, scrollToContinuousIndex],
  );

  const stepBySpread = useCallback(
    (delta: -1 | 1) => {
      if (total <= 0) return;
      if (flowMode === 'scrolled' || !doublePage) {
        void commitSpreadForTarget(pageIdxRef.current + delta, delta > 0 ? 'next' : 'prev');
        return;
      }
      const currentSpreads = buildDoublePageSpreads(total, isLandscapePage, 0);
      const curIdx = findSpreadIndexForPage(currentSpreads, pageIdxRef.current);
      const nextIdx = curIdx + delta;
      if (nextIdx < 0 || nextIdx >= currentSpreads.length) return;
      const target =
        delta > 0
          ? currentSpreads[nextIdx]!.pages[0]!
          : currentSpreads[nextIdx]!.pages[currentSpreads[nextIdx]!.pages.length - 1]!;
      void commitSpreadForTarget(target, delta > 0 ? 'next' : 'prev');
    },
    [total, flowMode, doublePage, isLandscapePage, commitSpreadForTarget],
  );

  useImperativeHandle(ref, () => ({
    prev: () => stepBySpread(-1),
    next: () => stepBySpread(1),
    prevChapter: () => {
      const chapters = chapterItemsRef.current;
      if (chapters.length === 0) return;
      const cur = pageIdxRef.current;
      const idx = chapters.findIndex((c, i) => {
        const nextStart = chapters[i + 1]?.startPage ?? total;
        return cur >= c.startPage && cur < nextStart;
      });
      const target = idx > 0 ? chapters[idx - 1] : chapters[0];
      if (target) void commitSpreadForTarget(target.startPage);
    },
    nextChapter: () => {
      const chapters = chapterItemsRef.current;
      if (chapters.length === 0) return;
      const cur = pageIdxRef.current;
      const next = chapters.find((c) => c.startPage > cur);
      if (next) void commitSpreadForTarget(next.startPage);
    },
    goToPage: (page: number) => void commitSpreadForTarget(page - 1),
    goToLocator: (locator: string) => {
      const parsed = Number.parseInt(locator, 10);
      if (Number.isFinite(parsed)) void commitSpreadForTarget(parsed);
    },
    goToFraction: (fraction: number) => {
      if (total <= 0) return;
      void commitSpreadForTarget(pageFromFraction(fraction, total) - 1);
    },
    getPageThumbnail: async (pageNumber: number) => {
      if (total <= 0) return null;
      const idx = Math.max(0, Math.min(total - 1, pageNumber - 1));
      return buildComicThumbUrl(book.id, idx);
    },
  }));

  useEffect(() => {
    let active = true;
    const openStart = performance.now();
    decodedCacheRef.current.clear();
    tauriApi
      .getComicMetadata(book.id)
      .then(async (loaded) => {
        if (!active) return;
        setMeta(loaded);
        const start = (() => {
          const parsed = initialLocator ? Number.parseInt(initialLocator, 10) : 0;
          return Number.isFinite(parsed)
            ? Math.max(0, Math.min(Math.max(0, loaded.pageCount - 1), parsed))
            : 0;
        })();

        // Carrega o spread inicial antes de remover a tela de carregamento.
        const initPages: number[] = [start];
        const decodeOne = (idx: number) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                decodedCacheRef.current.set(idx, {
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                  url: img.src,
                });
                naturalSizesRef.current = {
                  ...naturalSizesRef.current,
                  [idx]: { width: img.naturalWidth, height: img.naturalHeight },
                };
              }
              resolve();
            };
            img.onerror = () => resolve();
            img.src = buildComicPageUrl(book.id, idx);
          });

        await decodeOne(start);
        if (!active) return;
        if (doublePage && flowMode === 'paginated' && start + 1 < loaded.pageCount) {
          const s0 = naturalSizesRef.current[start];
          if (!s0 || !isLandscapeDimension(s0.width, s0.height)) {
            await decodeOne(start + 1);
            const s1 = naturalSizesRef.current[start + 1];
            if (!s1 || !isLandscapeDimension(s1.width, s1.height)) {
              initPages.push(start + 1);
            }
          }
        }
        if (!active) return;
        setNaturalSizes({ ...naturalSizesRef.current });
        setDisplayedPages(initPages);
        displayedPagesRef.current = initPages;
        setPageIdx(start);
        pageIdxRef.current = start;
        const loadedChapters = loaded.chapters ?? [];
        chapterItemsRef.current = loadedChapters;
        if (onTocLoaded) {
          const tocItems: TocItem[] = loadedChapters.map((ch) => ({
            label: ch.title,
            href: String(ch.startPage),
            pageNumber: ch.startPage + 1,
            fraction: loaded.pageCount > 0 ? (ch.startPage + 1) / loaded.pageCount : null,
          }));
          onTocLoaded(tocItems);
        }
        emitLocation(start, loaded.pageCount);
        setLoading(false);
        recordPerf({
          openMs: Math.round(performance.now() - openStart),
          cachedPages: decodedCacheRef.current.size,
        });

        // Miniaturas leves via book://thumb/ (nunca a imagem 4K original!).
        const thumbs = loaded.pageNames.map((_, idx) => ({
          index: idx,
          label: `Pág. ${idx + 1}`,
          src: buildComicThumbUrl(book.id, idx),
        }));
        onThumbnailsLoaded(thumbs);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      active = false;
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      if (slowTimerRef.current !== null) window.clearTimeout(slowTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Calcula janela exata de páginas carregadas por vez (Itens 2 e 4).
  const loadedWindow = useMemo(() => {
    if (total <= 0) return { ordered: [] as number[], keepSet: new Set<number>() };
    const activeSpreadIdx = findSpreadIndexForPage(spreads, pageIdx);
    const activePages =
      flowMode === 'paginated'
        ? displayedPages.length > 0
          ? displayedPages
          : [pageIdx]
        : [pageIdx];
    return computeLoadedPageWindow({
      activePages,
      allSpreads: flowMode === 'paginated' ? spreads : undefined,
      activeSpreadIndex: flowMode === 'paginated' ? activeSpreadIdx : undefined,
      totalPages: total,
      baseIndex: 0,
      limit: pagesLoadedAtOnce,
    });
  }, [total, spreads, pageIdx, displayedPages, flowMode, pagesLoadedAtOnce]);

  // Pré-carrega somente a janela definida e descarta referências fora dela.
  useEffect(() => {
    if (!meta || loadedWindow.ordered.length === 0) return;
    let cancelled = false;
    const run = async () => {
      for (const idx of loadedWindow.ordered) {
        if (cancelled) return;
        await preloadAndDecode(idx);
      }
      // Remove da memória decodificada páginas fora da janela configurada.
      decodedCacheRef.current.forEach((_val, key) => {
        if (!loadedWindow.keepSet.has(key)) {
          decodedCacheRef.current.delete(key);
        }
      });
      recordPerf({ cachedPages: decodedCacheRef.current.size });
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [meta, loadedWindow, preloadAndDecode]);

  // Mantém o spread sincronizado quando alterna doublePage ou flowMode.
  useEffect(() => {
    if (!meta || loading) return;
    if (flowMode === 'scrolled') {
      const target = pageIdxRef.current;
      const timer = window.setTimeout(() => scrollToContinuousIndex(target), 50);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      void commitSpreadForTarget(pageIdxRef.current, 'next');
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowMode, doublePage, fitMode]);

  const handleImageLoad = (idx: number, e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
    setNaturalSizes((prev) => {
      const existing = prev[idx];
      if (existing && existing.width === img.naturalWidth && existing.height === img.naturalHeight) {
        return prev;
      }
      return { ...prev, [idx]: { width: img.naturalWidth, height: img.naturalHeight } };
    });
  };

  // Progresso no modo contínuo pela página centralizada no viewport (rAF único).
  const handleContinuousScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = scrollContainerRef.current;
      if (!container || !meta || meta.pageCount <= 0) return;

      const cRect = container.getBoundingClientRect();
      const boxes: PageLayoutBox[] = [];
      pageNodesRef.current.forEach((node, idx) => {
        const r = node.getBoundingClientRect();
        boxes.push({
          page: idx + 1,
          top: r.top - cRect.top + container.scrollTop,
          height: r.height,
        });
      });
      boxes.sort((a, b) => a.page - b.page);

      const centeredIdx =
        findCenteredPageNumber(container.scrollTop, container.clientHeight, boxes) - 1;
      if (centeredIdx !== pageIdxRef.current) {
        pageIdxRef.current = centeredIdx;
        setPageIdx(centeredIdx);
        emitLocation(centeredIdx, meta.pageCount);
      }
    });
  }, [meta, emitLocation]);

  const handleContainerClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disableTapZones || shouldSuppressClick()) return;
    if (performance.now() - lastTouchHandledAtRef.current < 450) return;
    handleTapAtClientX(e.clientX);
  };

  if (loading) {
    return (
      <div
        ref={stageRef}
        className="flex h-full items-center justify-center bg-bg text-sm text-text-muted"
      >
        Abrindo {book.format.toUpperCase()}...
      </div>
    );
  }

  if (error || !meta || meta.pageCount === 0) {
    return (
      <div
        ref={stageRef}
        className="flex h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center"
      >
        <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
        <p className="max-w-md text-sm text-danger">
          {error ?? 'Nenhuma página de imagem encontrada neste arquivo.'}
        </p>
      </div>
    );
  }

  if (flowMode === 'scrolled') {
    return (
      <div ref={stageRef} className="h-full w-full bg-bg">
        <div
          ref={attachContainer}
          onScroll={handleContinuousScroll}
          onClick={handleContainerClick}
          {...gestureHandlers}
          style={{
            touchAction: isZoomed || isDragging ? 'none' : 'pan-y',
            cursor: isZoomed ? (isDragging ? 'grabbing' : 'grab') : undefined,
          }}
          className="h-full w-full overflow-x-hidden overflow-y-auto bg-bg"
        >
          <div ref={scrolledContentRef} className="flex min-w-full flex-col items-center gap-1 py-0.5">
            {meta.pageNames.map((_, idx) => {
              const nat = naturalSizes[idx] ?? { width: 800, height: 1200 };
              const dims = computeComicImageDimensions(fitMode, stageSize, nat, 1, false);
              const inWindow = loadedWindow.keepSet.has(idx);
              const style =
                fitMode === 'original'
                  ? {
                      width: `${dims.width}px`,
                      height: `${dims.height}px`,
                      maxWidth: 'none' as const,
                      maxHeight: 'none' as const,
                    }
                  : fitMode === 'width'
                    ? {
                        width: `${dims.width}px`,
                        height: `${dims.height}px`,
                        maxWidth: 'none' as const,
                      }
                    : {
                        width: `${dims.width}px`,
                        height: `${dims.height}px`,
                        maxWidth: 'none' as const,
                      };
              return (
                <div
                  key={idx}
                  ref={(el) => {
                    if (el) pageNodesRef.current.set(idx, el);
                    else pageNodesRef.current.delete(idx);
                  }}
                  style={style}
                  className="relative m-auto shrink-0 bg-bg-elevated"
                >
                  {inWindow ? (
                    <img
                      src={buildComicPageUrl(book.id, idx)}
                      alt={`Página ${idx + 1} de ${meta.pageCount}`}
                      decoding="async"
                      draggable={false}
                      onLoad={(e) => handleImageLoad(idx, e)}
                      className="block h-full w-full select-none object-contain"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-text-muted tabular-nums">
                      Página {idx + 1}
                    </div>
                  )}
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
                  {inWindow && (
                    <PageInkOverlay locatorKey={String(idx)} isLightBackground={false} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const renderSinglePageCell = (idx: number, isPair: boolean, align: 'center' | 'left' | 'right' = 'center') => {
    const dims = computeComicImageDimensions(
      fitMode,
      stageSize,
      naturalSizes[idx] ?? null,
      1,
      isPair,
    );
    const alignClass =
      align === 'right' ? 'justify-end' : align === 'left' ? 'justify-start' : 'justify-center';
    return (
      <div className={`flex h-full w-full items-center ${alignClass}`}>
        <div
          key={`${book.id}-${idx}`}
          style={{ width: `${dims.width}px`, height: `${dims.height}px` }}
          className="relative shrink-0"
        >
          <img
            src={buildComicPageUrl(book.id, idx)}
            alt={`Página ${idx + 1} de ${meta.pageCount}`}
            draggable={false}
            decoding="async"
            onLoad={(e) => handleImageLoad(idx, e)}
            className="block h-full w-full select-none object-contain"
          />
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
          <PageInkOverlay locatorKey={String(idx)} isLightBackground={false} />
        </div>
      </div>
    );
  };

  const renderSpread = (pages: number[]) => {
    const ordered = orderSpreadPages(pages, rtl);
    const isPair = ordered.length > 1;
    return (
      <div className="flex w-max min-w-full items-center justify-center gap-1">
        {ordered.map((idx, pos) => {
          const dims = computeComicImageDimensions(
            fitMode,
            stageSize,
            naturalSizes[idx] ?? null,
            1,
            isPair,
          );
          return (
            <div
              key={`${book.id}-${idx}-${pos}`}
              style={{ width: `${dims.width}px`, height: `${dims.height}px` }}
              className="relative shrink-0"
            >
              <img
                src={buildComicPageUrl(book.id, idx)}
                alt={`Página ${idx + 1} de ${meta.pageCount}`}
                draggable={false}
                decoding="async"
                onLoad={(e) => handleImageLoad(idx, e)}
                className="block h-full w-full select-none object-contain"
              />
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
              <PageInkOverlay locatorKey={String(idx)} isLightBackground={false} />
            </div>
          );
        })}
      </div>
    );
  };

  const buildDoubleBookPayload = (
    fromPages: number[],
    toPages: number[],
    turnDir: 'next' | 'prev',
  ): DoublePageTurnPayload | null => {
    if (!doublePage || fromPages.length !== 2 || toPages.length !== 2) return null;
    const [fromLeft, fromRight] = orderSpreadPages(fromPages, rtl) as [number, number];
    const [toLeft, toRight] = orderSpreadPages(toPages, rtl) as [number, number];
    const originRight = rtl ? turnDir === 'prev' : turnDir === 'next';

    if (originRight) {
      return {
        staticLeft: renderSinglePageCell(fromLeft, true, 'right'),
        staticRight: renderSinglePageCell(toRight, true, 'left'),
        frontFace: renderSinglePageCell(fromRight, true, 'left'),
        backFace: renderSinglePageCell(toLeft, true, 'right'),
      };
    }

    return {
      staticLeft: renderSinglePageCell(toLeft, true, 'right'),
      staticRight: renderSinglePageCell(fromRight, true, 'left'),
      frontFace: renderSinglePageCell(fromLeft, true, 'right'),
      backFace: renderSinglePageCell(toRight, true, 'left'),
    };
  };

  const activeSpreadIdx = findSpreadIndexForPage(spreads, displayedPages[0] ?? pageIdx);
  const prevSpreadPages = activeSpreadIdx > 0 ? spreads[activeSpreadIdx - 1]?.pages ?? null : null;
  const nextSpreadPages =
    activeSpreadIdx + 1 < spreads.length ? spreads[activeSpreadIdx + 1]?.pages ?? null : null;

  const spreadNeedsHorizontalScroll = displayedPages.some((idx) => {
    const dims = computeComicImageDimensions(
      fitMode,
      stageSize,
      naturalSizes[idx] ?? null,
      1,
      displayedPages.length > 1,
    );
    return dims.width * displayedPages.length > stageSize.width + 6;
  });

  // Item 7 + v0.7.0 Item 1: permite arrastar para avançar/voltar mesmo se a animação estiver desativada,
  // e bloqueia sempre quando há zoom ativo, overflow horizontal ou modo desenho.
  const allowSwipeTurn = !disableTapZones && !isZoomed && !spreadNeedsHorizontalScroll && zoom <= 1.02;

  const programmaticDoubleBook =
    prevPages !== null ? buildDoubleBookPayload(prevPages, displayedPages, direction) : null;
  const dragNextBook = nextSpreadPages
    ? buildDoubleBookPayload(displayedPages, nextSpreadPages, 'next')
    : null;
  const dragPrevBook = prevSpreadPages
    ? buildDoubleBookPayload(displayedPages, prevSpreadPages, 'prev')
    : null;

  return (
    <div ref={stageRef} className="relative h-full w-full bg-bg">
      <div
        ref={attachContainer}
        onClick={handleContainerClick}
        {...gestureHandlers}
        style={{
          touchAction: isZoomed || isDragging || spreadNeedsHorizontalScroll ? 'none' : 'pan-x pan-y',
          cursor: isZoomed || spreadNeedsHorizontalScroll ? (isDragging ? 'grabbing' : 'grab') : undefined,
        }}
        className="flex h-full w-full overflow-hidden bg-bg"
      >
        <div
          ref={paginatedContentRef}
          className="m-auto flex min-h-full min-w-full items-center justify-center"
        >
          <PageTurnAnimator
            pageKey={displayedPages.join('-')}
            direction={direction}
            enabled={pageTurnAnimation}
            interactive={allowSwipeTurn}
            disabled={!allowSwipeTurn}
            canPrev={activeSpreadIdx > 0}
            canNext={activeSpreadIdx + 1 < spreads.length}
            rtl={rtl}
            doublePageBook={programmaticDoubleBook}
            doublePageNextBook={dragNextBook}
            doublePagePrevBook={dragPrevBook}
            leafImageSrc={
              displayedPages.length === 1 ? buildComicPageUrl(book.id, displayedPages[0]!) : null
            }
            prevLeafImageSrc={
              prevPages && prevPages.length === 1 ? buildComicPageUrl(book.id, prevPages[0]!) : null
            }
            previousContent={prevPages ? renderSpread(prevPages) : undefined}
            prevPreview={prevSpreadPages ? renderSpread(prevSpreadPages) : undefined}
            nextPreview={nextSpreadPages ? renderSpread(nextSpreadPages) : undefined}
            onTurnPrev={() => stepBySpread(-1)}
            onTurnNext={() => stepBySpread(1)}
          >
            {renderSpread(displayedPages)}
          </PageTurnAnimator>
        </div>
      </div>

      {preparingTurn && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute right-3 top-3 z-20 rounded-[var(--radius-sm)] border border-border bg-bg-elevated/90 px-2.5 py-1 text-xs text-text-muted shadow-sm backdrop-blur"
        >
          Carregando páginas...
        </div>
      )}
    </div>
  );
});
