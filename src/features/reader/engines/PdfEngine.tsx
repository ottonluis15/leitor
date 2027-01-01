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
import type { DoublePageTurnPayload } from '../CurvedPageTurn';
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
import {
  buildDoublePageSpreads,
  computeLoadedPageWindow,
  findSpreadIndexForPage,
  isLandscapeDimension,
} from '../spreadLayout';
import { resolvePdfByteLength } from './pdfLoaderUtils';
import { LruPageCache } from './pdfPageCache';
import type { ReaderHandle, ReaderLocation, ReaderSearchHit, TocItem } from '../readerTypes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function recordPerf(patch: { openMs?: number; renderMs?: number; cachedPages?: number }): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as {
    __LEITOR_PERF__?: { openMs?: number; renderMs?: number; cachedPages?: number };
  };
  w.__LEITOR_PERF__ = { ...(w.__LEITOR_PERF__ ?? {}), ...patch };
}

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
        if (!res.ok && res.status !== 206) {
          return;
        }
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
  pagesLoadedAtOnce?: number;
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

    void doc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled || !layerRef.current) return;
        const viewport = page.getViewport({ scale: cssScale });
        const el = layerRef.current;
        const staging = document.createElement('div');
        staging.style.setProperty('--scale-factor', String(viewport.scale));
        staging.style.setProperty('--total-scale-factor', String(viewport.scale));
        if (typeof pdfjsLib.setLayerDimensions === 'function') {
          pdfjsLib.setLayerDimensions(staging, viewport);
        } else {
          staging.style.width = `${viewport.width}px`;
          staging.style.height = `${viewport.height}px`;
        }

        const layer = new pdfjsLib.TextLayer({
          textContentSource: page.streamTextContent(),
          container: staging,
          viewport,
        });
        textLayerRef.current = layer;
        await layer.render();
        if (cancelled || !layerRef.current) return;

        el.style.setProperty('--scale-factor', String(viewport.scale));
        el.style.setProperty('--total-scale-factor', String(viewport.scale));
        if (typeof pdfjsLib.setLayerDimensions === 'function') {
          pdfjsLib.setLayerDimensions(el, viewport);
        } else {
          el.style.width = `${viewport.width}px`;
          el.style.height = `${viewport.height}px`;
        }
        el.replaceChildren(...Array.from(staging.childNodes));
      })
      .catch(() => {});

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
  blobUrl: string | null;
}

function disposeCachedBitmap(bmp: CachedPageBitmap): void {
  if (bmp.blobUrl) {
    try {
      URL.revokeObjectURL(bmp.blobUrl);
    } catch {
      // Ignora
    }
    bmp.blobUrl = null;
  }
  // Libera imediatamente o backing store / memória GPU do canvas.
  bmp.canvas.width = 0;
  bmp.canvas.height = 0;
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

function computeCappedDpr(cssWidth: number, cssHeight: number, rawDpr: number): number {
  const maxPixels = isTouchDevice() ? 4_000_000 : 8_000_000;
  const maxForTouch = isTouchDevice() ? Math.min(rawDpr, 1.5) : Math.min(rawDpr, 2);
  const area = Math.max(1, cssWidth * cssHeight);
  const maxByBudget = Math.sqrt(maxPixels / area);
  return Math.max(0.75, Math.min(maxForTouch, maxByBudget));
}

async function canvasToBlobUrl(canvas: HTMLCanvasElement): Promise<string | null> {
  if (typeof canvas.toBlob !== 'function') return null;
  return new Promise<string | null>((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob) resolve(null);
          else resolve(URL.createObjectURL(blob));
        },
        'image/jpeg',
        0.74,
      );
    } catch {
      resolve(null);
    }
  });
}

async function renderPageToOffscreen(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  cssScale: number,
  rawDpr: number,
  taskOut: { current: pdfjsLib.RenderTask | null },
  captureBlobUrl = false,
  backingScaleMultiplier = 1,
): Promise<CachedPageBitmap | null> {
  const page = await doc.getPage(pageNumber);
  const cssVp = page.getViewport({ scale: cssScale });
  const baseDpr = computeCappedDpr(cssVp.width, cssVp.height, rawDpr);
  const maxBudgetPixels = isTouchDevice() ? 6_000_000 : 12_000_000;
  const area = Math.max(1, cssVp.width * cssVp.height);
  const maxBackingScale = Math.sqrt(maxBudgetPixels / area);
  const desiredScale = baseDpr * Math.max(1, backingScaleMultiplier);
  const effectiveScale = cssScale * Math.min(desiredScale, Math.max(baseDpr, maxBackingScale));
  const renderVp = page.getViewport({ scale: effectiveScale });
  const off = document.createElement('canvas');
  off.width = Math.max(1, Math.floor(renderVp.width));
  off.height = Math.max(1, Math.floor(renderVp.height));
  const ctx = off.getContext('2d');
  if (!ctx) {
    off.width = 0;
    off.height = 0;
    return null;
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, off.width, off.height);

  const task = page.render({ canvas: off, canvasContext: ctx, viewport: renderVp });
  taskOut.current = task;
  try {
    await task.promise;
    const blobUrl = captureBlobUrl ? await canvasToBlobUrl(off) : null;
    page.cleanup();
    return {
      canvas: off,
      cssWidth: cssVp.width,
      cssHeight: cssVp.height,
      cssScale,
      blobUrl,
    };
  } catch (err) {
    off.width = 0;
    off.height = 0;
    if (isCancelledError(err)) return null;
    throw err;
  } finally {
    if (taskOut.current === task) {
      taskOut.current = null;
    }
  }
}

function drawBitmapToCanvas(target: HTMLCanvasElement, bitmap: CachedPageBitmap): void {
  if (bitmap.canvas.width === 0 || bitmap.canvas.height === 0) return;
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
      className="block max-h-full max-w-full bg-white"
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
      // Libera GPU/RAM quando a página sai da janela configurada (Itens 2 e 4).
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      setRendered(false);
      setTextScale(0);
      return;
    }

    let cancelled = false;
    const rawDpr = window.devicePixelRatio || 1;

    void doc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        const pageRatio = baseVp.height > 0 ? baseVp.width / baseVp.height : defaultAspectRatio;
        setRatio(pageRatio);
        const cssScale = Math.max(0.25, targetWidth / Math.max(baseVp.width, 1));
        const result = await renderPageToOffscreen(doc, pageNumber, cssScale, rawDpr, taskRef, false);
        if (cancelled || !result) return;
        const canvas = canvasRef.current;
        if (!canvas) {
          disposeCachedBitmap(result);
          return;
        }
        drawBitmapToCanvas(canvas, result);
        disposeCachedBitmap(result);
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
      {!rendered && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-text-muted tabular-nums">
          Página {pageNumber}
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
    pagesLoadedAtOnce = 3,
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
  const [displayedPages, setDisplayedPages] = useState<number[]>([1]);
  const [prevSpreadBitmaps, setPrevSpreadBitmaps] = useState<CachedPageBitmap[]>([]);
  const [activeSpreadBitmaps, setActiveSpreadBitmaps] = useState<CachedPageBitmap[]>([]);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [defaultAspectRatio, setDefaultAspectRatio] = useState(0.707);
  const [basePageWidthPt, setBasePageWidthPt] = useState(595);
  const [pageAspects, setPageAspects] = useState<Record<number, { width: number; height: number }>>({});
  const [stageSize, setStageSize] = useState({ width: 960, height: 720 });
  const [primaryScale, setPrimaryScale] = useState(0);
  const [secondaryScale, setSecondaryScale] = useState(0);
  const [neighborPreviews, setNeighborPreviews] = useState<{
    prev: CachedPageBitmap[];
    next: CachedPageBitmap[];
  }>({ prev: [], next: [] });
  const [preparingTurn, setPreparingTurn] = useState(false);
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
  const cacheRef = useRef(
    new LruPageCache<CachedPageBitmap>(Math.max(3, pagesLoadedAtOnce), (bmp) => {
      disposeCachedBitmap(bmp);
    }),
  );
  const thumbCacheRef = useRef(new Map<number, string>());
  const thumbInflightRef = useRef(new Map<number, Promise<string | null>>());
  const thumbQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const secondRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const prefetchTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const slowTimerRef = useRef<number | null>(null);
  const renderEpochRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const pageNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const tocRef = useRef<TocItem[]>([]);
  const currentPageRef = useRef(1);
  const displayedPagesRef = useRef<number[]>([1]);
  const pageAspectsRef = useRef<Record<number, { width: number; height: number }>>({});
  const activeBitmapsRef = useRef<CachedPageBitmap[]>([]);
  const initialRatioRef = useRef(0);
  const lastSelectionAtRef = useRef(0);
  const lastTouchHandledAtRef = useRef(0);
  const onTextSelectedRef = useRef(onTextSelected);

  const activeScrollRef = flowMode === 'scrolled' ? scrollContainerRef : paginatedScrollRef;
  const activeContentRef = flowMode === 'scrolled' ? scrolledContentRef : paginatedContentRef;

  const handleTapAtClientX = useCallback(
    (clientX: number) => {
      if (disableTapZones) return;
      if (performance.now() - lastSelectionAtRef.current < 320) return;
      const sel = window.getSelection()?.toString() ?? '';
      if (sel.trim().length > 0) return;
      onTextSelectedRef.current?.(null);
      const el = activeScrollRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = (clientX - rect.left) / Math.max(rect.width, 1);
      // Com zoom ativo, tocar nas laterais não vira página; apenas centro alterna HUD.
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
    notifyRenderReady,
    isZoomed,
    isDragging,
    shouldSuppressClick,
    gestureHandlers,
  } = useViewportZoomPan({
    containerRef: activeScrollRef,
    contentRef: activeContentRef,
    zoom,
    minZoom: 0.5,
    maxZoom: 3.5,
    doubleTapZoom: 2,
    drawMode: disableTapZones,
    paginatedMode: flowMode === 'paginated',
    awaitRenderReady: flowMode === 'paginated',
    gpuCameraMode: true,
    onSingleTap: (x) => {
      lastTouchHandledAtRef.current = performance.now();
      handleTapAtClientX(x);
    },
    onZoomChange,
  });

  useEffect(() => {
    onTextSelectedRef.current = onTextSelected;
  });

  useEffect(() => {
    currentPageRef.current = currentPage;
    displayedPagesRef.current = displayedPages;
  }, [currentPage, displayedPages]);

  useEffect(() => {
    pageAspectsRef.current = pageAspects;
  }, [pageAspects]);

  useEffect(() => {
    const cap = Math.max(doublePage ? 2 : 1, pagesLoadedAtOnce) + 2;
    cacheRef.current.setMaxEntries(cap);
  }, [pagesLoadedAtOnce, doublePage]);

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
    (page: number, total: number, intraPageRatio?: number) => {
      if (total <= 0) return;
      const chap = computeChapterProgressByPage(tocRef.current, page, total, intraPageRatio);
      const locatorValue =
        flowMode === 'scrolled'
          ? formatPdfContinuousLocator(page, intraPageRatio ?? 0)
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

  const isLandscapePdfPage = useCallback((pageNumber: number): boolean => {
    const info = pageAspectsRef.current[pageNumber];
    return info ? isLandscapeDimension(info.width, info.height) : false;
  }, []);

  const ensurePageAspect = useCallback(
    async (doc: pdfjsLib.PDFDocumentProxy, pageNumber: number) => {
      if (pageAspectsRef.current[pageNumber]) return pageAspectsRef.current[pageNumber]!;
      const p = await doc.getPage(pageNumber);
      const vp = p.getViewport({ scale: 1 });
      const info = { width: vp.width, height: vp.height };
      pageAspectsRef.current = { ...pageAspectsRef.current, [pageNumber]: info };
      setPageAspects((prev) => ({ ...prev, [pageNumber]: info }));
      return info;
    },
    [],
  );

  const spreads = useMemo(() => {
    if (numPages <= 0) return [];
    if (!doublePage || flowMode !== 'paginated') {
      return Array.from({ length: numPages }, (_, idx) => ({
        pages: [idx + 1],
        isLandscapeSolo: false,
      }));
    }
    return buildDoublePageSpreads(
      numPages,
      (p) => {
        const info = pageAspects[p];
        return info ? isLandscapeDimension(info.width, info.height) : false;
      },
      1,
    );
  }, [numPages, doublePage, flowMode, pageAspects]);

  const computePaginatedScale = useCallback(
    (baseWidth: number, baseHeight: number, isPair: boolean): number => {
      const availW = isPair
        ? Math.max(180, Math.floor((stageSize.width - 12) / 2))
        : Math.max(200, stageSize.width - 8);
      const availH = Math.max(200, stageSize.height - 8);

      if (fitMode === 'height') {
        // Padrão 100% = página inteira ajustada à tela sem corte nem rolagem!
        const baseScale = Math.min(availW / Math.max(baseWidth, 1), availH / Math.max(baseHeight, 1));
        return Math.max(0.25, baseScale);
      }
      if (fitMode === 'original') {
        return 1;
      }
      const targetW = isPair
        ? availW
        : computeTargetPageWidth(stageSize.width, stageSize.width < 640, {
            isTouchLandscape,
            fitWidthFull: fitMode === 'width',
          });
      return Math.max(0.25, targetW / Math.max(baseWidth, 1));
    },
    [fitMode, stageSize.width, stageSize.height, isTouchLandscape],
  );

  const goToPage = useCallback(
    (target: number, intraRatio = 0) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, target));
      setDirection(clamped >= currentPageRef.current ? 'next' : 'prev');
      setCurrentPage(clamped);
      currentPageRef.current = clamped;
      emitLocation(clamped, numPages, flowMode === 'scrolled' ? intraRatio : undefined);
      if (flowMode === 'scrolled') {
        scrollToContinuousPage(clamped, intraRatio);
      } else if (paginatedScrollRef.current) {
        paginatedScrollRef.current.scrollTop = 0;
        paginatedScrollRef.current.scrollLeft = 0;
      }
    },
    [numPages, flowMode, emitLocation, scrollToContinuousPage],
  );

  const stepBySpread = useCallback(
    (delta: -1 | 1) => {
      if (numPages <= 0) return;
      if (flowMode === 'scrolled' || !doublePage) {
        goToPage(currentPageRef.current + delta);
        return;
      }
      const curSpreads = buildDoublePageSpreads(numPages, isLandscapePdfPage, 1);
      const curIdx = findSpreadIndexForPage(curSpreads, currentPageRef.current);
      const nextIdx = curIdx + delta;
      if (nextIdx < 0 || nextIdx >= curSpreads.length) return;
      const targetPages = curSpreads[nextIdx]!.pages;
      const target =
        delta > 0 ? targetPages[0]! : targetPages[targetPages.length - 1]!;
      goToPage(target);
    },
    [numPages, flowMode, doublePage, isLandscapePdfPage, goToPage],
  );

  // Fila serializada de miniaturas para não saturar CPU/memória no Android (Item 2).
  const getPageThumbnail = useCallback(
    async (pageNumber: number): Promise<string | null> => {
      if (!pdfDoc || pageNumber < 1 || pageNumber > pdfDoc.numPages) return null;
      const cached = thumbCacheRef.current.get(pageNumber);
      if (cached) return cached;
      const inflight = thumbInflightRef.current.get(pageNumber);
      if (inflight) return inflight;

      const promise = new Promise<string | null>((resolve) => {
        thumbQueueRef.current = thumbQueueRef.current.then(async () => {
          try {
            const existing = thumbCacheRef.current.get(pageNumber);
            if (existing) {
              resolve(existing);
              return;
            }
            const page = await pdfDoc.getPage(pageNumber);
            const vp = page.getViewport({ scale: 0.22 });
            const off = document.createElement('canvas');
            off.width = Math.max(1, Math.floor(vp.width));
            off.height = Math.max(1, Math.floor(vp.height));
            const ctx = off.getContext('2d');
            if (!ctx) {
              resolve(null);
              return;
            }
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, off.width, off.height);
            await page.render({ canvas: off, canvasContext: ctx, viewport: vp }).promise;
            page.cleanup();
            const url = (await canvasToBlobUrl(off)) ?? off.toDataURL('image/jpeg', 0.56);
            off.width = 0;
            off.height = 0;
            if (thumbCacheRef.current.size > 120) {
              const firstKey = thumbCacheRef.current.keys().next().value;
              if (firstKey !== undefined) {
                const oldUrl = thumbCacheRef.current.get(firstKey);
                if (oldUrl?.startsWith('blob:')) URL.revokeObjectURL(oldUrl);
                thumbCacheRef.current.delete(firstKey);
              }
            }
            thumbCacheRef.current.set(pageNumber, url);
            resolve(url);
          } catch {
            resolve(null);
          } finally {
            thumbInflightRef.current.delete(pageNumber);
          }
        });
      });

      thumbInflightRef.current.set(pageNumber, promise);
      return promise;
    },
    [pdfDoc],
  );

  useImperativeHandle(ref, () => ({
    prev: () => stepBySpread(-1),
    next: () => stepBySpread(1),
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
        page.cleanup();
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
    const openStart = performance.now();
    const cache = cacheRef.current;
    const thumbCache = thumbCacheRef.current;
    cache.clear();
    thumbCache.forEach((url) => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    });
    thumbCache.clear();
    tocRef.current = [];
    pageAspectsRef.current = {};
    setPageAspects({});

    const openPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        await loadingTaskRef.current?.destroy();
        const url = buildRawBookUrl(book.id);
        const totalLen = await resolvePdfByteLength(url, book.fileSize);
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
        pageAspectsRef.current = { 1: { width: firstVp.width, height: firstVp.height } };
        setPageAspects({ 1: { width: firstVp.width, height: firstVp.height } });

        setPdfDoc(doc);
        setNumPages(doc.numPages);

        const parsed = parsePdfLocator(initialLocator);
        const startPage = Math.max(1, Math.min(doc.numPages, parsed.page));
        initialRatioRef.current = parsed.ratio;
        setCurrentPage(startPage);
        currentPageRef.current = startPage;
        setDisplayedPages([startPage]);
        displayedPagesRef.current = [startPage];
        emitLocation(startPage, doc.numPages, flowMode === 'scrolled' ? parsed.ratio : undefined);
        setLoading(false);
        recordPerf({ openMs: Math.round(performance.now() - openStart) });

        const outline = await doc.getOutline().catch(() => null);
        if (!cancelled && outline && outline.length > 0) {
          const toc = await resolveOutlineTree(doc, outline as OutlineNode[]);
          if (!cancelled) {
            tocRef.current = toc;
            onTocLoaded(toc);
            emitLocation(
              currentPageRef.current,
              doc.numPages,
              flowMode === 'scrolled' ? initialRatioRef.current : undefined,
            );
          }
        } else if (!cancelled) {
          onTocLoaded([]);
        }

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
      if (slowTimerRef.current !== null) window.clearTimeout(slowTimerRef.current);
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      cache.clear();
      thumbCache.forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      });
      thumbCache.clear();
      void loadingTaskRef.current?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  const targetContinuousWidth = useMemo(
    () =>
      computePdfContinuousWidth(fitMode, stageSize, basePageWidthPt, defaultAspectRatio, 1),
    [fitMode, stageSize, basePageWidthPt, defaultAspectRatio],
  );

  // Commit-quando-pronto em modo paginado (Itens 2, 3, 4, 5 e 6):
  // mantém os canvases atuais visíveis até TODAS as páginas do novo spread renderizarem offscreen!
  useEffect(() => {
    if (!pdfDoc || flowMode !== 'paginated' || numPages <= 0) return;
    const epoch = ++renderEpochRef.current;
    const renderStart = performance.now();
    activeRenderTaskRef.current?.cancel();
    secondRenderTaskRef.current?.cancel();
    prefetchTaskRef.current?.cancel();
    if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current);
    if (slowTimerRef.current !== null) window.clearTimeout(slowTimerRef.current);
    slowTimerRef.current = window.setTimeout(() => {
      if (renderEpochRef.current === epoch) setPreparingTurn(true);
    }, 240);

    const rawDpr = window.devicePixelRatio || 1;
    const roundedW = Math.round(stageSize.width / 8) * 8;
    const roundedH = Math.round(stageSize.height / 8) * 8;
    const keyFor = (p: number, isPair: boolean) =>
      `${p}:${fitMode}:${isPair ? 2 : 1}:${zoom.toFixed(2)}:${roundedW}x${roundedH}:${Math.round(rawDpr * 10)}`;

    let cancelled = false;

    const run = async () => {
      try {
        // 1. Descobre orientação da página atual e vizinha para respeitar páginas horizontais solo (Item 6).
        await ensurePageAspect(pdfDoc, currentPage);
        if (cancelled || renderEpochRef.current !== epoch) return;

        let targetPages: number[] = [currentPage];
        if (doublePage) {
          const curInfo = pageAspectsRef.current[currentPage];
          const curIsLandscape = curInfo ? isLandscapeDimension(curInfo.width, curInfo.height) : false;
          if (!curIsLandscape) {
            const candidate = direction === 'prev' ? currentPage - 1 : currentPage + 1;
            if (candidate >= 1 && candidate <= numPages) {
              await ensurePageAspect(pdfDoc, candidate);
              if (cancelled || renderEpochRef.current !== epoch) return;
            }
            const nextSpreads = buildDoublePageSpreads(numPages, isLandscapePdfPage, 1);
            const spIdx = findSpreadIndexForPage(nextSpreads, currentPage);
            targetPages = nextSpreads[spIdx]?.pages ?? [currentPage];
            for (const p of targetPages) {
              await ensurePageAspect(pdfDoc, p);
              if (cancelled || renderEpochRef.current !== epoch) return;
            }
          }
        }

        const isPair = targetPages.length === 2;
        const renderedBitmaps: CachedPageBitmap[] = [];

        // 2. Renderiza TODAS as páginas do spread offscreen antes de trocar os canvases visíveis (Item 3)!
        for (let i = 0; i < targetPages.length; i += 1) {
          const p = targetPages[i]!;
          const cacheKey = keyFor(p, isPair);
          let bmp = cacheRef.current.get(cacheKey);
          if (!bmp || bmp.canvas.width === 0) {
            const info = await ensurePageAspect(pdfDoc, p);
            if (cancelled || renderEpochRef.current !== epoch) return;
            const cssScale = computePaginatedScale(info.width, info.height, isPair);
            const taskSlot = i === 0 ? activeRenderTaskRef : secondRenderTaskRef;
            const fresh = await renderPageToOffscreen(
              pdfDoc,
              p,
              cssScale,
              rawDpr,
              taskSlot,
              pageTurnAnimation && !isPair,
              Math.max(1, zoom),
            );
            if (cancelled || renderEpochRef.current !== epoch || !fresh) return;
            cacheRef.current.set(cacheKey, fresh);
            bmp = fresh;
          }
          renderedBitmaps.push(bmp);
        }

        // 3. Commit atômico!
        const prevBitmaps = activeBitmapsRef.current;
        if (prevBitmaps.length > 0 && displayedPagesRef.current.join('-') !== targetPages.join('-')) {
          setPrevSpreadBitmaps(prevBitmaps);
        }
        activeBitmapsRef.current = renderedBitmaps;
        setActiveSpreadBitmaps(renderedBitmaps);
        setDisplayedPages(targetPages);
        displayedPagesRef.current = targetPages;

        if (singleCanvasRef.current && renderedBitmaps[0]) {
          drawBitmapToCanvas(singleCanvasRef.current, renderedBitmaps[0]);
          setPrimaryScale(renderedBitmaps[0].cssScale);
        }
        if (secondCanvasRef.current && renderedBitmaps[1]) {
          drawBitmapToCanvas(secondCanvasRef.current, renderedBitmaps[1]);
          setSecondaryScale(renderedBitmaps[1].cssScale);
        } else {
          setSecondaryScale(0);
        }
        notifyRenderReady();

        recordPerf({
          renderMs: Math.round(performance.now() - renderStart),
          cachedPages: cacheRef.current.size,
        });

        // 4. Pré-carregamento controlado pela preferência `pagesLoadedAtOnce` (Item 4).
        const curSpreads = doublePage
          ? buildDoublePageSpreads(numPages, isLandscapePdfPage, 1)
          : Array.from({ length: numPages }, (_, i) => ({ pages: [i + 1], isLandscapeSolo: false }));
        const activeSpIdx = findSpreadIndexForPage(curSpreads, targetPages[0]!);
        const win = computeLoadedPageWindow({
          activePages: targetPages,
          allSpreads: curSpreads,
          activeSpreadIndex: activeSpIdx,
          totalPages: numPages,
          baseIndex: 1,
          limit: pagesLoadedAtOnce,
        });

        const nextSpPages =
          activeSpIdx + 1 < curSpreads.length ? curSpreads[activeSpIdx + 1]!.pages : [];
        const prevSpPages = activeSpIdx > 0 ? curSpreads[activeSpIdx - 1]!.pages : [];

        const syncNeighbors = () => {
          const prevBmp = prevSpPages
            .map((p) => cacheRef.current.get(keyFor(p, prevSpPages.length === 2)))
            .filter((b): b is CachedPageBitmap => Boolean(b && b.canvas.width > 0));
          const nextBmp = nextSpPages
            .map((p) => cacheRef.current.get(keyFor(p, nextSpPages.length === 2)))
            .filter((b): b is CachedPageBitmap => Boolean(b && b.canvas.width > 0));
          setNeighborPreviews({ prev: prevBmp, next: nextBmp });
        };

        syncNeighbors();

        prefetchTimerRef.current = window.setTimeout(() => {
          if (renderEpochRef.current !== epoch) return;
          const runPrefetch = async () => {
            for (const p of win.ordered) {
              if (targetPages.includes(p)) continue;
              if (cancelled || renderEpochRef.current !== epoch) return;
              const belongsToPair =
                doublePage &&
                (nextSpPages.includes(p)
                  ? nextSpPages.length === 2
                  : prevSpPages.includes(p)
                    ? prevSpPages.length === 2
                    : false);
              const k = keyFor(p, belongsToPair);
              if (cacheRef.current.has(k)) continue;
              try {
                const info = await ensurePageAspect(pdfDoc, p);
                if (cancelled || renderEpochRef.current !== epoch) return;
                const s = computePaginatedScale(info.width, info.height, belongsToPair);
                const bmp = await renderPageToOffscreen(
                  pdfDoc,
                  p,
                  s,
                  rawDpr,
                  prefetchTaskRef,
                  pageTurnAnimation && !belongsToPair,
                );
                if (bmp && renderEpochRef.current === epoch) {
                  cacheRef.current.set(k, bmp);
                  syncNeighbors();
                  recordPerf({ cachedPages: cacheRef.current.size });
                }
              } catch (err) {
                if (!isCancelledError(err)) {
                  // Silencioso em pré-carregamento
                }
              }
            }
          };
          void runPrefetch();
        }, 80);
      } catch (err) {
        if (!isCancelledError(err) && !cancelled && renderEpochRef.current === epoch) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (slowTimerRef.current !== null) {
          window.clearTimeout(slowTimerRef.current);
          slowTimerRef.current = null;
        }
        if (renderEpochRef.current === epoch) {
          setPreparingTurn(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
      activeRenderTaskRef.current?.cancel();
      secondRenderTaskRef.current?.cancel();
      prefetchTaskRef.current?.cancel();
      if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current);
      if (slowTimerRef.current !== null) window.clearTimeout(slowTimerRef.current);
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
    pagesLoadedAtOnce,
    direction,
    computePaginatedScale,
    ensurePageAspect,
    isLandscapePdfPage,
    notifyRenderReady,
  ]);

  // Garante desenho no 2º canvas quando o spread muda de 1 para 2 páginas.
  useEffect(() => {
    if (flowMode !== 'paginated') return;
    if (displayedPages.length === 2 && secondCanvasRef.current && activeSpreadBitmaps[1]) {
      drawBitmapToCanvas(secondCanvasRef.current, activeSpreadBitmaps[1]);
    }
    if (singleCanvasRef.current && activeSpreadBitmaps[0]) {
      drawBitmapToCanvas(singleCanvasRef.current, activeSpreadBitmaps[0]);
    }
  }, [displayedPages, activeSpreadBitmaps, flowMode]);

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
    if (performance.now() - lastTouchHandledAtRef.current < 450) return;
    handleTapAtClientX(e.clientX);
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
    const continuousWin = computeLoadedPageWindow({
      activePages: [currentPage],
      totalPages: numPages,
      baseIndex: 1,
      limit: pagesLoadedAtOnce,
    });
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
                  shouldRender={continuousWin.keepSet.has(p)}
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

  const showRightPage = displayedPages.length === 2;
  const activeSpreadIdx = findSpreadIndexForPage(spreads, displayedPages[0] ?? currentPage);
  const canPrev = activeSpreadIdx > 0;
  const canNext = activeSpreadIdx + 1 < spreads.length;
  const allowSwipeTurn =
    !disableTapZones && !isZoomed && zoom <= 1.02 && fitMode !== 'original';

  const renderMirrorCell = (bmp: CachedPageBitmap, align: 'left' | 'right') => (
    <div className={`flex h-full w-full items-center ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
      <CanvasMirror source={bmp} />
    </div>
  );

  const buildDoubleBook = (
    fromBmps: CachedPageBitmap[],
    toBmps: CachedPageBitmap[],
    dir: 'next' | 'prev',
  ): DoublePageTurnPayload | null => {
    if (!doublePage || fromBmps.length !== 2 || toBmps.length !== 2) return null;
    if (dir === 'next') {
      return {
        staticLeft: renderMirrorCell(fromBmps[0]!, 'right'),
        staticRight: renderMirrorCell(toBmps[1]!, 'left'),
        frontFace: renderMirrorCell(fromBmps[1]!, 'left'),
        backFace: renderMirrorCell(toBmps[0]!, 'right'),
      };
    }
    return {
      staticLeft: renderMirrorCell(toBmps[0]!, 'right'),
      staticRight: renderMirrorCell(fromBmps[1]!, 'left'),
      frontFace: renderMirrorCell(fromBmps[0]!, 'right'),
      backFace: renderMirrorCell(toBmps[1]!, 'left'),
    };
  };

  const programmaticDoubleBook = buildDoubleBook(prevSpreadBitmaps, activeSpreadBitmaps, direction);
  const dragNextBook = buildDoubleBook(activeSpreadBitmaps, neighborPreviews.next, 'next');
  const dragPrevBook = buildDoubleBook(activeSpreadBitmaps, neighborPreviews.prev, 'prev');

  return (
    <div ref={stageRef} className="relative h-full w-full bg-bg">
      <div
        ref={attachContainer}
        onClick={handleContainerClick}
        {...gestureHandlers}
        style={{
          touchAction: isZoomed || isDragging ? 'none' : 'pan-x pan-y',
          cursor: isZoomed ? (isDragging ? 'grabbing' : 'grab') : undefined,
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
            canPrev={canPrev}
            canNext={canNext}
            doublePageBook={programmaticDoubleBook}
            doublePageNextBook={dragNextBook}
            doublePagePrevBook={dragPrevBook}
            leafImageSrc={displayedPages.length === 1 ? (activeSpreadBitmaps[0]?.blobUrl ?? null) : null}
            prevLeafImageSrc={prevSpreadBitmaps.length === 1 ? (prevSpreadBitmaps[0]?.blobUrl ?? null) : null}
            previousContent={
              prevSpreadBitmaps.length > 0 ? (
                <div className="flex items-center justify-center gap-1">
                  {prevSpreadBitmaps.map((b, i) => (
                    <CanvasMirror key={i} source={b} />
                  ))}
                </div>
              ) : undefined
            }
            prevPreview={
              neighborPreviews.prev.length > 0 ? (
                <div className="flex items-center justify-center gap-1">
                  {neighborPreviews.prev.map((b, i) => (
                    <CanvasMirror key={i} source={b} />
                  ))}
                </div>
              ) : undefined
            }
            nextPreview={
              neighborPreviews.next.length > 0 ? (
                <div className="flex items-center justify-center gap-1">
                  {neighborPreviews.next.map((b, i) => (
                    <CanvasMirror key={i} source={b} />
                  ))}
                </div>
              ) : undefined
            }
            onTurnPrev={() => stepBySpread(-1)}
            onTurnNext={() => stepBySpread(1)}
          >
            <div className="flex items-center justify-center gap-1">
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
                <PdfHighlightOverlay locatorKey={String(displayedPages[0] ?? currentPage)} />
                {primaryScale > 0 && (
                  <OfficialPdfTextLayer
                    doc={pdfDoc}
                    pageNumber={displayedPages[0] ?? currentPage}
                    numPages={numPages}
                    cssScale={primaryScale}
                    disabled={disableTapZones}
                    onEmitSelection={handleEmitSelection}
                  />
                )}
                <PageInkOverlay
                  locatorKey={String(displayedPages[0] ?? currentPage)}
                  isLightBackground
                />
              </div>

              {showRightPage && displayedPages[1] !== undefined && (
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
                  <PdfHighlightOverlay locatorKey={String(displayedPages[1])} />
                  {secondaryScale > 0 && (
                    <OfficialPdfTextLayer
                      doc={pdfDoc}
                      pageNumber={displayedPages[1]}
                      numPages={numPages}
                      cssScale={secondaryScale}
                      disabled={disableTapZones}
                      onEmitSelection={handleEmitSelection}
                    />
                  )}
                  <PageInkOverlay locatorKey={String(displayedPages[1])} isLightBackground />
                </div>
              )}
            </div>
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
