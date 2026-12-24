import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { AlertCircle } from 'lucide-react';
import { buildComicPageUrl } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import type { BookItem, ComicFitMode, ComicMetadata, ReaderFlowMode } from '@/types/domain';
import {
  computePagePercentage,
  computeTargetPageWidth,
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLImageElement>>(new Map());
  const scrollRafRef = useRef<number | null>(null);
  const pageIdxRef = useRef(0);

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
      }
    },
    [total, flowMode, emitLocation, scrollToContinuousIndex],
  );

  useImperativeHandle(ref, () => ({
    prev: () => goToIndex(pageIdxRef.current - step),
    next: () => goToIndex(pageIdxRef.current + step),
    goToLocator: (locator: string) => {
      const parsed = Number.parseInt(locator, 10);
      if (Number.isFinite(parsed)) goToIndex(parsed);
    },
    goToFraction: (fraction: number) => {
      if (total <= 0) return;
      goToIndex(pageFromFraction(fraction, total) - 1);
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

        const thumbs = loaded.pageNames.slice(0, 60).map((_, idx) => ({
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

  // Posiciona na página atual ao entrar no modo contínuo
  useEffect(() => {
    if (flowMode !== 'scrolled' || !meta) return;
    const target = pageIdxRef.current;
    const timer = window.setTimeout(() => scrollToContinuousIndex(target), 40);
    return () => window.clearTimeout(timer);
  }, [flowMode, meta, scrollToContinuousIndex]);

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

      const centeredIdx = findCenteredPageNumber(container.scrollTop, container.clientHeight, boxes) - 1;
      if (centeredIdx !== pageIdxRef.current) {
        pageIdxRef.current = centeredIdx;
        setPageIdx(centeredIdx);
        emitLocation(centeredIdx, meta.pageCount);
      }
    });
  }, [meta, emitLocation]);

  const handleContainerClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disableTapZones) return;
    const w = e.currentTarget.clientWidth || window.innerWidth;
    const ratio = e.clientX / Math.max(w, 1);
    if (ratio < 0.25) onSideTap?.('left');
    else if (ratio > 0.75) onSideTap?.('right');
    else onCenterTap?.();
  };

  const isMobileStage = stageSize.width < 640;
  const targetWidthPx = useMemo(
    () => Math.max(240, Math.round(computeTargetPageWidth(stageSize.width, isMobileStage) * zoom)),
    [stageSize.width, isMobileStage, zoom],
  );

  if (loading) {
    return (
      <div
        ref={stageRef}
        className="flex h-full items-center justify-center bg-[#18191B] text-sm text-white/60"
      >
        Abrindo {book.format.toUpperCase()}...
      </div>
    );
  }

  if (error || !meta || meta.pageCount === 0) {
    return (
      <div
        ref={stageRef}
        className="flex h-full flex-col items-center justify-center gap-3 bg-[#18191B] p-6 text-center"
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
      <div ref={stageRef} className="h-full w-full bg-[#18191B]">
        <div
          ref={scrollContainerRef}
          onScroll={handleContinuousScroll}
          onClick={handleContainerClick}
          className="h-full w-full overflow-y-auto overflow-x-auto bg-[#18191B]"
        >
          <div className="mx-auto flex flex-col items-center gap-1 py-0.5">
            {meta.pageNames.map((_, idx) => (
              <div key={idx} className="relative inline-block max-w-full">
                <img
                  ref={(el) => {
                    if (el) pageNodesRef.current.set(idx, el);
                    else pageNodesRef.current.delete(idx);
                  }}
                  src={buildComicPageUrl(book.id, idx)}
                  alt={`Página ${idx + 1} de ${meta.pageCount}`}
                  loading="lazy"
                  decoding="async"
                  style={{
                    width: fitMode === 'original' ? undefined : `${targetWidthPx}px`,
                    maxHeight: fitMode === 'height' ? `${Math.max(240, stageSize.height - 4)}px` : undefined,
                  }}
                  className="block max-w-full object-contain"
                />
                <PageInkOverlay locatorKey={String(idx)} isLightBackground={false} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const imageStyle =
    fitMode === 'height'
      ? { maxHeight: `${Math.max(240, stageSize.height - 4)}px`, width: 'auto' as const }
      : fitMode === 'width'
        ? { width: `${doublePage ? Math.round(targetWidthPx / 2) : targetWidthPx}px`, height: 'auto' as const }
        : { maxWidth: 'none' as const, height: 'auto' as const };

  const renderSpread = (startIdx: number) => {
    const indices =
      !doublePage || startIdx >= meta.pageCount - 1
        ? [startIdx]
        : rtl
          ? [startIdx + 1, startIdx]
          : [startIdx, startIdx + 1];

    return (
      <div
        className="flex items-center justify-center gap-1"
        style={
          fitMode === 'height'
            ? { transform: zoom === 1 ? undefined : `scale(${zoom})`, transformOrigin: 'center center' }
            : undefined
        }
      >
        {indices.map((idx) => (
          <div key={`${book.id}-${idx}`} className="relative inline-block max-w-full">
            <img
              src={buildComicPageUrl(book.id, idx)}
              alt={`Página ${idx + 1} de ${meta.pageCount}`}
              draggable={false}
              style={imageStyle}
              className="block max-w-full object-contain"
            />
            <PageInkOverlay locatorKey={String(idx)} isLightBackground={false} />
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      ref={stageRef}
      onClick={handleContainerClick}
      className="flex h-full w-full items-center justify-center overflow-auto bg-[#18191B]"
    >
      <PageTurnAnimator
        pageKey={pageIdx}
        direction={direction}
        enabled={pageTurnAnimation}
        interactive
        disabled={disableTapZones}
        canPrev={pageIdx > 0}
        canNext={pageIdx + step < meta.pageCount || (doublePage && pageIdx < meta.pageCount - 1)}
        rtl={rtl}
        previousContent={prevIdx !== null ? renderSpread(prevIdx) : undefined}
        prevPreview={pageIdx > 0 ? renderSpread(Math.max(0, pageIdx - step)) : undefined}
        nextPreview={
          pageIdx + step < meta.pageCount ? renderSpread(Math.min(meta.pageCount - 1, pageIdx + step)) : undefined
        }
        onTurnPrev={() => goToIndex(pageIdxRef.current - step)}
        onTurnNext={() => goToIndex(pageIdxRef.current + step)}
      >
        {renderSpread(pageIdx)}
      </PageTurnAnimator>
    </div>
  );
});
