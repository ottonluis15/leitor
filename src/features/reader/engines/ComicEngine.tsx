import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';
import { AlertCircle } from 'lucide-react';
import { useViewportZoomPan } from '@/hooks/useViewportZoomPan';
import { buildComicPageUrl } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import type { BookItem, ComicFitMode, ComicMetadata, ReaderFlowMode } from '@/types/domain';
import {
  computeComicImageDimensions,
  computePagePercentage,
  findCenteredPageNumber,
  pageFromFraction,
  type PageLayoutBox,
} from '../readerProgress';
import type { ReaderHandle, ReaderLocation } from '../readerTypes';

interface ComicEngineProps {
  book: BookItem;
  flowMode: ReaderFlowMode;
  pageTurnAnimation: boolean;
  rtl: boolean;
  doublePage: boolean;
  fitMode: ComicFitMode;
  zoom: number;
  initialLocator: string | null;
  disableTapZones?: boolean;
  tempOverlayColor?: string | null;
  isOledTheme?: boolean;
  onZoomChange?: (zoom: number) => void;
  onLocationChange: (loc: ReaderLocation) => void;
  onThumbnailsLoaded: (thumbs: Array<{ index: number; label: string; src: string }>) => void;
  onCenterTap?: () => void;
  onSideTap?: (side: 'left' | 'right') => void;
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
    initialLocator,
    disableTapZones = false,
    tempOverlayColor = null,
    isOledTheme = false,
    onZoomChange,
    onLocationChange,
    onThumbnailsLoaded,
    onCenterTap,
    onSideTap,
  },
  ref,
) {
  const [meta, setMeta] = useState<ComicMetadata | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [prevIdx, setPrevIdx] = useState<number | null>(null);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [stageSize, setStageSize] = useState({ width: 960, height: 720 });
  const [naturalSizes, setNaturalSizes] = useState<Record<number, { width: number; height: number }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrolledContentRef = useRef<HTMLDivElement | null>(null);
  const paginatedScrollRef = useRef<HTMLDivElement | null>(null);
  const paginatedContentRef = useRef<HTMLDivElement | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLImageElement>>(new Map());
  const scrollRafRef = useRef<number | null>(null);
  const pageIdxRef = useRef(0);

  const activeScrollRef = flowMode === 'scrolled' ? scrollContainerRef : paginatedScrollRef;
  const activeContentRef = flowMode === 'scrolled' ? scrolledContentRef : paginatedContentRef;

  const { shouldSuppressClick, gestureHandlers } = useViewportZoomPan({
    containerRef: activeScrollRef,
    contentRef: activeContentRef,
    zoom,
    minZoom: 0.5,
    maxZoom: 4,
    doubleTapZoom: 2,
    drawMode: disableTapZones,
    onZoomChange,
  });

  useEffect(() => {
    pageIdxRef.current = pageIdx;
  }, [pageIdx]);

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

  const emitLocation = useCallback(
    (idx: number, total: number) => {
      if (total <= 0) return;
      const currentPage = idx + 1;
      onLocationChange({
        locatorType: 'comic_page',
        locatorValue: String(idx),
        chapterTitle: null,
        currentPage,
        totalPages: total,
        percentage: computePagePercentage(currentPage, total),
      });
    },
    [onLocationChange],
  );

  const step = doublePage ? 2 : 1;
  const total = meta?.pageCount ?? 0;

  const scrollToContinuousIndex = useCallback((idx: number) => {
    const node = pageNodesRef.current.get(idx);
    if (node) {
      node.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, []);

  const goToIndex = useCallback(
    (next: number) => {
      if (total <= 0) return;
      const clamped = Math.max(0, Math.min(total - 1, next));
      if (flowMode === 'paginated' && clamped !== pageIdxRef.current) {
        setPrevIdx(pageIdxRef.current);
      }
      setDirection(clamped >= pageIdxRef.current ? 'next' : 'prev');
      setPageIdx(clamped);
      pageIdxRef.current = clamped;
      emitLocation(clamped, total);
      if (flowMode === 'scrolled') {
        scrollToContinuousIndex(clamped);
      } else if (paginatedScrollRef.current) {
        paginatedScrollRef.current.scrollTop = 0;
        paginatedScrollRef.current.scrollLeft = 0;
      }
    },
    [total, flowMode, emitLocation, scrollToContinuousIndex],
  );

  useImperativeHandle(ref, () => ({
    prev: () => goToIndex(pageIdxRef.current - step),
    next: () => goToIndex(pageIdxRef.current + step),
    goToPage: (page: number) => goToIndex(page - 1),
    goToLocator: (locator: string) => {
      const parsed = Number.parseInt(locator, 10);
      if (Number.isFinite(parsed)) goToIndex(parsed);
    },
    goToFraction: (fraction: number) => {
      if (total <= 0) return;
      goToIndex(pageFromFraction(fraction, total) - 1);
    },
    getPageThumbnail: async (pageNumber: number) => {
      if (total <= 0) return null;
      const idx = Math.max(0, Math.min(total - 1, pageNumber - 1));
      return buildComicPageUrl(book.id, idx);
    },
  }));

  useEffect(() => {
    let active = true;
    tauriApi
      .getComicMetadata(book.id)
      .then((loaded) => {
        if (!active) return;
        setMeta(loaded);
        const start = (() => {
          const parsed = initialLocator ? Number.parseInt(initialLocator, 10) : 0;
          return Number.isFinite(parsed)
            ? Math.max(0, Math.min(Math.max(0, loaded.pageCount - 1), parsed))
            : 0;
        })();
        setPageIdx(start);
        pageIdxRef.current = start;
        emitLocation(start, loaded.pageCount);
        setLoading(false);

        const thumbs = loaded.pageNames.map((_, idx) => ({
          index: idx,
          label: `Pág. ${idx + 1}`,
          src: buildComicPageUrl(book.id, idx),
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
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Pré-carrega páginas adjacentes em background
  useEffect(() => {
    if (!meta) return;
    const neighbors = [pageIdx - 2, pageIdx - 1, pageIdx + 1, pageIdx + 2];
    for (const idx of neighbors) {
      if (idx >= 0 && idx < meta.pageCount) {
        const img = new Image();
        img.src = buildComicPageUrl(book.id, idx);
      }
    }
  }, [book.id, meta, pageIdx]);

  // Preserva a página atual ao alternar modo (scrolled/paginated) ou fitMode (Largura/Altura/Original).
  useEffect(() => {
    if (flowMode !== 'scrolled' || !meta) return;
    const target = pageIdxRef.current;
    const timer = window.setTimeout(() => scrollToContinuousIndex(target), 50);
    return () => window.clearTimeout(timer);
  }, [flowMode, fitMode, meta, scrollToContinuousIndex]);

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
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(rect.width, 1);
    if (ratio < 0.25) onSideTap?.('left');
    else if (ratio > 0.75) onSideTap?.('right');
    else onCenterTap?.();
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
          ref={scrollContainerRef}
          onScroll={handleContinuousScroll}
          onClick={handleContainerClick}
          {...gestureHandlers}
          className="h-full w-full overflow-auto bg-bg"
        >
          <div ref={scrolledContentRef} className="flex min-w-full flex-col items-center gap-1 py-0.5">
            {meta.pageNames.map((_, idx) => {
              const dims = computeComicImageDimensions(
                fitMode,
                stageSize,
                naturalSizes[idx] ?? null,
                zoom,
                false,
              );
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
                        height: 'auto' as const,
                        maxWidth: 'none' as const,
                      }
                    : {
                        width: 'auto' as const,
                        height: `${dims.height}px`,
                        maxWidth: 'none' as const,
                      };
              return (
                <div key={idx} className="relative m-auto shrink-0">
                  <img
                    ref={(el) => {
                      if (el) pageNodesRef.current.set(idx, el);
                      else pageNodesRef.current.delete(idx);
                    }}
                    src={buildComicPageUrl(book.id, idx)}
                    alt={`Página ${idx + 1} de ${meta.pageCount}`}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onLoad={(e) => handleImageLoad(idx, e)}
                    style={style}
                    className="block select-none"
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
        </div>
      </div>
    );
  }

  const getSpreadIndices = (startIdx: number) =>
    !doublePage || startIdx >= meta.pageCount - 1
      ? [startIdx]
      : rtl
        ? [startIdx + 1, startIdx]
        : [startIdx, startIdx + 1];

  const activeIndices = getSpreadIndices(pageIdx);
  const spreadNeedsHorizontalScroll = activeIndices.some((idx) => {
    const dims = computeComicImageDimensions(
      fitMode,
      stageSize,
      naturalSizes[idx] ?? null,
      zoom,
      doublePage && activeIndices.length > 1,
    );
    return dims.width * (activeIndices.length > 1 ? 2 : 1) > stageSize.width + 6;
  });

  const renderSpread = (startIdx: number) => {
    const indices = getSpreadIndices(startIdx);
    return (
      <div className="flex w-max min-w-full items-start justify-center gap-1">
        {indices.map((idx) => {
          const dims = computeComicImageDimensions(
            fitMode,
            stageSize,
            naturalSizes[idx] ?? null,
            zoom,
            doublePage && indices.length > 1,
          );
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
                    height: 'auto' as const,
                    maxWidth: 'none' as const,
                  }
                : {
                    width: `${dims.width}px`,
                    height: `${dims.height}px`,
                    maxWidth: 'none' as const,
                  };

          return (
            <div key={`${book.id}-${idx}`} className="relative m-auto shrink-0">
              <img
                src={buildComicPageUrl(book.id, idx)}
                alt={`Página ${idx + 1} de ${meta.pageCount}`}
                draggable={false}
                decoding="async"
                onLoad={(e) => handleImageLoad(idx, e)}
                style={style}
                className="block select-none"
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

  // No modo original / zoom alto com overflow horizontal, desativa arraste de virada para permitir pan livre.
  const enableInteractiveTurn =
    pageTurnAnimation && !disableTapZones && !spreadNeedsHorizontalScroll && zoom <= 1.02;

  return (
    <div ref={stageRef} className="h-full w-full bg-bg">
      <div
        ref={paginatedScrollRef}
        onClick={handleContainerClick}
        {...gestureHandlers}
        className="flex h-full w-full overflow-auto bg-bg"
      >
        <div
          ref={paginatedContentRef}
          className="m-auto flex min-h-full min-w-full items-center justify-center"
        >
          <PageTurnAnimator
            pageKey={pageIdx}
            direction={direction}
            enabled={pageTurnAnimation}
            interactive={enableInteractiveTurn}
            disabled={disableTapZones || spreadNeedsHorizontalScroll || zoom > 1.02}
            canPrev={pageIdx > 0}
            canNext={pageIdx + step < meta.pageCount || (doublePage && pageIdx < meta.pageCount - 1)}
            rtl={rtl}
            leafImageSrc={!doublePage ? buildComicPageUrl(book.id, pageIdx) : null}
            prevLeafImageSrc={
              !doublePage && prevIdx !== null ? buildComicPageUrl(book.id, prevIdx) : null
            }
            previousContent={prevIdx !== null ? renderSpread(prevIdx) : undefined}
            prevPreview={pageIdx > 0 ? renderSpread(Math.max(0, pageIdx - step)) : undefined}
            nextPreview={
              pageIdx + step < meta.pageCount
                ? renderSpread(Math.min(meta.pageCount - 1, pageIdx + step))
                : undefined
            }
            onTurnPrev={() => goToIndex(pageIdxRef.current - step)}
            onTurnNext={() => goToIndex(pageIdxRef.current + step)}
          >
            {renderSpread(pageIdx)}
          </PageTurnAnimator>
        </div>
      </div>
    </div>
  );
});
