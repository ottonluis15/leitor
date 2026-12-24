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
import { buildRawBookUrl } from '@/services/bookProtocol';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import { PdfHighlightOverlay } from '@/components/annotations/PdfHighlightOverlay';
import type { TextSelectionInfo } from '@/components/annotations/HighlightPopover';
import type { BookItem, ComicFitMode, NormalizedRect, ReaderFlowMode } from '@/types/domain';
import {
  computePagePercentage,
  computeTargetPageWidth,
  findCenteredPageNumber,
  pageFromFraction,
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
  initialLocator: string | null;
  disableTapZones?: boolean;
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded: (toc: TocItem[]) => void;
  onThumbnailsLoaded: (thumbs: Array<{ index: number; label: string; src: string }>) => void;
  onTextSelected?: (selection: TextSelectionInfo | null) => void;
  onCenterTap?: () => void;
  onSideTap?: (side: 'left' | 'right') => void;
}

interface PdfTextSpan {
  key: string;
  text: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  fontSizePx: number;
}

async function extractPositionedTextSpans(
  page: pdfjsLib.PDFPageProxy,
  viewport: pdfjsLib.PageViewport,
): Promise<PdfTextSpan[]> {
  const content = await page.getTextContent();
  const vpW = Math.max(viewport.width, 1);
  const vpH = Math.max(viewport.height, 1);
  const spans: PdfTextSpan[] = [];

  content.items.forEach((rawItem, idx) => {
    if (!('str' in rawItem) || !rawItem.str) return;
    const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
    const fontHeight =
      Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Math.abs((rawItem.height || 10) * viewport.scale);
    const left = tx[4] ?? 0;
    const top = (tx[5] ?? 0) - fontHeight;
    const width = Math.max(0, (rawItem.width || 0) * viewport.scale);
    spans.push({
      key: `${idx}-${rawItem.str.length}`,
      text: rawItem.str,
      leftPct: (left / vpW) * 100,
      topPct: (top / vpH) * 100,
      widthPct: (width / vpW) * 100,
      fontSizePx: Math.max(6, fontHeight),
    });
  });
  return spans;
}

function captureSelectionRects(
  range: Range,
  pageEl: HTMLElement,
): NormalizedRect[] {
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

interface PdfPageTextLayerProps {
  pageNumber: number;
  numPages: number;
  spans: PdfTextSpan[];
  disabled: boolean;
  onEmitSelection: (info: TextSelectionInfo) => void;
}

const PdfPageTextLayer = memo(function PdfPageTextLayer({
  pageNumber,
  numPages,
  spans,
  disabled,
  onEmitSelection,
}: PdfPageTextLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);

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

  return (
    <div
      ref={layerRef}
      onMouseUp={() => window.setTimeout(emitSelection, 20)}
      onTouchEnd={() => window.setTimeout(emitSelection, 60)}
      className={`absolute inset-0 z-15 select-text overflow-hidden ${
        disabled ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
    >
      {spans.map((span) => (
        <span
          key={span.key}
          data-pdf-text=""
          style={{
            position: 'absolute',
            left: `${span.leftPct.toFixed(3)}%`,
            top: `${span.topPct.toFixed(3)}%`,
            fontSize: `${span.fontSizePx}px`,
            lineHeight: 1,
            width: span.widthPct > 0 ? `${span.widthPct.toFixed(3)}%` : undefined,
            whiteSpace: 'pre',
            color: 'transparent',
            userSelect: 'text',
            WebkitUserSelect: 'text',
          }}
        >
          {span.text}
        </span>
      ))}
    </div>
  );
});

function isCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return 'name' in err && (err as { name?: string }).name === 'RenderingCancelledException';
}

async function renderPageToOffscreen(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  cssScale: number,
  dpr: number,
  taskOut: { current: pdfjsLib.RenderTask | null },
): Promise<{ canvas: HTMLCanvasElement; cssWidth: number; cssHeight: number } | null> {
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
    return { canvas: off, cssWidth: cssVp.width, cssHeight: cssVp.height };
  } catch (err) {
    if (isCancelledError(err)) return null;
    throw err;
  } finally {
    if (taskOut.current === task) {
      taskOut.current = null;
    }
  }
}

interface CachedPageBitmap {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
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

interface PdfContinuousPageProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  numPages: number;
  targetWidth: number;
  defaultAspectRatio: number;
  shouldRender: boolean;
  disableTapZones: boolean;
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
  onEmitSelection,
  registerNode,
}: PdfContinuousPageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const taskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const [ratio, setRatio] = useState(defaultAspectRatio);
  const [rendered, setRendered] = useState(false);
  const [spans, setSpans] = useState<PdfTextSpan[]>([]);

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
        const result = await renderPageToOffscreen(doc, pageNumber, cssScale, dpr, taskRef);
        if (cancelled || !result) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        drawBitmapToCanvas(canvas, result);
        setRendered(true);
        const cssVp = page.getViewport({ scale: cssScale });
        const extracted = await extractPositionedTextSpans(page, cssVp).catch(() => []);
        if (!cancelled) setSpans(extracted);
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
        minHeight: `${reservedHeight}px`,
        aspectRatio: `${ratio}`,
      }}
      className="relative mx-auto max-w-full overflow-hidden bg-[#232528]"
    >
      <canvas
        ref={canvasRef}
        className={`block h-full w-full bg-white transition-opacity duration-150 ${
          rendered ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <PdfHighlightOverlay locatorKey={String(pageNumber)} />
      {spans.length > 0 && (
        <PdfPageTextLayer
          pageNumber={pageNumber}
          numPages={numPages}
          spans={spans}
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
    initialLocator,
    disableTapZones = false,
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
  const [stageSize, setStageSize] = useState({ width: 960, height: 720 });
  const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
  const [prevBitmap, setPrevBitmap] = useState<CachedPageBitmap | null>(null);
  const [neighborPreviews, setNeighborPreviews] = useState<{
    prev: CachedPageBitmap | null;
    next: CachedPageBitmap | null;
  }>({ prev: null, next: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const singleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const cacheRef = useRef(new LruPageCache<CachedPageBitmap>(7));
  const activeRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const prefetchTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const renderEpochRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const currentPageRef = useRef(1);
  const lastRenderedBitmapRef = useRef<CachedPageBitmap | null>(null);
  const lastSelectionAtRef = useRef(0);
  const onTextSelectedRef = useRef(onTextSelected);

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
    (page: number, total: number) => {
      if (total <= 0) return;
      onLocationChange({
        locatorType: 'pdf_page',
        locatorValue: String(page),
        chapterTitle: null,
        currentPage: page,
        totalPages: total,
        percentage: computePagePercentage(page, total),
      });
    },
    [onLocationChange],
  );

  const registerPageNode = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) pageNodesRef.current.set(pageNumber, el);
    else pageNodesRef.current.delete(pageNumber);
  }, []);

  const scrollToContinuousPage = useCallback((page: number) => {
    const el = pageNodesRef.current.get(page);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, []);

  const goToPage = useCallback(
    (target: number) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, target));
      if (flowMode === 'paginated' && pageTurnAnimation && clamped !== currentPageRef.current) {
        setPrevBitmap(lastRenderedBitmapRef.current);
      }
      setDirection(clamped >= currentPageRef.current ? 'next' : 'prev');
      setCurrentPage(clamped);
      currentPageRef.current = clamped;
      emitLocation(clamped, numPages);
      if (flowMode === 'scrolled') {
        scrollToContinuousPage(clamped);
      }
    },
    [numPages, flowMode, pageTurnAnimation, emitLocation, scrollToContinuousPage],
  );

  useImperativeHandle(ref, () => ({
    prev: () => goToPage(currentPageRef.current - 1),
    next: () => goToPage(currentPageRef.current + 1),
    goToLocator: (locator: string) => {
      const parsed = Number.parseInt(locator, 10);
      if (Number.isFinite(parsed)) goToPage(parsed);
    },
    goToFraction: (fraction: number) => {
      if (numPages <= 0) return;
      goToPage(pageFromFraction(fraction, numPages));
    },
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
    cache.clear();
    lastRenderedBitmapRef.current = null;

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

        setPdfDoc(doc);
        setNumPages(doc.numPages);

        const startPage = (() => {
          const parsed = initialLocator ? Number.parseInt(initialLocator, 10) : 1;
          return Number.isFinite(parsed) ? Math.max(1, Math.min(doc.numPages, parsed)) : 1;
        })();
        setCurrentPage(startPage);
        currentPageRef.current = startPage;
        emitLocation(startPage, doc.numPages);
        setLoading(false);

        const outline = await doc.getOutline().catch(() => null);
        if (!cancelled && outline) {
          const toc: TocItem[] = [];
          for (const item of outline.slice(0, 80)) {
            let pageIndex = 1;
            try {
              if (item.dest) {
                const dest =
                  typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
                if (dest && dest[0]) {
                  pageIndex = (await doc.getPageIndex(dest[0] as never)) + 1;
                }
              }
            } catch {
              pageIndex = 1;
            }
            toc.push({ label: item.title, href: String(pageIndex) });
          }
          onTocLoaded(toc);
        }

        const thumbs: Array<{ index: number; label: string; src: string }> = [];
        const thumbCount = Math.min(doc.numPages, 24);
        for (let p = 1; p <= thumbCount; p += 1) {
          if (cancelled) break;
          const page = await doc.getPage(p);
          const vp = page.getViewport({ scale: 0.2 });
          const off = document.createElement('canvas');
          off.width = vp.width;
          off.height = vp.height;
          const ctx = off.getContext('2d');
          if (ctx) {
            await page.render({ canvas: off, canvasContext: ctx, viewport: vp }).promise;
            thumbs.push({
              index: p - 1,
              label: `Pág. ${p}`,
              src: off.toDataURL('image/jpeg', 0.55),
            });
          }
        }
        if (!cancelled) onThumbnailsLoaded(thumbs);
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
      prefetchTaskRef.current?.cancel();
      if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current);
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      cache.clear();
      void loadingTaskRef.current?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  const isMobileStage = stageSize.width < 640;
  const targetContinuousWidth = useMemo(() => {
    const base = computeTargetPageWidth(stageSize.width, isMobileStage);
    return Math.max(240, Math.round(base * zoom));
  }, [stageSize.width, isMobileStage, zoom]);

  const computePaginatedScale = useCallback(
    (baseWidth: number, baseHeight: number): number => {
      if (fitMode === 'height') {
        return Math.max(0.25, ((stageSize.height - 4) / Math.max(baseHeight, 1)) * zoom);
      }
      if (fitMode === 'original') {
        return Math.max(0.25, zoom);
      }
      const targetW = computeTargetPageWidth(stageSize.width, isMobileStage);
      return Math.max(0.25, (targetW / Math.max(baseWidth, 1)) * zoom);
    },
    [fitMode, stageSize.width, stageSize.height, isMobileStage, zoom],
  );

  useEffect(() => {
    if (!pdfDoc || flowMode !== 'paginated') return;
    const epoch = ++renderEpochRef.current;
    activeRenderTaskRef.current?.cancel();
    activeRenderTaskRef.current = null;
    prefetchTaskRef.current?.cancel();
    prefetchTaskRef.current = null;
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const roundedStageW = Math.round(stageSize.width / 8) * 8;
    const roundedStageH = Math.round(stageSize.height / 8) * 8;
    const keyFor = (p: number) => `${p}:${fitMode}:${zoom.toFixed(2)}:${roundedStageW}x${roundedStageH}:${dpr}`;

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
              const bmp = await renderPageToOffscreen(pdfDoc, target, cssScale, dpr, prefetchTaskRef);
              if (bmp && renderEpochRef.current === epoch) {
                cacheRef.current.set(keyFor(target), bmp);
                if (target === currentPage - 1 || target === currentPage + 1) {
                  syncNeighborPreviews();
                }
              }
            } catch (err) {
              if (!isCancelledError(err)) {
                // Silencioso em prefetch para não interromper leitura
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

    const applyPageText = async (page: pdfjsLib.PDFPageProxy, cssScale: number) => {
      const vp = page.getViewport({ scale: cssScale });
      const spans = await extractPositionedTextSpans(page, vp).catch(() => []);
      if (!cancelled && renderEpochRef.current === epoch) {
        setTextSpans(spans);
      }
    };

    if (cached) {
      const canvas = singleCanvasRef.current;
      if (canvas) {
        drawBitmapToCanvas(canvas, cached);
      }
      lastRenderedBitmapRef.current = cached;
      window.requestAnimationFrame(() => {
        if (!cancelled && renderEpochRef.current === epoch) {
          syncNeighborPreviews();
        }
      });
      void pdfDoc.getPage(currentPage).then((page) => {
        if (cancelled || renderEpochRef.current !== epoch) return;
        const baseVp = page.getViewport({ scale: 1 });
        return applyPageText(page, computePaginatedScale(baseVp.width, baseVp.height));
      });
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
        const bmp = await renderPageToOffscreen(pdfDoc, currentPage, cssScale, dpr, activeRenderTaskRef);
        if (cancelled || !bmp || renderEpochRef.current !== epoch) return;

        cacheRef.current.set(currentKey, bmp);
        lastRenderedBitmapRef.current = bmp;
        const canvas = singleCanvasRef.current;
        if (canvas) {
          drawBitmapToCanvas(canvas, bmp);
        }
        syncNeighborPreviews();
        await applyPageText(page, cssScale);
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
      prefetchTaskRef.current?.cancel();
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
    };
  }, [pdfDoc, currentPage, numPages, flowMode, fitMode, zoom, stageSize, computePaginatedScale]);

  useEffect(() => {
    if (flowMode !== 'scrolled' || !pdfDoc) return;
    const target = currentPageRef.current;
    const timer = window.setTimeout(() => scrollToContinuousPage(target), 40);
    return () => window.clearTimeout(timer);
  }, [flowMode, pdfDoc, scrollToContinuousPage]);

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
      if (centered !== currentPageRef.current) {
        currentPageRef.current = centered;
        setCurrentPage(centered);
        emitLocation(centered, numPages);
      }
    });
  }, [numPages, emitLocation]);

  const handleContainerClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disableTapZones) return;
    // Ignora click residual gerado imediatamente após finalizar seleção de texto.
    if (performance.now() - lastSelectionAtRef.current < 320) return;
    const sel = window.getSelection()?.toString() ?? '';
    if (sel.trim().length > 0) return;
    onTextSelectedRef.current?.(null);
    const w = e.currentTarget.clientWidth || window.innerWidth;
    const ratio = e.clientX / Math.max(w, 1);
    if (ratio < 0.25) onSideTap?.('left');
    else if (ratio > 0.75) onSideTap?.('right');
    else onCenterTap?.();
  };

  if (loading) {
    return (
      <div
        ref={stageRef}
        className="flex h-full items-center justify-center bg-[#18191B] text-sm text-white/60"
      >
        Carregando PDF via HTTP 206 Range...
      </div>
    );
  }

  if (error || !pdfDoc) {
    return (
      <div
        ref={stageRef}
        className="flex h-full flex-col items-center justify-center gap-3 bg-[#18191B] p-6 text-center"
      >
        <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
        <p className="max-w-md text-sm text-danger">{error ?? 'Falha ao abrir PDF.'}</p>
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
          <div className="mx-auto flex flex-col items-center gap-2 py-1">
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

  return (
    <div
      ref={stageRef}
      onClick={handleContainerClick}
      className="flex h-full w-full items-center justify-center overflow-auto bg-[#18191B]"
    >
      <PageTurnAnimator
        pageKey={currentPage}
        direction={direction}
        enabled={pageTurnAnimation}
        interactive
        disabled={disableTapZones}
        canPrev={currentPage > 1}
        canNext={currentPage < numPages}
        previousContent={prevBitmap ? <CanvasMirror source={prevBitmap} /> : undefined}
        prevPreview={neighborPreviews.prev ? <CanvasMirror source={neighborPreviews.prev} /> : undefined}
        nextPreview={neighborPreviews.next ? <CanvasMirror source={neighborPreviews.next} /> : undefined}
        onTurnPrev={() => goToPage(currentPageRef.current - 1)}
        onTurnNext={() => goToPage(currentPageRef.current + 1)}
      >
        <div className="relative inline-block">
          <canvas ref={singleCanvasRef} className="block max-w-full bg-white" />
          <PdfHighlightOverlay locatorKey={String(currentPage)} />
          <PdfPageTextLayer
            pageNumber={currentPage}
            numPages={numPages}
            spans={textSpans}
            disabled={disableTapZones}
            onEmitSelection={handleEmitSelection}
          />
          <PageInkOverlay locatorKey={String(currentPage)} isLightBackground />
        </div>
      </PageTurnAnimator>
    </div>
  );
});
