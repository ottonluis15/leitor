import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AlertCircle } from 'lucide-react';
import { useViewportZoomPan } from '@/hooks/useViewportZoomPan';
import { buildRawBookUrl } from '@/services/bookProtocol';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import { PdfHighlightOverlay } from '@/components/annotations/PdfHighlightOverlay';
import type { TextSelectionInfo } from '@/components/annotations/HighlightPopover';
import type { BookItem, ComicFitMode, NormalizedRect, ReaderFlowMode } from '@/types/domain';
import {
  computeChapterProgressByPage,
  computePagePercentage,
  computePdfContinuousWidth,
  computeTargetPageWidth,
  findCenteredPageNumber,
  formatPdfContinuousLocator,
  pageFromFraction,
  parsePdfLocator,
  type PageLayoutBox,
} from '../readerProgress';
import { LruPageCache } from './pdfPageCache';
import type { ReaderHandle, ReaderLocation, ReaderSearchHit, TocItem } from '../readerTypes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

class BookRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private url: string;
  constructor(length: number, url: string) {
    super(length, new Uint8Array(0));
    this.url = url;
  }
  requestDataRange(begin: number, end: number): void {
    const inclusiveEnd = Math.max(begin, end - 1);
    void fetch(this.url, { headers: { Range: `bytes=${begin}-${inclusiveEnd}` } })
      .then(async (res) => {
        if (!res.ok && res.status !== 206) return;
        const buf = new Uint8Array(await res.arrayBuffer());
        this.onDataRange(begin, buf);
      })
      .catch(() => {});
  }
}

interface PdfEngineProps {
  book: BookItem;
  flowMode: ReaderFlowMode;
  pageTurnAnimation: boolean;
  fitMode: ComicFitMode;
  zoom: number;
  doublePage?: boolean;
  isTouchLandscape?: boolean;
  initialLocator: string | null;
  disableTapZones?: boolean;
  tempOverlayColor?: string | null;
  isOledTheme?: boolean;
  onZoomChange?: (zoom: number) => void;
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded: (toc: TocItem[]) => void;
  onThumbnailsLoaded: (thumbs: Array<{ index: number; label: string; src: string }>) => void;
  onTextSelected?: (selection: TextSelectionInfo | null) => void;
  onCenterTap?: () => void;
  onSideTap?: (side: 'left' | 'right') => void;
}

function captureSelectionRects(range: Range, pageEl: HTMLElement): NormalizedRect[] {
  const pageRect = pageEl.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];
  const rawRects = Array.from(range.getClientRects());
  const normalized: NormalizedRect[] = [];

  for (const r of rawRects) {
    const x = Math.max(0, Math.min(1, (r.left - pageRect.left) / pageRect.width));
    const y = Math.max(0, Math.min(1, (r.top - pageRect.top) / pageRect.height));
    const right = Math.max(0, Math.min(1, (r.right - pageRect.left) / pageRect.width));
    const bottom = Math.max(0, Math.min(1, (r.bottom - pageRect.top) / pageRect.height));
    const width = right - x;
    const height = bottom - y;
    if (width > 0.002 && height > 0.002) {
      normalized.push({ x, y, width, height });
    }
  }
  return normalized;
}

interface OfficialPdfTextLayerProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  numPages: number;
  cssScale: number;
  disabled: boolean;
  onEmitSelection: (info: TextSelectionInfo) => void;
}

/**
 * Camada oficial de texto do PDF.js (`pdfjsLib.TextLayer` + `setLayerDimensions` + `pdfTextLayer.css`).
 * Garante alinhamento exato com o canvas em qualquer zoom, rotação ou fonte e texto transparente em ::selection.
 */
const OfficialPdfTextLayer = memo(function OfficialPdfTextLayer({
  doc,
  pageNumber,
  numPages,
  cssScale,
  disabled,
  onEmitSelection,
}: OfficialPdfTextLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const textLayerRef = useRef<pdfjsLib.TextLayer | null>(null);

  useEffect(() => {
    const container = layerRef.current;
    if (!container || cssScale <= 0) return;

    let cancelled = false;
    textLayerRef.current?.cancel();
    textLayerRef.current = null;
    container.innerHTML = '';

    void doc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled || !layerRef.current) return;
        const viewport = page.getViewport({ scale: cssScale });
        const el = layerRef.current;
        el.style.setProperty('--scale-factor', String(viewport.scale));
        el.style.setProperty('--total-scale-factor', String(viewport.scale));
        if (typeof pdfjsLib.setLayerDimensions === 'function') {
          pdfjsLib.setLayerDimensions(el, viewport);
        } else {
          el.style.width = `${viewport.width}px`;
          el.style.height = `${viewport.height}px`;
        }

        const layer = new pdfjsLib.TextLayer({
          textContentSource: page.streamTextContent(),
          container: el,
          viewport,
        });
        textLayerRef.current = layer;
        await layer.render();
      })
      .catch(() => {
        // Cancelamento ou erro isolado na camada de texto não interrompe a leitura
      });

    return () => {
      cancelled = true;
      textLayerRef.current?.cancel();
      textLayerRef.current = null;
    };
  }, [doc, pageNumber, cssScale]);

  const emitSelection = () => {
    if (disabled) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const container = layerRef.current;
    if (!container || !container.contains(sel.anchorNode)) return;
    const quoteExact = sel.toString().trim();
    if (!quoteExact) return;

    const range = sel.getRangeAt(0);
    const bounding = range.getBoundingClientRect();
    const rects = captureSelectionRects(range, container);
    const fullText = container.textContent ?? '';
    const idx = fullText.indexOf(quoteExact);
    const quotePrefix = idx > 0 ? fullText.slice(Math.max(0, idx - 32), idx) : '';
    const quoteSuffix =
      idx >= 0 ? fullText.slice(idx + quoteExact.length, idx + quoteExact.length + 32) : '';

    onEmitSelection({
      locatorType: 'pdf_page',
      locatorValue: String(pageNumber),
      quoteExact,
      quotePrefix,
      quoteSuffix,
      chapterTitle: `Página ${pageNumber}`,
      pageNumber,
      percentage: computePagePercentage(pageNumber, numPages),
      x: bounding.left + bounding.width / 2,
      y: bounding.top,
      selectionRect: {
        left: bounding.left,
        top: bounding.top,
        right: bounding.right,
        bottom: bounding.bottom,
      },
      rects,
    });
  };

  useEffect(() => {
    if (disabled) return;
    let timer: number | null = null;
    const onSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        emitSelection();
      }, 140);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  });

  return (
    <div
      ref={layerRef}
      data-pdf-text=""
      onMouseUp={() => window.setTimeout(emitSelection, 20)}
      onTouchEnd={() => window.setTimeout(emitSelection, 60)}
      onContextMenu={(e) => {
        const sel = window.getSelection()?.toString() ?? '';
        if (sel.trim().length > 0) e.preventDefault();
      }}
      className={`textLayer z-15 ${disabled ? 'pointer-events-none' : 'pointer-events-auto'}`}
    />
  );
});

function isCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return 'name' in err && (err as { name?: string }).name === 'RenderingCancelledException';
}

interface CachedPageBitmap {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  cssScale: number;
  dataUrl: string | null;
}

async function renderPageToOffscreen(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  cssScale: number,
  dpr: number,
  taskOut: { current: pdfjsLib.RenderTask | null },
  captureDataUrl = false,
): Promise<CachedPageBitmap | null> {
  const page = await doc.getPage(pageNumber);
  const cssVp = page.getViewport({ scale: cssScale });
  const renderVp = page.getViewport({ scale: cssScale * dpr });
  const off = document.createElement('canvas');
  off.width = Math.max(1, Math.floor(renderVp.width));
  off.height = Math.max(1, Math.floor(renderVp.height));
  const ctx = off.getContext('2d');
  if (!ctx) return null;

  const task = page.render({ canvas: off, canvasContext: ctx, viewport: renderVp });
  taskOut.current = task;
  try {
    await task.promise;
    let dataUrl: string | null = null;
    if (captureDataUrl) {
      try {
        dataUrl = off.toDataURL('image/jpeg', 0.72);
      } catch {
        dataUrl = null;
      }
    }
    return {
      canvas: off,
      cssWidth: cssVp.width,
      cssHeight: cssVp.height,
      cssScale,
      dataUrl,
    };
  } catch (err) {
    if (isCancelledError(err)) return null;
    throw err;
  } finally {
    if (taskOut.current === task) {
      taskOut.current = null;
    }
  }
}

function drawBitmapToCanvas(target: HTMLCanvasElement, bitmap: CachedPageBitmap): void {
  target.width = bitmap.canvas.width;
  target.height = bitmap.canvas.height;
  target.style.width = `${bitmap.cssWidth}px`;
  target.style.height = `${bitmap.cssHeight}px`;
  const ctx = target.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(bitmap.canvas, 0, 0);
}

const CanvasMirror = memo(function CanvasMirror({ source }: { source: CachedPageBitmap }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (ref.current) {
      drawBitmapToCanvas(ref.current, source);
    }
  }, [source]);

  return (
    <canvas
      ref={ref}
      className="block max-w-full bg-white"
      style={{ width: `${source.cssWidth}px`, height: `${source.cssHeight}px` }}
    />
  );
});

interface OutlineNode {
  title: string;
  dest?: string | unknown[] | null;
  items?: OutlineNode[];
}

async function resolveOutlineTree(
  doc: pdfjsLib.PDFDocumentProxy,
  nodes: OutlineNode[],
  maxNodes = 250,
  counter = { count: 0 },
): Promise<TocItem[]> {
  const out: TocItem[] = [];
  for (const node of nodes) {
    if (counter.count >= maxNodes) break;
    counter.count += 1;
    let pageNumber: number | null = null;
    try {
      if (node.dest) {
        const dest =
          typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest;
        if (Array.isArray(dest) && dest[0]) {
          pageNumber = (await doc.getPageIndex(dest[0] as never)) + 1;
        }
      }
    } catch {
      pageNumber = null;
    }
    const subitems =
      Array.isArray(node.items) && node.items.length > 0
        ? await resolveOutlineTree(doc, node.items, maxNodes, counter)
        : undefined;
    out.push({
      label: node.title || 'Seção',
      href: String(pageNumber ?? 1),
      pageNumber,
      fraction: pageNumber ? computePagePercentage(pageNumber, doc.numPages) / 100 : null,
      subitems,
    });
  }
  return out;
}

interface PdfContinuousPageProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  numPages: number;
  targetWidth: number;
  defaultAspectRatio: number;
  shouldRender: boolean;
  disableTapZones: boolean;
  tempOverlayColor?: string | null;
  isOledTheme?: boolean;
  onEmitSelection: (info: TextSelectionInfo) => void;
  registerNode: (pageNumber: number, el: HTMLDivElement | null) => void;
}

const PdfContinuousPage = memo(function PdfContinuousPage({
  doc,
  pageNumber,
  numPages,
  targetWidth,
  defaultAspectRatio,
  shouldRender,
  disableTapZones,
  tempOverlayColor = null,
  isOledTheme = false,
  onEmitSelection,
  registerNode,
}: PdfContinuousPageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const taskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const [ratio, setRatio] = useState(defaultAspectRatio);
  const [rendered, setRendered] = useState(false);
  const [textScale, setTextScale] = useState(0);

  const reservedHeight = Math.max(120, Math.round(targetWidth / Math.max(ratio, 0.25)));

  useEffect(() => {
    if (!shouldRender) {
      taskRef.current?.cancel();
      taskRef.current = null;
      return;
    }

    let cancelled = false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    void doc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        const pageRatio = baseVp.height > 0 ? baseVp.width / baseVp.height : defaultAspectRatio;
        setRatio(pageRatio);
        const cssScale = Math.max(0.25, targetWidth / Math.max(baseVp.width, 1));
        const result = await renderPageToOffscreen(doc, pageNumber, cssScale, dpr, taskRef, false);
        if (cancelled || !result) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        drawBitmapToCanvas(canvas, result);
        setRendered(true);
        setTextScale(cssScale);
      })
      .catch((err) => {
        if (!isCancelledError(err)) {
          // Erro isolado não interrompe o restante do documento.
        }
      });

    return () => {
      cancelled = true;
      taskRef.current?.cancel();
      taskRef.current = null;
    };
  }, [doc, pageNumber, targetWidth, defaultAspectRatio, shouldRender]);

  return (
    <div
      ref={(el) => registerNode(pageNumber, el)}
      data-page-number={pageNumber}
      style={{
        width: `${targetWidth}px`,
        height: `${reservedHeight}px`,
        aspectRatio: `${ratio}`,
      }}
      className="relative m-auto shrink-0 overflow-hidden bg-bg-elevated"
    >
      <canvas
        ref={canvasRef}
        className={`block h-full w-full bg-white transition-opacity duration-150 ${
          rendered ? 'opacity-100' : 'opacity-0'
        }`}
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
      <PdfHighlightOverlay locatorKey={String(pageNumber)} />
      {shouldRender && textScale > 0 && (
        <OfficialPdfTextLayer
          doc={doc}
          pageNumber={pageNumber}
          numPages={numPages}
          cssScale={textScale}
          disabled={disableTapZones}
          onEmitSelection={onEmitSelection}
        />
      )}
      <PageInkOverlay locatorKey={String(pageNumber)} isLightBackground />
    </div>
  );
});

export const PdfEngine = forwardRef<ReaderHandle, PdfEngineProps>(function PdfEngine(
  {
    book,
    flowMode,
    pageTurnAnimation,
    fitMode,
    zoom,
    doublePage = false,
    isTouchLandscape = false,
    initialLocator,
    disableTapZones = false,
    tempOverlayColor = null,
    isOledTheme = false,
    onZoomChange,
    onLocationChange,
    onTocLoaded,
    onThumbnailsLoaded,
    onTextSelected,
    onCenterTap,
    onSideTap,
  },
  ref,
) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [defaultAspectRatio, setDefaultAspectRatio] = useState(0.707);
  const [basePageWidthPt, setBasePageWidthPt] = useState(595);
  const [stageSize, setStageSize] = useState({ width: 960, height: 720 });
  const [primaryScale, setPrimaryScale] = useState(0);
  const [secondaryScale, setSecondaryScale] = useState(0);
  const [prevBitmap, setPrevBitmap] = useState<CachedPageBitmap | null>(null);
  const [currentDataUrl, setCurrentDataUrl] = useState<string | null>(null);
  const [neighborPreviews, setNeighborPreviews] = useState<{
    prev: CachedPageBitmap | null;
    next: CachedPageBitmap | null;
  }>({ prev: null, next: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrolledContentRef = useRef<HTMLDivElement | null>(null);
  const paginatedScrollRef = useRef<HTMLDivElement | null>(null);
  const paginatedContentRef = useRef<HTMLDivElement | null>(null);
  const singleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const secondCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const cacheRef = useRef(new LruPageCache<CachedPageBitmap>(7));
  const thumbCacheRef = useRef(new Map<number, string>());
  const thumbInflightRef = useRef(new Map<number, Promise<string | null>>());
  const activeRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const secondRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const prefetchTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const renderEpochRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const tocRef = useRef<TocItem[]>([]);
  const currentPageRef = useRef(1);
  const initialRatioRef = useRef(0);
  const lastRenderedBitmapRef = useRef<CachedPageBitmap | null>(null);
  const lastSelectionAtRef = useRef(0);
  const onTextSelectedRef = useRef(onTextSelected);

  const activeScrollRef = flowMode === 'scrolled' ? scrollContainerRef : paginatedScrollRef;
  const activeContentRef = flowMode === 'scrolled' ? scrolledContentRef : paginatedContentRef;

  const { shouldSuppressClick, gestureHandlers } = useViewportZoomPan({
    containerRef: activeScrollRef,
    contentRef: activeContentRef,
    zoom,
    minZoom: 0.5,
    maxZoom: 3,
    doubleTapZoom: 1.9,
    drawMode: disableTapZones,
    onZoomChange,
  });

  useEffect(() => {
    onTextSelectedRef.current = onTextSelected;
  });

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  const handleEmitSelection = useCallback((info: TextSelectionInfo) => {
    lastSelectionAtRef.current = performance.now();
    onTextSelectedRef.current?.(info);
  }, []);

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
    (page: number, total: number, intraPageRatio = 0) => {
      if (total <= 0) return;
      const chap = computeChapterProgressByPage(tocRef.current, page, total);
      const locatorValue =
        flowMode === 'scrolled'
          ? formatPdfContinuousLocator(page, intraPageRatio)
          : String(page);
      onLocationChange({
        locatorType: 'pdf_page',
        locatorValue,
        chapterTitle: chap.item?.label ?? null,
        chapterHref: chap.item?.href ?? null,
        chapterProgress: chap.item ? chap.progress : null,
        currentPage: page,
        totalPages: total,
        percentage: computePagePercentage(page, total),
        fallbackFraction: page / total,
      });
    },
    [onLocationChange, flowMode],
  );

  const registerPageNode = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) pageNodesRef.current.set(pageNumber, el);
    else pageNodesRef.current.delete(pageNumber);
  }, []);

  const scrollToContinuousPage = useCallback((page: number, intraRatio = 0) => {
    const el = pageNodesRef.current.get(page);
    const container = scrollContainerRef.current;
    if (!el || !container) return;
    if (intraRatio > 0.01) {
      const offsetTop = el.offsetTop + el.offsetHeight * intraRatio - container.clientHeight * 0.15;
      container.scrollTop = Math.max(0, offsetTop);
    } else {
      el.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, []);

  const step = flowMode === 'paginated' && doublePage ? 2 : 1;

  const goToPage = useCallback(
    (target: number, intraRatio = 0) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, target));
      if (flowMode === 'paginated' && pageTurnAnimation && clamped !== currentPageRef.current) {
        setPrevBitmap(lastRenderedBitmapRef.current);
      }
      setDirection(clamped >= currentPageRef.current ? 'next' : 'prev');
      setCurrentPage(clamped);
      currentPageRef.current = clamped;
      emitLocation(clamped, numPages, intraRatio);
      if (flowMode === 'scrolled') {
        scrollToContinuousPage(clamped, intraRatio);
      } else if (paginatedScrollRef.current) {
        paginatedScrollRef.current.scrollTop = 0;
        paginatedScrollRef.current.scrollLeft = 0;
      }
    },
    [numPages, flowMode, pageTurnAnimation, emitLocation, scrollToContinuousPage],
  );

  const getPageThumbnail = useCallback(
    async (pageNumber: number): Promise<string | null> => {
      if (!pdfDoc || pageNumber < 1 || pageNumber > pdfDoc.numPages) return null;
      const cached = thumbCacheRef.current.get(pageNumber);
      if (cached) return cached;
      const inflight = thumbInflightRef.current.get(pageNumber);
      if (inflight) return inflight;

      const promise = (async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          const vp = page.getViewport({ scale: 0.22 });
          const off = document.createElement('canvas');
          off.width = Math.max(1, Math.floor(vp.width));
          off.height = Math.max(1, Math.floor(vp.height));
          const ctx = off.getContext('2d');
          if (!ctx) return null;
          await page.render({ canvas: off, canvasContext: ctx, viewport: vp }).promise;
          const url = off.toDataURL('image/jpeg', 0.58);
          if (thumbCacheRef.current.size > 160) {
            const firstKey = thumbCacheRef.current.keys().next().value;
            if (firstKey !== undefined) thumbCacheRef.current.delete(firstKey);
          }
          thumbCacheRef.current.set(pageNumber, url);
          return url;
        } catch {
          return null;
        } finally {
          thumbInflightRef.current.delete(pageNumber);
        }
      })();

      thumbInflightRef.current.set(pageNumber, promise);
      return promise;
    },
    [pdfDoc],
  );

  useImperativeHandle(ref, () => ({
    prev: () => goToPage(currentPageRef.current - step),
    next: () => goToPage(currentPageRef.current + step),
    prevChapter: () => {
      const chap = computeChapterProgressByPage(tocRef.current, currentPageRef.current, numPages);
      if (chap.prev?.pageNumber) goToPage(chap.prev.pageNumber);
    },
    nextChapter: () => {
      const chap = computeChapterProgressByPage(tocRef.current, currentPageRef.current, numPages);
      if (chap.next?.pageNumber) goToPage(chap.next.pageNumber);
    },
    goToPage: (page: number) => goToPage(page),
    goToLocator: (locator: string) => {
      const parsed = parsePdfLocator(locator);
      goToPage(parsed.page, parsed.ratio);
    },
    goToFraction: (fraction: number) => {
      if (numPages <= 0) return;
      goToPage(pageFromFraction(fraction, numPages));
    },
    getPageThumbnail,
    search: async (query: string): Promise<ReaderSearchHit[]> => {
      if (!pdfDoc) return [];
      const needle = query.toLowerCase();
      const hits: ReaderSearchHit[] = [];
      const limit = Math.min(pdfDoc.numPages, 250);
      for (let i = 1; i <= limit; i += 1) {
        const page = await pdfDoc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items.map((item) => ('str' in item ? item.str : '')).join(' ');
        const idx = text.toLowerCase().indexOf(needle);
        if (idx !== -1) {
          const start = Math.max(0, idx - 32);
          const end = Math.min(text.length, idx + needle.length + 48);
          hits.push({
            id: `pdf-${i}-${idx}`,
            label: `Página ${i}`,
            excerpt: text.slice(start, end),
            locator: String(i),
          });
          if (hits.length >= 60) break;
        }
      }
      return hits;
    },
  }));

  useEffect(() => {
    let cancelled = false;
    const cache = cacheRef.current;
    const thumbCache = thumbCacheRef.current;
    cache.clear();
    thumbCache.clear();
    lastRenderedBitmapRef.current = null;
    tocRef.current = [];

    const openPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        await loadingTaskRef.current?.destroy();
        const url = buildRawBookUrl(book.id);
        const head = await fetch(url, { method: 'HEAD' });
        const totalLen = Number(head.headers.get('content-length') ?? book.fileSize);
        const transport = new BookRangeTransport(totalLen, url);

        const task = pdfjsLib.getDocument({
          range: transport,
          rangeChunkSize: 65536,
          disableAutoFetch: true,
          disableStream: true,
        });
        loadingTaskRef.current = task;
        const doc = await task.promise;
        if (cancelled) return;

        const firstPage = await doc.getPage(1);
        if (cancelled) return;
        const firstVp = firstPage.getViewport({ scale: 1 });
        setDefaultAspectRatio(firstVp.height > 0 ? firstVp.width / firstVp.height : 0.707);
        setBasePageWidthPt(firstVp.width > 0 ? firstVp.width : 595);

        setPdfDoc(doc);
        setNumPages(doc.numPages);

        const parsed = parsePdfLocator(initialLocator);
        const startPage = Math.max(1, Math.min(doc.numPages, parsed.page));
        initialRatioRef.current = parsed.ratio;
        setCurrentPage(startPage);
        currentPageRef.current = startPage;
        emitLocation(startPage, doc.numPages, parsed.ratio);
        setLoading(false);

        const outline = await doc.getOutline().catch(() => null);
        if (!cancelled && outline && outline.length > 0) {
          const toc = await resolveOutlineTree(doc, outline as OutlineNode[]);
          if (!cancelled) {
            tocRef.current = toc;
            onTocLoaded(toc);
            emitLocation(currentPageRef.current, doc.numPages, initialRatioRef.current);
          }
        } else if (!cancelled) {
          onTocLoaded([]);
        }

        // Notifica lista vazia ou apenas as primeiras prévias; o restante é lazy via getPageThumbnail!
        if (!cancelled) onThumbnailsLoaded([]);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    };

    void openPdf();
    return () => {
      cancelled = true;
      activeRenderTaskRef.current?.cancel();
      secondRenderTaskRef.current?.cancel();
      prefetchTaskRef.current?.cancel();
      if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current);
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      cache.clear();
      thumbCache.clear();
      void loadingTaskRef.current?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  const isMobileStage = stageSize.width < 640;
  const targetContinuousWidth = useMemo(
    () =>
      computePdfContinuousWidth(
        fitMode,
        stageSize,
        basePageWidthPt,
        defaultAspectRatio,
        zoom,
      ),
    [fitMode, stageSize, basePageWidthPt, defaultAspectRatio, zoom],
  );

  const computePaginatedScale = useCallback(
    (baseWidth: number, baseHeight: number): number => {
      const spreadWidth =
        doublePage && flowMode === 'paginated'
          ? Math.max(180, Math.floor((stageSize.width - 12) / 2))
          : stageSize.width;
      if (fitMode === 'height') {
        return Math.max(0.25, ((stageSize.height - 4) / Math.max(baseHeight, 1)) * zoom);
      }
      if (fitMode === 'original') {
        return Math.max(0.25, zoom);
      }
      const targetW =
        doublePage && flowMode === 'paginated'
          ? spreadWidth
          : computeTargetPageWidth(stageSize.width, isMobileStage, {
              isTouchLandscape,
              fitWidthFull: fitMode === 'width',
            });
      return Math.max(0.25, (targetW / Math.max(baseWidth, 1)) * zoom);
    },
    [fitMode, doublePage, flowMode, stageSize.width, stageSize.height, isMobileStage, isTouchLandscape, zoom],
  );

  useEffect(() => {
    if (!pdfDoc || flowMode !== 'paginated') return;
    const epoch = ++renderEpochRef.current;
    activeRenderTaskRef.current?.cancel();
    activeRenderTaskRef.current = null;
    secondRenderTaskRef.current?.cancel();
    secondRenderTaskRef.current = null;
    prefetchTaskRef.current?.cancel();
    prefetchTaskRef.current = null;
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const roundedStageW = Math.round(stageSize.width / 8) * 8;
    const roundedStageH = Math.round(stageSize.height / 8) * 8;
    const keyFor = (p: number) =>
      `${p}:${fitMode}:${doublePage ? 2 : 1}:${zoom.toFixed(2)}:${roundedStageW}x${roundedStageH}:${dpr}`;

    const syncNeighborPreviews = () => {
      setNeighborPreviews({
        prev: currentPage > 1 ? (cacheRef.current.get(keyFor(currentPage - 1)) ?? null) : null,
        next:
          currentPage < numPages ? (cacheRef.current.get(keyFor(currentPage + 1)) ?? null) : null,
      });
    };

    const schedulePrefetch = () => {
      prefetchTimerRef.current = window.setTimeout(() => {
        if (renderEpochRef.current !== epoch) return;
        const candidates = [currentPage + 1, currentPage - 1, currentPage + 2].filter(
          (p) => p >= 1 && p <= numPages && !cacheRef.current.has(keyFor(p)),
        );
        if (candidates.length === 0) {
          syncNeighborPreviews();
          return;
        }
        const runNext = async () => {
          for (const target of candidates) {
            if (renderEpochRef.current !== epoch) return;
            try {
              const pObj = await pdfDoc.getPage(target);
              if (renderEpochRef.current !== epoch) return;
              const bVp = pObj.getViewport({ scale: 1 });
              const cssScale = computePaginatedScale(bVp.width, bVp.height);
              const bmp = await renderPageToOffscreen(
                pdfDoc,
                target,
                cssScale,
                dpr,
                prefetchTaskRef,
                false,
              );
              if (bmp && renderEpochRef.current === epoch) {
                cacheRef.current.set(keyFor(target), bmp);
                if (target === currentPage - 1 || target === currentPage + 1) {
                  syncNeighborPreviews();
                }
              }
            } catch (err) {
              if (!isCancelledError(err)) {
                // Silencioso em prefetch
              }
            }
          }
        };
        void runNext();
      }, 80);
    };

    let cancelled = false;
    const currentKey = keyFor(currentPage);
    const cached = cacheRef.current.get(currentKey);

    const renderSecondPageIfNeeded = async () => {
      const rightPageNum = currentPage + 1;
      if (!doublePage || rightPageNum > numPages) {
        setSecondaryScale(0);
        return;
      }
      const p2 = await pdfDoc.getPage(rightPageNum);
      if (cancelled || renderEpochRef.current !== epoch) return;
      const bVp2 = p2.getViewport({ scale: 1 });
      const cssScale2 = computePaginatedScale(bVp2.width, bVp2.height);
      const bmp2 = await renderPageToOffscreen(
        pdfDoc,
        rightPageNum,
        cssScale2,
        dpr,
        secondRenderTaskRef,
        false,
      );
      if (cancelled || !bmp2 || renderEpochRef.current !== epoch) return;
      if (secondCanvasRef.current) {
        drawBitmapToCanvas(secondCanvasRef.current, bmp2);
      }
      setSecondaryScale(cssScale2);
    };

    if (cached) {
      if (singleCanvasRef.current) {
        drawBitmapToCanvas(singleCanvasRef.current, cached);
      }
      lastRenderedBitmapRef.current = cached;
      setPrimaryScale(cached.cssScale);
      setCurrentDataUrl(cached.dataUrl);
      window.requestAnimationFrame(() => {
        if (!cancelled && renderEpochRef.current === epoch) {
          syncNeighborPreviews();
        }
      });
      void renderSecondPageIfNeeded();
      schedulePrefetch();
      return () => {
        cancelled = true;
      };
    }

    void pdfDoc
      .getPage(currentPage)
      .then(async (page) => {
        if (cancelled || renderEpochRef.current !== epoch) return;
        const baseVp = page.getViewport({ scale: 1 });
        const cssScale = computePaginatedScale(baseVp.width, baseVp.height);
        const bmp = await renderPageToOffscreen(
          pdfDoc,
          currentPage,
          cssScale,
          dpr,
          activeRenderTaskRef,
          pageTurnAnimation && !doublePage,
        );
        if (cancelled || !bmp || renderEpochRef.current !== epoch) return;

        cacheRef.current.set(currentKey, bmp);
        lastRenderedBitmapRef.current = bmp;
        if (singleCanvasRef.current) {
          drawBitmapToCanvas(singleCanvasRef.current, bmp);
        }
        setPrimaryScale(bmp.cssScale);
        setCurrentDataUrl(bmp.dataUrl);
        syncNeighborPreviews();
        await renderSecondPageIfNeeded();
        schedulePrefetch();
      })
      .catch((err) => {
        if (!isCancelledError(err) && !cancelled && renderEpochRef.current === epoch) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
      activeRenderTaskRef.current?.cancel();
      secondRenderTaskRef.current?.cancel();
      prefetchTaskRef.current?.cancel();
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
    };
  }, [
    pdfDoc,
    currentPage,
    numPages,
    flowMode,
    fitMode,
    doublePage,
    zoom,
    stageSize,
    pageTurnAnimation,
    computePaginatedScale,
  ]);

  useEffect(() => {
    if (flowMode !== 'scrolled' || !pdfDoc) return;
    const target = currentPageRef.current;
    const ratio = initialRatioRef.current;
    initialRatioRef.current = 0;
    const timer = window.setTimeout(() => scrollToContinuousPage(target, ratio), 60);
    return () => window.clearTimeout(timer);
  }, [flowMode, fitMode, pdfDoc, scrollToContinuousPage]);

  const handleContinuousScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = scrollContainerRef.current;
      if (!container || numPages <= 0) return;

      const containerRect = container.getBoundingClientRect();
      const boxes: PageLayoutBox[] = [];
      pageNodesRef.current.forEach((node, page) => {
        const rect = node.getBoundingClientRect();
        boxes.push({
          page,
          top: rect.top - containerRect.top + container.scrollTop,
          height: rect.height,
        });
      });
      boxes.sort((a, b) => a.page - b.page);

      const centered = findCenteredPageNumber(container.scrollTop, container.clientHeight, boxes);
      const activeBox = boxes.find((b) => b.page === centered);
      const intraRatio =
        activeBox && activeBox.height > 0
          ? Math.max(0, Math.min(1, (container.scrollTop - activeBox.top) / activeBox.height))
          : 0;

      if (centered !== currentPageRef.current) {
        currentPageRef.current = centered;
        setCurrentPage(centered);
      }
      emitLocation(centered, numPages, intraRatio);
    });
  }, [numPages, emitLocation]);

  const handleContainerClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disableTapZones || shouldSuppressClick()) return;
    if (performance.now() - lastSelectionAtRef.current < 320) return;
    const sel = window.getSelection()?.toString() ?? '';
    if (sel.trim().length > 0) return;
    onTextSelectedRef.current?.(null);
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
        Carregando PDF via HTTP 206 Range...
      </div>
    );
  }

  if (error || !pdfDoc) {
    return (
      <div
        ref={stageRef}
        className="flex h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center"
      >
        <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
        <p className="max-w-md text-sm text-danger">{error ?? 'Falha ao abrir PDF.'}</p>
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
          <div ref={scrolledContentRef} className="flex min-w-full flex-col items-center gap-2 py-1">
            {Array.from({ length: numPages }).map((_, idx) => {
              const p = idx + 1;
              return (
                <PdfContinuousPage
                  key={p}
                  doc={pdfDoc}
                  pageNumber={p}
                  numPages={numPages}
                  targetWidth={targetContinuousWidth}
                  defaultAspectRatio={defaultAspectRatio}
                  shouldRender={Math.abs(p - currentPage) <= 2}
                  disableTapZones={disableTapZones}
                  tempOverlayColor={tempOverlayColor}
                  isOledTheme={isOledTheme}
                  onEmitSelection={handleEmitSelection}
                  registerNode={registerPageNode}
                />
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const showRightPage = doublePage && currentPage < numPages;
  const allowInteractiveTurn = pageTurnAnimation && !disableTapZones && zoom <= 1.02;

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
            pageKey={currentPage}
            direction={direction}
            enabled={pageTurnAnimation}
            interactive={allowInteractiveTurn}
            disabled={disableTapZones || zoom > 1.02}
            canPrev={currentPage > 1}
            canNext={currentPage + (doublePage ? 2 : 1) <= numPages || (doublePage && currentPage < numPages)}
            leafImageSrc={!doublePage ? currentDataUrl : null}
            prevLeafImageSrc={!doublePage ? (prevBitmap?.dataUrl ?? null) : null}
            previousContent={prevBitmap ? <CanvasMirror source={prevBitmap} /> : undefined}
            prevPreview={
              neighborPreviews.prev ? <CanvasMirror source={neighborPreviews.prev} /> : undefined
            }
            nextPreview={
              neighborPreviews.next ? <CanvasMirror source={neighborPreviews.next} /> : undefined
            }
            onTurnPrev={() => goToPage(currentPageRef.current - step)}
            onTurnNext={() => goToPage(currentPageRef.current + step)}
          >
            <div className="flex items-start justify-center gap-1">
              <div className="relative inline-block shrink-0">
                <canvas ref={singleCanvasRef} className="block bg-white" />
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
                <PdfHighlightOverlay locatorKey={String(currentPage)} />
                {primaryScale > 0 && (
                  <OfficialPdfTextLayer
                    doc={pdfDoc}
                    pageNumber={currentPage}
                    numPages={numPages}
                    cssScale={primaryScale}
                    disabled={disableTapZones}
                    onEmitSelection={handleEmitSelection}
                  />
                )}
                <PageInkOverlay locatorKey={String(currentPage)} isLightBackground />
              </div>

              {showRightPage && (
                <div className="relative inline-block shrink-0">
                  <canvas ref={secondCanvasRef} className="block bg-white" />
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
                  <PdfHighlightOverlay locatorKey={String(currentPage + 1)} />
                  {secondaryScale > 0 && (
                    <OfficialPdfTextLayer
                      doc={pdfDoc}
                      pageNumber={currentPage + 1}
                      numPages={numPages}
                      cssScale={secondaryScale}
                      disabled={disableTapZones}
                      onEmitSelection={handleEmitSelection}
                    />
                  )}
                  <PageInkOverlay locatorKey={String(currentPage + 1)} isLightBackground />
                </div>
              )}
            </div>
          </PageTurnAnimator>
        </div>
      </div>
    </div>
  );
});
